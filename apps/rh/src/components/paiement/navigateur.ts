/* Les gestes du paiement, dans le navigateur. Un bouton `data-ouvre` ouvre un tiroir et le remplit ; un bouton
   `data-envoyer` envoie les champs nommés de son tiroir ; un bouton `data-document` télécharge.
   Après un geste, la page se recharge : ce qu'on lit vient toujours du serveur. */

import { lireFichier } from '../paie/piece';

type Champ = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
export type Corps = Record<string, unknown>;

/** Sous le refus affiché : relire la page avant de recommencer. */
function proposerRecharger(bouton: HTMLElement): void {
  const zone = bouton.closest('.rh-drawer, [data-zone-refus], .rh-card') ?? document;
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
    bloc.querySelectorAll<HTMLInputElement>('[name]').forEach((c) => (c.disabled = bloc.hidden));
  });
}

/** Envoie un geste. Fait : la page s'ouvre de nouveau, à l'adresse demandée, et dit ce que le serveur a répondu. */
export async function faire(bouton: HTMLButtonElement, corps: Corps, vers?: string): Promise<void> {
  const rep = await window.EmelaEnvoi.envoyer(bouton, bouton.dataset.route ?? '/api/paiement/geste', corps);
  if (rep.ok) {
    if (vers) history.replaceState(null, '', vers.replace('{ecriture}', encodeURIComponent(rep.data.ecriture ?? '')));
    window.EmelaEnvoi.annoncerEtRecharger(rep.data.dit);
    return;
  }
  // Le serveur demande de confirmer autre chose : la case paraît, et le prochain envoi la porte.
  if (rep.data.type) montrerSelonRefus(bouton.closest('.rh-drawer'), rep.data.type);
  if (!rep.data.error || rep.data.recharger) proposerRecharger(bouton);
}

/** Télécharge un document : le serveur n'en garde rien, le navigateur en fait un fichier. */
async function telecharger(bouton: HTMLButtonElement): Promise<void> {
  const rep = await window.EmelaEnvoi.envoyer(
    bouton,
    '/api/paiement/document',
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
  montrerSelonRefus(tiroir, '');
  montrerTraits(tiroir, (bouton.dataset.traits ?? '').split(' '));
  // Ce que le tiroir dit de cette ligne-là, à la place prévue pour chaque chose.
  const textes = JSON.parse(bouton.dataset.textes ?? '{}');
  tiroir.querySelectorAll<HTMLElement>('[data-dit]').forEach((e) => (e.textContent = textes[e.dataset.dit!] ?? ''));
  const sujet = tiroir.querySelector<HTMLElement>('[data-sujet]')!;
  sujet.textContent = bouton.dataset.sujet ?? '';
  sujet.hidden = !sujet.textContent;
  window.RhDrawer.open(tiroir.id);
  tiroir.dispatchEvent(new CustomEvent('ouvert'));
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
      window.EmelaEnvoi.afficherRefus(bouton, `${coche ? 'À cocher d’abord' : 'À remplir'} : ${c.dataset.libelle}.`);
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

document.addEventListener('click', (e) => {
  const bouton = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!bouton) return;
  if (bouton.dataset.ouvre) ouvrir(bouton);
  else if (bouton.dataset.document) void telecharger(bouton);
  else if (bouton.dataset.envoyer) {
    const zone = bouton.closest<HTMLElement>('.rh-drawer')!;
    const corps = recueillir(bouton, zone);
    if (corps) void envoyer(bouton, zone, corps);
  }
});

async function envoyer(bouton: HTMLButtonElement, zone: HTMLElement, corps: Corps): Promise<void> {
  const champ = zone.querySelector<HTMLInputElement>('input[data-piece-jointe]');
  if (champ?.files?.length) {
    // Le fichier se lit avant l'envoi : le bouton se bloque dès maintenant, un second clic n'envoie rien.
    bouton.disabled = true;
    const piece = await lireFichier(bouton, champ);
    bouton.disabled = false;
    if (piece === null) return;
    corps.piece = piece;
  }
  await faire(
    bouton,
    { geste: bouton.dataset.envoyer, ...JSON.parse(zone.dataset.valeurs ?? '{}'), ...corps },
    bouton.closest<HTMLElement>('[data-vers]')?.dataset.vers,
  );
}

declare global {
  interface Window {
    RhDrawer: { open: (id: string) => void; close: () => void };
    fcfa: (n: number) => string;
  }
}
