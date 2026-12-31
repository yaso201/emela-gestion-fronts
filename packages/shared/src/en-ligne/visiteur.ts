/* ============================================================
   @emela/shared — Payer en ligne, sans compte (MANDAT-G23).
   ------------------------------------------------------------
   Le payeur n'est pas connecté : son lien parle pour lui. Ni le lien, ni
   la clé de suivi n'entrent dans une adresse ou dans un journal : ils ne
   voyagent que dans le corps des demandes.
   ============================================================ */
import { exigerOk, RefusServeur, repondre } from '../erreurs';
import { authHeaders } from '../session';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const API = `${ROOT}/api/method/university_finance.api`;

export type Choix = { kind: 'late' | 'next' | 'all'; until: string | null; amount: number };
export type Dette = { fee: string; label: string; remaining: number; choices: Choix[]; student?: string };
export type Recent = { reference: string; amount: number; state: 'waiting' | 'paid' | 'aside'; on: string };
export type Lien = {
  for: string;
  is_payer: boolean;
  fees: Dette[];
  smallest: number;
  largest: number;
  percent: number;
  recent: Recent[];
};
export type Depart =
  | { needs: 'overpayment'; overpaid: number; remaining: number }
  | { needs: 'again'; amount: number; minutes: number }
  | { needs?: undefined; url?: string; follow: string; total?: number; service_fee?: number };
export type Suivi = {
  state: 'waiting' | 'paid' | 'aside' | 'failed';
  reference: string;
  amount: number;
  service_fee: number;
  total: number;
  receipt_number?: string;
  remaining?: number;
  overpaid?: number;
};

// `key` : le serveur tait ce nom-là dans ses journaux, comme `token`.
const PORTES = {
  lien: ['open_link', { lien: 'token' }],
  payer: [
    'start',
    { lien: 'token', frais: 'fee', montant: 'amount', trop: 'accept_overpayment', encore: 'again', suivi: 'key' },
  ],
  suivi: ['follow', { suivi: 'key' }],
  recu: ['receipt', { suivi: 'key' }],
} as const;
export type Porte = keyof typeof PORTES;

async function appeler(methode: string, corps: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${API}.online_payment.${methode}`, {
    method: 'POST',
    // Sans session, même si le navigateur en porte une : cette porte est celle d'un visiteur.
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders('') },
    body: JSON.stringify(corps),
  });
  await exigerOk(res, methode);
  return (await res.json()).message;
}

/** Le paiement en ligne existe-t-il ? Éteint, ses pages n'existent pas. `null` : le serveur ne répond pas. */
export const pageOuverte = (page: 'lien' | 'suivi'): Promise<boolean | null> =>
  appeler(PORTES[page][0], {}).then(
    () => true,
    (e) => (e instanceof RefusServeur && e.status < 500 ? false : null),
  );

// En octets. Le serveur nettoie chaque texte d'un visiteur avant de compter ses demandes : rien de long ne va jusqu'à lui.
const PLUS_GRANDE_DEMANDE = 4_000;
const PLUS_GRAND_AVIS = 100_000;

/** Le corps d'une demande, ou `null` s'il dépasse. Il s'arrête de lire dès que c'est trop. */
async function lirePeu(request: Request, limite: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > limite) return null;
  const morceaux: Uint8Array[] = [];
  let taille = 0;
  for (const lecteur = request.body?.getReader(); lecteur; ) {
    const { done, value } = await lecteur.read();
    if (done) break;
    taille += value.byteLength;
    if (taille > limite) {
      await lecteur.cancel();
      return null;
    }
    morceaux.push(value);
  }
  const tout = new Uint8Array(taille);
  let ou = 0;
  for (const m of morceaux) {
    tout.set(m, ou);
    ou += m.byteLength;
  }
  return tout;
}
function lireJson(octets: Uint8Array): any {
  try {
    return JSON.parse(new TextDecoder().decode(octets));
  } catch {
    return null;
  }
}

/** Une demande du payeur, passée au serveur telle quelle. Le journal ne reçoit que la porte et le code. */
export async function recevoirPayeur(porte: Porte, request: Request): Promise<Response> {
  const [methode, noms] = PORTES[porte];
  const texte = await lirePeu(request, PLUS_GRANDE_DEMANDE);
  if (texte === null) return repondre({ error: 'Cette demande est trop longue.' }, 413);
  const lu = lireJson(texte);
  const corps = Object.fromEntries(
    Object.entries(noms)
      .map(([ici, la]): [string, unknown] => [la, lu?.[ici]])
      .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || v === true)
      .map(([la, v]) => [la, v === true ? 1 : v]),
  );
  if (!corps.token && !corps.key) return repondre({ error: 'Rouvrez le lien reçu de l’université.' }, 400);
  try {
    return repondre(await appeler(methode, corps));
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 0;
    console.error('[api/en-ligne]', porte, status || 'sans réponse');
    if (!(e instanceof RefusServeur) || status >= 500)
      return repondre({ error: 'Le serveur ne répond pas. Rien n’a été compté. Recommencez dans un instant.' }, 502);
    return repondre(
      { error: e.raison || 'Cette demande a été refusée.' },
      status === 404 || status === 429 ? status : 400,
    );
  }
}

/** L'avis du prestataire : ses octets et sa signature passent tels quels, et c'est le serveur qui juge. */
export async function transmettreAvis(request: Request): Promise<Response> {
  const octets = await lirePeu(request, PLUS_GRAND_AVIS);
  if (!octets) return new Response(null, { status: 413 });
  try {
    const res = await fetch(`${API}.online_payment_receiver.receive`, {
      method: 'POST',
      headers: {
        // Des octets, et non du JSON : la signature porte sur eux, et rien ne doit les relire en chemin.
        'Content-Type': 'application/octet-stream',
        Accept: 'application/json',
        'X-FEDAPAY-SIGNATURE': (request.headers.get('X-FEDAPAY-SIGNATURE') ?? '').slice(0, 2000),
        ...authHeaders(''),
      },
      body: octets,
    });
    if (!res.ok) console.error('[api/en-ligne]', 'avis', res.status);
    return repondre({ recu: res.ok }, res.ok ? 200 : res.status >= 500 ? 502 : res.status);
  } catch {
    console.error('[api/en-ligne]', 'avis', 'sans réponse');
    return repondre({ recu: false }, 502); // le prestataire le renverra
  }
}
