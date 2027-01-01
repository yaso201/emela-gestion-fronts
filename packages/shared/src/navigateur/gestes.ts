/* Les gestes à confirmer, dans le navigateur, pour les deux applications. Un bouton `data-ouvre` ouvre un tiroir et le remplit ; un bouton
   `data-envoyer` envoie les champs nommés de son tiroir ; un bouton `data-document` télécharge.
   Après un geste, la page se recharge : ce qu'on lit vient toujours du serveur. */

import { lireFichier } from './fichier';

type Champ = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export type Corps = Record<string, unknown>;
/** Le tiroir de l'espace RH, ou celui de l'espace personnel. */
const TIROIR = '.rh-drawer, .hr-drawer';

/** Sous le refus affiché : relire la page avant de recommencer. */
function proposerRecharger(bouton: HTMLElement): void {
  const zone = bouton.closest(`${TIROIR}, [data-zone-refus], .rh-card, .em-card`) ?? document;
  const recharger = document.createElement('button');
  recharger.className = 'em-btn em-btn--secondary em-btn--sm';
  recharger.textContent = 'Recharger la page';
  recharger.addEventListener('click', () => location.reload());
  zone.querySelector('[data-refus] .em-alert-body')?.append(recharger);
}

/** Les confirmations qu'un refus appelle ; sans refus, aucune. */
function montrerSelonRefus(tiroir: Element | null, type: string): void {
  tiroir?.querySelectorAll<HTMLElement>('[data-si-refus]').forEach((bloc) => {
    bloc.hidden = bloc.dataset.siRefus !== type;
    if (bloc.hidden) bloc.querySelectorAll<HTMLInputElement>('[type="checkbox"]').forEach((c) => (c.checked = false));
    bloc.querySelectorAll<HTMLInputElement>('[name]').forEach((c) => (c.disabled = bloc.hidden));
  });
}

/** Ce qui reste à faire après un geste réussi : dit en tête de la page rechargée, et il y reste, pas comme l'annonce. */
const SUITE = 'emela:suite';
/** Une phrase, et au besoin les lignes de la page où aller. */
type Suite = string | { texte: string; lignes: { texte: string; vers: string }[] };
function laisserSuite(suite: Suite): void {
  try {
    sessionStorage.setItem(SUITE, JSON.stringify(suite));
  } catch {
    /* stockage refusé par le navigateur : l'annonce, elle, le serait aussi */
  }
}
function lireSuite(): void {
  let suite: Suite | null = null;
  try {
    suite = JSON.parse(sessionStorage.getItem(SUITE) ?? 'null');
    sessionStorage.removeItem(SUITE);
  } catch {
    /* stockage refusé */
  }
  // Un avis à lire : le navigateur ne redescend pas là où l'on était. Il attend la fin du chargement pour le faire.
  history.scrollRestoration = suite ? 'manual' : 'auto';
  const tete = suite && document.querySelector('main .rh-pagehead, main .hr-pagehead');
  if (!suite || !tete) return;
  const alerte = document.createElement('div');
  alerte.className = 'em-alert em-alert--warning';
  alerte.dataset.suite = '';
  alerte.setAttribute('role', 'status');
  const corps = document.createElement('div');
  corps.className = 'em-alert-body';
  const dit = document.createElement('div');
  dit.className = 'em-alert-text';
  dit.textContent = typeof suite === 'string' ? suite : suite.texte;
  corps.append(dit);
  if (typeof suite === 'object')
    for (const ligne of suite.lignes) {
      const lien = document.createElement('a');
      lien.className = 'em-alert-text';
      lien.style.display = 'block';
      lien.href = ligne.vers;
      lien.textContent = ligne.texte;
      corps.append(lien);
    }
  alerte.append(corps);
  tete.after(alerte);
  alerte.tabIndex = -1;
  const montrer = () => {
    alerte.scrollIntoView({ block: 'center' });
    alerte.focus({ preventScroll: true });
  };
  if (document.readyState === 'complete') montrer();
  else window.addEventListener('load', montrer, { once: true });
}
lireSuite();

/** Envoie un geste. Fait : la page s'ouvre de nouveau, à l'adresse demandée, et dit ce que le serveur a répondu. */
export async function faire(bouton: HTMLButtonElement, corps: Corps, vers?: string): Promise<void> {
  const rep = await window.EmelaEnvoi.envoyer(bouton, bouton.dataset.route ?? '/api/paiement/geste', corps);
  bouton.dispatchEvent(new CustomEvent('repondu', { detail: rep, bubbles: true }));
  if (rep.ok) {
    if (vers) history.replaceState(null, '', vers.replace('{ecriture}', encodeURIComponent(rep.data.ecriture ?? '')));
    if (rep.data.suite) laisserSuite(rep.data.suite);
    window.EmelaEnvoi.annoncerEtRecharger(rep.data.dit ?? bouton.dataset.fait ?? '');
    return;
  }
  // Le serveur demande de confirmer autre chose : la case paraît, et le prochain envoi la porte.
  if (rep.data.type) montrerSelonRefus(bouton.closest(TIROIR), rep.data.type);
  if (!rep.data.error || rep.data.recharger) proposerRecharger(bouton);
}

/** Télécharge un document : le serveur n'en garde rien, le navigateur en fait un fichier. */
async function telecharger(bouton: HTMLButtonElement): Promise<void> {
  const rep = await window.EmelaEnvoi.envoyer(
    bouton,
    bouton.dataset.route ?? '/api/paiement/document',
    JSON.parse(bouton.dataset.document ?? '{}'),
  );
  if (!rep.ok) return;
  const octets = Uint8Array.from(atob(rep.data.contenu), (c) => c.charCodeAt(0));
  const type = rep.data.pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const lien = document.createElement('a');
  lien.href = URL.createObjectURL(new Blob([octets], { type }));
  lien.download = rep.data.nom;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(lien.href), 60_000);
}

const champs = (zone: Element) => [...zone.querySelectorAll<Champ>('[name]')];

/** Ne montre que les champs utiles à ce cas ; ceux qu'on cache ne partent pas. */
export function montrerTraits(zone: Element, traits: string[]): void {
  zone.querySelectorAll<HTMLElement>('[data-si]').forEach((bloc) => {
    bloc.hidden = !traits.includes(bloc.dataset.si!);
    champs(bloc).forEach((c) => (c.disabled = bloc.hidden));
  });
}

function ouvrir(bouton: HTMLButtonElement): void {
  const tiroir = document.getElementById(`t-${bouton.dataset.ouvre}`)!;
  const envoi = tiroir.querySelector<HTMLButtonElement>('[data-envoyer]')!;
  window.EmelaEnvoi.effacerRefus(envoi);
  for (const c of champs(tiroir)) {
    if (c instanceof HTMLInputElement && (c.type === 'checkbox' || c.type === 'radio')) c.checked = c.defaultChecked;
    else if (c instanceof HTMLSelectElement)
      c.selectedIndex = Math.max(
        0,
        [...c.options].findIndex((o) => o.defaultSelected),
      );
    else c.value = c.defaultValue;
    if ('readOnly' in c) c.readOnly = false;
  }
  // Une pièce choisie pour un autre ne reste pas dans le tiroir.
  tiroir.querySelectorAll<HTMLInputElement>('input[data-piece-jointe]').forEach((c) => (c.value = ''));
  tiroir.dataset.valeurs = bouton.dataset.valeurs ?? '{}';
  for (const [nom, valeur] of Object.entries(JSON.parse(tiroir.dataset.valeurs)))
    tiroir.querySelectorAll<Champ>(`[name="${nom}"]:not([type="radio"])`).forEach((c) => {
      c.value = String(valeur);
      if ('readOnly' in c) c.readOnly = true; // ouvert sur cette écriture-là : on n'en tape pas une autre par-dessus
    });
  // Ce que la fiche dit déjà, à corriger librement.
  for (const [nom, valeur] of Object.entries(JSON.parse(bouton.dataset.remplis ?? '{}')))
    tiroir.querySelectorAll<Champ>(`[name="${nom}"]`).forEach((c) => (c.value = String(valeur ?? '')));
  for (const nom of (bouton.dataset.coches ?? '').split(' ').filter(Boolean))
    tiroir.querySelectorAll<HTMLInputElement>(`[type="checkbox"][name="${nom}"]`).forEach((c) => (c.checked = true));
  montrerSelonRefus(tiroir, '');
  montrerTraits(tiroir, (bouton.dataset.traits ?? '').split(' '));
  // Ce que le tiroir dit de cette ligne-là, à la place prévue pour chaque chose.
  const textes = JSON.parse(bouton.dataset.textes ?? '{}');
  tiroir.querySelectorAll<HTMLElement>('[data-dit]').forEach((e) => (e.textContent = textes[e.dataset.dit!] ?? ''));
  const sujet = tiroir.querySelector<HTMLElement>('[data-sujet]')!;
  sujet.textContent = bouton.dataset.sujet ?? '';
  sujet.hidden = !sujet.textContent;
  // La coquille met le curseur sur la croix de fermeture, 60 ms après : le premier champ à remplir le reprend. Sauf si la
  // personne écrit déjà plus loin : sa frappe finirait dans le mauvais champ.
  let voulu: Champ | undefined;
  const suivre = (e: FocusEvent) => (voulu = champs(tiroir).find((c) => c === e.target) ?? voulu);
  tiroir.addEventListener('focusin', suivre);
  (window.RhDrawer ?? window.HrDrawer).open(tiroir.id);
  tiroir.dispatchEvent(new CustomEvent('ouvert'));
  setTimeout(() => {
    tiroir.removeEventListener('focusin', suivre);
    const libres = champs(tiroir).filter((c) => c.checkVisibility() && !c.disabled && !('readOnly' in c && c.readOnly));
    if (!libres.some((c) => c === document.activeElement)) (voulu ?? libres[0])?.focus();
  }, 80);
}

/** Les champs nommés de la zone, ou `null` après avoir dit celui qui manque. */
export function recueillir(bouton: HTMLElement, zone: Element): Corps | null {
  const corps: Corps = {};
  for (const c of champs(zone)) {
    if (c.disabled) continue;
    if (c instanceof HTMLInputElement && c.type === 'radio') {
      if (c.checked) corps[c.name] = c.value;
      continue;
    }
    const coche = c instanceof HTMLInputElement && c.type === 'checkbox';
    corps[c.name] = coche ? (c as HTMLInputElement).checked : c.value.trim();
    if ('obligatoire' in c.dataset && !corps[c.name]) {
      // « Pourquoi ? » finit déjà sa phrase.
      const fin = /[?.!]$/.test(c.dataset.libelle!) ? '' : '.';
      window.EmelaEnvoi.afficherRefus(
        bouton,
        `${coche ? 'À cocher d’abord' : 'À remplir'} : ${c.dataset.libelle}${fin}`,
      );
      c.focus();
      return null;
    }
  }
  const groupe = zone.querySelector<HTMLElement>('[role="radiogroup"][data-obligatoire]');
  const radio = groupe?.querySelector<HTMLInputElement>('input:not(:disabled)');
  if (radio && !corps[radio.name]) {
    window.EmelaEnvoi.afficherRefus(bouton, `À choisir : ${groupe!.dataset.libelle}.`);
    radio.focus();
    return null;
  }
  return corps;
}

// Ce qui a été confirmé l'était pour cette écriture-là, ou cette personne-là : une autre redemande.
document.addEventListener('input', (e) => {
  const champ = e.target as HTMLInputElement;
  if (champ.name === 'ecriture' || 'redemande' in champ.dataset) montrerSelonRefus(champ.closest(TIROIR), '');
});
document.addEventListener('click', (e) => {
  const bouton = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!bouton) return;
  if (bouton.dataset.ouvre) ouvrir(bouton);
  else if (bouton.dataset.document) void telecharger(bouton);
  else if (bouton.dataset.envoyer) {
    const zone = bouton.closest<HTMLElement>(TIROIR)!;
    const corps = recueillir(bouton, zone);
    if (corps) void envoyer(bouton, zone, corps);
  }
});

async function envoyer(bouton: HTMLButtonElement, zone: HTMLElement, corps: Corps): Promise<void> {
  // Lus avant l'attente : le tiroir peut s'ouvrir sur une autre fiche pendant que le fichier se lit.
  const envoye = { geste: bouton.dataset.envoyer, ...JSON.parse(zone.dataset.valeurs ?? '{}'), ...corps };
  const vers = bouton.closest<HTMLElement>('[data-vers]')?.dataset.vers;
  const champ = zone.querySelector<HTMLInputElement>('input[data-piece-jointe]');
  if (champ?.files?.length) {
    // Le fichier se lit avant l'envoi : le bouton se bloque dès maintenant, un second clic n'envoie rien.
    bouton.disabled = true;
    const piece = await lireFichier(bouton, champ);
    bouton.disabled = false;
    if (piece === null) return;
    envoye.piece = piece;
  }
  await faire(bouton, envoye, vers);
}

declare global {
  interface Window {
    RhDrawer: { open: (id: string) => void; close: () => void };
    HrDrawer: { open: (id: string) => void; close: () => void };
    fcfa: (n: number) => string;
  }
}
