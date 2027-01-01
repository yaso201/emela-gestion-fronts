/* La page qui paie. Le lien quitte l'adresse avant tout le reste ; aucun montant n'est calculé ici. */
import type { Choix, Depart, Dette, Lien } from '@emela/shared/en-ligne';
import { demander, francs, jour, LIEN, montrer, par, poser, SUIVI } from './commun';

let lien = '';
let vu: Lien | null = null;
let accords: { trop?: boolean; encore?: boolean } = {};

function lireLien(): void {
  const lu = location.hash.slice(1);
  if (lu) {
    history.replaceState(null, '', location.pathname);
    LIEN.garder(lu);
  }
  lien = lu || LIEN.lire();
}

const refuser = (texte: string): void => {
  const refus = par('refus');
  refus.textContent = texte;
  refus.hidden = !texte;
  if (texte) refus.scrollIntoView({ block: 'nearest' });
};

const DIRE: Record<Choix['kind'], (c: Choix) => string> = {
  late: () => 'Ce qui est en retard',
  next: (c) => `Jusqu’à l’échéance du ${jour(c.until!)}`,
  all: () => 'Tout ce qui reste',
};
function choix(nom: string, valeur: string, titre: string, sous: string, somme: string): HTMLLabelElement {
  const radio = poser('input');
  Object.assign(radio, { type: 'radio', name: nom, value: valeur });
  const texte = poser('span', titre);
  if (sous) texte.append(poser('small', sous));
  const ligne = poser('label', '', radio, texte);
  ligne.className = 'choix';
  if (somme) ligne.append(poser('b', somme));
  return ligne;
}

const coche = (nom: string): string =>
  document.querySelector<HTMLInputElement>(`input[name="${nom}"]:checked`)?.value ?? '';
const dette = (): Dette | undefined => vu!.fees.find((f) => f.fee === coche('frais'));

function montrerMontants(): void {
  const d = dette();
  par('montants').replaceChildren(
    ...(d?.choices ?? []).map((c) => choix('montant', String(c.amount), DIRE[c.kind](c), '', francs(c.amount))),
    choix('montant', 'autre', 'Un autre montant', '', ''),
  );
  par('montants').querySelector<HTMLInputElement>('input')!.checked = true;
  choisir();
}
function choisir(): void {
  accords = {};
  refuser('');
  const autre = coche('montant') === 'autre';
  par('autre').hidden = !autre;
  const n = montant();
  par('lancer').textContent = /^\d+$/.test(n) ? `Payer ${francs(Number(n))}` : 'Payer';
}
const montant = (): string =>
  coche('montant') === 'autre' ? par<HTMLInputElement>('somme').value.replace(/[\s.]/g, '') : coche('montant');

const ETATS = { waiting: 'en attente de confirmation', paid: 'payé', aside: 'reçu, à vérifier par l’université' };
function montrerRecents(): void {
  par('recents').hidden = !vu!.recent.length;
  par('recents')
    .querySelector('ul')!
    .replaceChildren(
      ...vu!.recent.map((r) =>
        poser('li', `${francs(r.amount)}, le ${jour(r.on)} : ${ETATS[r.state]} (${r.reference})`),
      ),
    );
}

async function ouvrir(): Promise<void> {
  if (!lien) return montrer('sans-lien');
  montrer('attente');
  const rep = await demander<Lien>('lien', { lien });
  if (!rep.ok) {
    par('ferme-dit').textContent = rep.dit;
    // Sans réponse, le lien est peut-être bon : on propose de recommencer.
    par('reessayer').hidden = rep.status !== 0 && rep.status < 500;
    return montrer('ferme');
  }
  vu = rep.data;
  par('pour').textContent = vu.for ? `Pour ${vu.for}` : '';
  montrerRecents();
  if (!vu.fees.length) return montrer('rien-du');
  par('frais').replaceChildren(
    ...vu.fees.map((f) =>
      choix('frais', f.fee, f.student ? `${f.student}, ${f.label}` : f.label, 'reste à payer', francs(f.remaining)),
    ),
  );
  par('frais').querySelector<HTMLInputElement>('input')!.checked = true;
  par('bornes').textContent = `De ${francs(vu.smallest)} à ${francs(vu.largest)}, en chiffres.`;
  par('commission').hidden = !vu.percent;
  montrerMontants();
  montrer('payer');
}

/** Il faut d'abord un oui : la page dit pourquoi, et rien ne part avant. */
function accorder(texte: string, oui: string, suite: () => void): void {
  par('accord-dit').textContent = texte;
  const bouton = par<HTMLButtonElement>('accord-oui');
  bouton.textContent = oui;
  bouton.disabled = false;
  bouton.onclick = () => {
    bouton.disabled = true;
    suite();
  };
  montrer('accord');
  par('accord').focus();
}

function partir(url: string): void {
  par('attente-dit').textContent = 'Vous allez chez le prestataire de paiement…';
  montrer('attente');
  location.assign(url);
}

async function lancer(): Promise<void> {
  const somme = montant();
  if (!/^\d{1,9}$/.test(somme)) {
    refuser('Écrivez le montant en chiffres, sans centimes.');
    par('somme').focus();
    return;
  }
  const bouton = par<HTMLButtonElement>('lancer');
  if (bouton.disabled) return;
  bouton.disabled = true;
  refuser('');
  const rep = await demander<Depart>('payer', {
    lien,
    frais: coche('frais'),
    montant: somme,
    suivi: SUIVI.lire() || undefined,
    ...accords,
  });
  bouton.disabled = false;
  if (!rep.ok) {
    montrer('payer');
    return refuser(rep.dit);
  }
  const d = rep.data;
  if (d.needs === 'overpayment')
    return accorder(
      `Il reste ${francs(d.remaining)} à payer. Vous paierez ${francs(d.overpaid)} de trop : cette somme restera à votre compte, à l’université.`,
      `Payer quand même ${francs(Number(somme))}`,
      () => {
        accords.trop = true;
        void lancer();
      },
    );
  if (d.needs === 'again')
    return accorder(
      `Un paiement de ${francs(d.amount)} est déjà parti ${d.minutes ? `il y a ${d.minutes} min` : 'à l’instant'}. Si vous l’avez validé sur votre téléphone, attendez : il sera compté. En lancer un autre vous ferait payer deux fois.`,
      'En lancer un autre',
      () => {
        accords.encore = true;
        void lancer();
      },
    );
  SUIVI.garder(d.follow);
  // Sans adresse, ce paiement est sans doute déjà fait : la page de suivi le dit.
  const url = d.url ?? '/payer/retour';
  if (d.service_fee)
    return accorder(
      `Vous paierez ${francs(d.total!)} : ${francs(Number(somme))} pour l’université, et ${francs(d.service_fee)} pour le prestataire de paiement.`,
      `Payer ${francs(d.total!)}`,
      () => partir(url),
    );
  partir(url);
}

lireLien();
// Un second lien, ouvert dans le même onglet, ne recharge pas la page.
window.addEventListener('hashchange', () => {
  lireLien();
  void ouvrir();
});
// « Précédent », depuis le prestataire : la page revient telle qu'on l'a laissée, et ce qu'elle disait n'est plus vrai.
window.addEventListener('pageshow', (e) => {
  if (e.persisted) void ouvrir();
});
par('frais').addEventListener('change', montrerMontants);
par('montants').addEventListener('change', () => {
  choisir();
  if (coche('montant') === 'autre') par('somme').focus();
});
par('somme').addEventListener('input', choisir);
par('formulaire').addEventListener('submit', (e) => {
  e.preventDefault();
  void lancer();
});
par('accord-non').addEventListener('click', () => {
  accords = {};
  void ouvrir();
});
par('reessayer').addEventListener('click', () => void ouvrir());
void ouvrir();
