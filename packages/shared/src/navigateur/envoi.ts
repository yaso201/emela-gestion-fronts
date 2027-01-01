/* ============================================================
   @emela/shared — Le geste d'envoi, commun aux deux applications (navigateur).
   ------------------------------------------------------------
   Une page n'annonce un succès qu'après `rep.ok`. Ce module garantit :
     • le bouton ne part pas deux fois (bloqué du clic à la réponse) ;
     • un refus s'affiche avec sa raison et RESTE affiché, près du bouton ;
     • une session expirée ou une page HTML ne passe jamais pour un succès ;
     • sans réponse lisible, on ne dit jamais que rien n'est fait.

   Posé sur `window.EmelaEnvoi` par la mise en page de chaque application :
     var rep = await EmelaEnvoi.envoyer(bouton, '/api/…', { … });
     if (!rep.ok) return;            // le refus est déjà affiché
     rhToast('Contrat enregistré', true);
   ============================================================ */

export interface Reponse {
  ok: boolean;
  data: any;
}

/** Conteneur du refus : la zone marquée, le tiroir ou la carte du bouton, sinon la page. */
const conteneur = (bouton: HTMLElement): HTMLElement =>
  bouton.closest<HTMLElement>('[data-zone-refus], .hr-drawer, .rh-drawer, .hr-card, .em-card, .rh-card') ??
  document.querySelector('main') ??
  document.body;

/** Efface le refus affiché près du bouton. */
export function effacerRefus(bouton: HTMLElement): void {
  conteneur(bouton)
    .querySelectorAll('[data-refus]')
    .forEach((n) => n.remove());
}

/** Affiche un refus près du bouton ; il reste jusqu'au prochain envoi. */
export function afficherRefus(bouton: HTMLElement, texte: string): void {
  effacerRefus(bouton);
  const boite = conteneur(bouton);
  const alerte = document.createElement('div');
  alerte.className = 'em-alert em-alert--error';
  alerte.setAttribute('role', 'alert');
  alerte.setAttribute('data-refus', '');
  alerte.style.margin = 'var(--space-4) 0';
  const corps = document.createElement('div');
  corps.className = 'em-alert-body';
  const phrase = document.createElement('span');
  phrase.className = 'em-alert-text';
  phrase.textContent = texte;
  corps.append(phrase);
  alerte.append(corps);
  const accueil = boite.querySelector('.hr-drawer-body, .rh-drawer-body');
  if (accueil) accueil.append(alerte);
  else if (boite.matches('main, body')) boite.prepend(alerte);
  else boite.append(alerte);
  alerte.scrollIntoView({ block: 'nearest' });
}

/** POST, en JSON ou en formulaire avec fichier. Rend `{ ok, data }` ; en cas de refus, il est déjà affiché. */
export async function envoyer(bouton: HTMLButtonElement, url: string, corps: unknown): Promise<Reponse> {
  if (bouton.dataset.envoi === 'en-cours') return { ok: false, data: {} };
  bouton.dataset.envoi = 'en-cours';
  bouton.disabled = true;
  bouton.setAttribute('aria-busy', 'true');
  effacerRefus(bouton);
  try {
    const res = await fetch(url, {
      method: 'POST',
      // Avec un fichier joint, le navigateur pose lui-même le type et ses séparateurs.
      ...(corps instanceof FormData
        ? { body: corps }
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }),
    });
    const estJson = (res.headers.get('Content-Type') ?? '').includes('application/json');
    if (res.status === 401 || res.redirected) {
      afficherRefus(bouton, 'Votre session a expiré. Reconnectez-vous, puis recommencez : rien n’a été envoyé.');
      return { ok: false, data: {} };
    }
    // Une page d'erreur à la place de la réponse : le serveur a pu tout faire avant la panne.
    if (!estJson) {
      afficherRefus(bouton, 'Le serveur n’a pas confirmé : la demande a pu passer. Rechargez la page pour le voir.');
      return { ok: false, data: {} };
    }
    const data = await res.json();
    if (!res.ok) afficherRefus(bouton, data?.error || 'Le serveur a refusé, sans dire pourquoi.');
    return { ok: res.ok, data };
  } catch {
    afficherRefus(bouton, 'Pas de réponse du serveur. Vérifiez avant de recommencer : la demande a pu partir.');
    return { ok: false, data: {} };
  } finally {
    delete bouton.dataset.envoi;
    bouton.disabled = false;
    bouton.removeAttribute('aria-busy');
  }
}

const ANNONCE = 'emela-annonce';

/** Recharge la page tout de suite, et dit le succès sur la page rechargée : ce qu'on lit est alors vrai.
 *  Annoncer d'abord et recharger plus tard couperait ce que la personne fait entre les deux.
 *  La page ne répond plus jusqu'à son remplacement : aucun second envoi. */
export function annoncerEtRecharger(texte: string): void {
  try {
    if (texte) sessionStorage.setItem(ANNONCE, texte);
  } catch {
    /* stockage refusé par le navigateur : la page rechargée montre le résultat, sans l'annonce */
  }
  document.body.inert = true;
  location.reload();
}

/** Dit, une seule fois, le succès laissé par la page d'avant. */
function relireAnnonce(): void {
  let texte: string | null = null;
  try {
    texte = sessionStorage.getItem(ANNONCE);
    sessionStorage.removeItem(ANNONCE);
  } catch {
    /* stockage refusé */
  }
  if (texte) (window.rhToast ?? window.hrToast)?.(texte, true);
}

declare global {
  interface Window {
    EmelaEnvoi: {
      envoyer: typeof envoyer;
      afficherRefus: typeof afficherRefus;
      effacerRefus: typeof effacerRefus;
      annoncerEtRecharger: typeof annoncerEtRecharger;
    };
    rhToast?: (texte: string, succes?: boolean) => void;
    hrToast?: (texte: string, succes?: boolean) => void;
  }
}

/** À appeler une fois par la mise en page. */
export function installerEnvoi(): void {
  window.EmelaEnvoi = { envoyer, afficherRefus, effacerRefus, annoncerEtRecharger };
  relireAnnonce();
}
