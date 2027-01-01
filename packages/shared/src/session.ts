/* ============================================================
   @emela/shared — Session (proxy SSR vers benin_hr / Frappe).
   ------------------------------------------------------------
   Modèle : le front « possède » un cookie `sid` (obtenu au login depuis
   Frappe) ; en SSR, chaque appel data forwarde ce `sid` à benin_hr
   (serveur→serveur, pas de CORS). Le `sid` est stocké par REQUÊTE via
   AsyncLocalStorage (sûr en concurrence — pas de fuite inter-requêtes).
   Fonctionne en local (Node) et en prod (Cloudflare avec nodejs_compat).
   ============================================================ */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface SessionCtx {
  sid?: string;
  /** Profils RH de l'utilisateur (dérivés des vrais rôles back). App RH uniquement. */
  profiles?: string[];
  /** Les rôles du serveur qui donnent ces profils : un profil en couvre plusieurs. */
  roles?: string[];
  /** Nom affichable de l'utilisateur connecté (app RH). */
  fullName?: string;
  /** L'adresse du navigateur, donnée par l'hébergeur et non par la requête. */
  adresse?: string;
}

/** Contexte de session scopé à la requête SSR courante. */
export const sessionStore = new AsyncLocalStorage<SessionCtx>();

/** `sid` de la requête courante (ou undefined hors requête / non connecté). */
export const getSid = (): string | undefined => sessionStore.getStore()?.sid;

/** Profils RH de la requête courante (vide hors app RH ou non autorisé). */
export const getProfiles = (): string[] => sessionStore.getStore()?.profiles ?? [];
export const getRoles = (): string[] => sessionStore.getStore()?.roles ?? [];

/** Nom affichable de l'utilisateur courant (app RH). */
export const getFullName = (): string => sessionStore.getStore()?.fullName ?? '';

/** L'adresse du navigateur. Sans elle, tout le monde arrive au serveur de la même adresse, la nôtre : il compte ensemble les
 *  mots de passe faux de tous, et six suffisent à fermer la porte à chacun. */
const provenance = (): Record<string, string> => {
  const adresse = sessionStore.getStore()?.adresse;
  return adresse ? { 'X-Forwarded-For': adresse } : {};
};
/** Rien d'autre qu'une adresse ne part au serveur : il la croit sur parole. */
function estAdresse(texte: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(texte)) return texte.split('.').every((n) => Number(n) < 256);
  return /^[\da-f:.]{2,45}$/i.test(texte) && URL.canParse(`http://[${texte}]/`);
}
/** Ouvre le contexte d'une requête. L'hébergeur ne donne pas d'adresse à une page construite d'avance. */
export function avecAdresse<T>(context: { clientAddress: string }, suite: () => T): T {
  let adresse: string | undefined;
  try {
    const donnee = context.clientAddress;
    if (estAdresse(donnee)) adresse = donnee;
  } catch {
    /* pas d'adresse : le serveur verra la nôtre */
  }
  return sessionStore.run({ adresse }, suite);
}
/** Complète le contexte de la requête, sans perdre l'adresse. */
export const avecSession = <T>(ctx: SessionCtx, suite: () => T): T =>
  sessionStore.run({ ...sessionStore.getStore(), ...ctx }, suite);

/** En-têtes d'un appel au serveur : la session, et d'où vient la personne. */
export const authHeaders = (sid = getSid()): Record<string, string> => ({
  ...provenance(),
  ...(sid ? { Cookie: `sid=${sid}` } : {}),
});

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';

/** Par où arrive le code de la seconde étape ; `rien` : le serveur n'a pas pu l'envoyer. */
export type VoieDuCode = 'appli' | 'courriel' | 'sms' | 'rien';
export type RefusConnexion = 'auth' | 'code' | 'bloque' | 'perime' | 'envoi' | 'serveur';
export type Connexion = { sid: string } | { attente: string; par: VoieDuCode } | { refus: RefusConnexion };

const VOIES: Record<string, VoieDuCode> = { 'OTP App': 'appli', Email: 'courriel', SMS: 'sms' };

/** Deux empêchements que le serveur rend comme des pannes. « Réessayez » n'aiderait ni l'un ni l'autre. */
function panneNommee(lu: any, status: number, parCode: boolean): RefusConnexion {
  const type = String(lu?.exc_type ?? '');
  if (type === 'SecurityException') return 'bloque';
  // Le mot de passe est déjà reconnu quand le courriel part : à cette étape, un refus autre que 401 vient de lui.
  if (!parCode && (/Email/.test(type) || status === 417)) return 'envoi';
  return 'serveur';
}

/** Ouvre une session Frappe. Un rôle à deux facteurs ne l'obtient qu'avec son code : le serveur rend d'abord une clé
 *  d'attente, courte, à renvoyer avec lui. */
export async function frappeLogin(
  donnees: { usr: string; pwd: string } | { tmp_id: string; otp: string },
): Promise<Connexion> {
  const parCode = 'otp' in donnees;
  try {
    const res = await fetch(`${ROOT}/api/method/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...provenance() },
      body: new URLSearchParams(donnees),
    });
    // Une clé périmée et un code faux rendent tous deux 401 : le serveur ne dit pas lequel.
    if (res.status === 401) return { refus: parCode ? 'code' : 'auth' };
    if (res.status === 403) return { refus: 'bloque' };
    if (!res.ok) return { refus: panneNommee(await res.json().catch(() => null), res.status, parCode) };
    const lu = await res.json();
    // La clé d'attente d'abord : après un code faux, le serveur pose à côté d'elle un témoin `sid` qui n'ouvre rien.
    if (lu.tmp_id) {
      const envoye = lu.verification?.method === 'OTP App' || lu.verification?.token_delivery;
      return { attente: String(lu.tmp_id), par: (envoye && VOIES[lu.verification.method]) || 'rien' };
    }
    const sid = sidDeReponse(res);
    if (sid) return { sid };
    return { refus: lu.redirect_to ? 'perime' : 'serveur' };
  } catch {
    return { refus: 'serveur' };
  }
}

/** Le témoin de la seconde étape : illisible par la page, vidé au succès, à l'échec et au bout de cinq minutes. */
export const ATTENTE = 'attente';
export const DUREE_ATTENTE = 300;

/** Ce que fait le formulaire de connexion, pour les deux applications. `attente: null` vide le témoin. */
export async function seConnecter(
  form: FormData,
  attente: string | undefined,
): Promise<{ vers: string; sid?: string; attente: string | null }> {
  const lu = (nom: string) => String(form.get(nom) ?? '').trim();
  let rendu: Connexion;
  if (form.has('code')) {
    if (!attente) return { vers: '/connexion?error=attente', attente: null };
    rendu = await frappeLogin({ tmp_id: attente, otp: lu('code').replace(/\s/g, '') });
  } else {
    const pwd = String(form.get('pwd') ?? '');
    if (!lu('usr') || !pwd) return { vers: '/connexion?error=missing', attente: null };
    rendu = await frappeLogin({ usr: lu('usr'), pwd });
  }
  if ('sid' in rendu) return { vers: '/', sid: rendu.sid, attente: null };
  if ('refus' in rendu) return { vers: `/connexion?error=${rendu.refus}`, attente: null };
  if (rendu.par === 'rien') return { vers: '/connexion?error=envoi', attente: null };
  return { vers: `/connexion?par=${rendu.par}`, attente: rendu.attente };
}

const REFUS_CONNEXION: Record<string, string> = {
  auth: 'Identifiants incorrects.',
  missing: 'Renseignez votre email et votre mot de passe.',
  code: 'Ce code n’est pas le bon, ou il a trop attendu. Recommencez : votre mot de passe, puis le code affiché à ce moment-là.',
  attente: 'Trop de temps a passé. Écrivez de nouveau votre mot de passe.',
  bloque: 'Trop d’essais, sur ce compte ou un autre. Attendez une minute, puis recommencez.',
  perime: 'Votre mot de passe est trop ancien. Choisissez-en un autre par « Mot de passe oublié ? ».',
  envoi:
    'Votre mot de passe est bon, mais le courriel n’a pas pu partir. Réessayer n’y changera rien : prévenez l’administrateur.',
  serveur: 'Le serveur n’a pas répondu. Votre mot de passe n’est pas en cause : réessayez dans un instant.',
};
const OU_EST_LE_CODE: Record<string, string> = {
  appli: 'Ouvrez l’application à codes de votre téléphone. Écrivez le code affiché pour ce compte.',
  // La première fois, le serveur envoie de quoi installer l'application, pas un code : il ne dit pas lequel des deux.
  courriel:
    'Application déjà réglée ? Écrivez son code. Sinon, un courriel vient de partir vers votre adresse. S’il porte un code, écrivez-le ici. S’il porte un lien, c’est votre première fois : suivez-le pour régler l’application à codes de votre téléphone, puis écrivez ici le code qu’elle affiche. Trop long ? Redonnez votre mot de passe : l’application, elle, reste réglée.',
  sms: 'Un SMS vient de partir vers votre téléphone. Écrivez le code qu’il porte.',
};
/** Ce que montre la page de connexion : le refus à dire, et où lire le code quand il est demandé. */
export function lireConnexion(url: URL, attente: boolean): { refus: string | null; code: string | null } {
  const erreur = url.searchParams.get('error');
  const par = url.searchParams.get('par');
  const code = par && Object.hasOwn(OU_EST_LE_CODE, par) ? OU_EST_LE_CODE[par] : null;
  if (code && !attente) return { refus: REFUS_CONNEXION.attente, code: null };
  return { refus: erreur && Object.hasOwn(REFUS_CONNEXION, erreur) ? REFUS_CONNEXION[erreur] : null, code };
}

/** `sid` ouvert par une réponse Frappe (login, changement de mot de passe), ou null. */
export function sidDeReponse(res: Response): string | null {
  // undici/Workers exposent getSetCookie() (liste) ; sinon header brut éventuellement
  // concaténé par des virgules → on cherche `sid=` après début, `;` OU `,` pour rester
  // robuste au multi-cookies.
  const candidates: string[] = (res.headers as any).getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''];
  const m = /(?:^|[;,]\s*)sid=([^;,]+)/.exec(candidates.join(', '));
  return m && m[1] && !['Guest', 'Administrator'].includes(m[1]) ? m[1] : null;
}

/** Valide une session Frappe : get_logged_user → vrai si connecté (≠ Guest). */
export async function frappeValidate(sid: string): Promise<boolean> {
  try {
    const res = await fetch(`${ROOT}/api/method/frappe.auth.get_logged_user`, {
      headers: { Accept: 'application/json', ...authHeaders(sid) },
    });
    if (!res.ok) return false;
    const user = (await res.json()).message;
    return Boolean(user) && user !== 'Guest';
  } catch {
    return false;
  }
}

/** Profil RH dérivé des vrais rôles back. Sert AUSSI de validation de session
 *  (allow_guest=False → 403 si sid invalide). null = session invalide. */
export async function frappeProfile(
  sid: string,
): Promise<{ profiles: string[]; roles: string[]; is_rh: boolean; fullName: string } | null> {
  try {
    const res = await fetch(`${ROOT}/api/method/benin_hr.api.cockpit.get_my_profile`, {
      headers: { Accept: 'application/json', ...authHeaders(sid) },
    });
    if (!res.ok) return null; // 403 (Guest/sid invalide) ou autre
    const m = (await res.json()).message;
    return {
      profiles: Array.isArray(m?.profiles) ? m.profiles : [],
      roles: Array.isArray(m?.roles) ? m.roles : [],
      is_rh: Boolean(m?.is_rh),
      fullName: m?.full_name ?? '',
    };
  } catch {
    return null;
  }
}

/** Contexte salarié (gate ESS). Sert AUSSI de validation de session (allow_guest=False
 *  → 403 si sid invalide). null = session invalide ; isEmployee=false = pas de dossier. */
export async function frappeEmployeeContext(sid: string): Promise<{ isEmployee: boolean; fullName: string } | null> {
  try {
    const res = await fetch(`${ROOT}/api/method/benin_hr.api.cockpit.get_my_employee_context`, {
      headers: { Accept: 'application/json', ...authHeaders(sid) },
    });
    if (!res.ok) return null; // 403 (Guest/sid invalide) ou autre
    const m = (await res.json()).message;
    return { isEmployee: Boolean(m?.is_employee), fullName: m?.full_name ?? '' };
  } catch {
    return null;
  }
}

/** Logout Frappe (best-effort) ; le front efface ensuite son cookie `sid`. */
export async function frappeLogout(sid?: string): Promise<void> {
  if (!sid) return;
  const headers = { Accept: 'application/json', ...authHeaders(sid) };
  try {
    // Dès la première écriture, la session a un jeton, et Frappe refuse un POST qui ne le porte pas.
    const lu = await fetch(`${ROOT}/api/method/benin_hr.api.cockpit.get_csrf_token`, { headers });
    const csrf = (await lu.json().catch(() => null))?.message?.csrf_token;
    await fetch(`${ROOT}/api/method/logout`, {
      method: 'POST',
      headers: { ...headers, 'X-Frappe-CSRF-Token': csrf ?? '' },
    });
  } catch {
    /* best-effort */
  }
}
