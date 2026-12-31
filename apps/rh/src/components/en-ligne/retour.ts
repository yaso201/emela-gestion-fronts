/* La page de retour. Être revenu ne prouve rien : on demande au serveur, qui redemande au prestataire. */
import type { Suivi } from '@emela/shared/en-ligne';
import { demander, francs, LIEN, montrer, par, SUIVI } from './commun';

// Ce que le prestataire a mis dans l'adresse n'est pas lu, et n'y reste pas.
history.replaceState(null, '', location.pathname);
const suivi = SUIVI.lire();
const DEBUT = Date.now();
const LONG = 90_000;
const TROP_LONG = 10 * 60_000;

const pause = (ms: number) => new Promise((fait) => setTimeout(fait, ms));

function dire(s: Suivi): void {
  document.querySelectorAll('[data-reference]').forEach((e) => (e.textContent = s.reference));
  if (s.state === 'paid') {
    par('paye-somme').textContent = francs(s.amount);
    par('paye-recu').textContent = `Reçu ${s.receipt_number}.`;
    par('paye-reste').textContent = s.overpaid
      ? `Vous avez payé ${francs(s.overpaid)} de plus que ce que vous deviez : cette somme reste à votre compte.`
      : s.remaining
        ? `Il reste ${francs(s.remaining)} à payer.`
        : 'Il ne reste rien à payer.';
    montrer('paye');
    par('paye').focus();
    void preparerRecu();
  } else if (s.state === 'aside') montrer('a-part');
  else if (s.state === 'failed') montrer('rate');
}

/** Le reçu s'ouvre dans un autre onglet, depuis la mémoire du navigateur : il n'a pas d'adresse à transmettre. */
async function preparerRecu(): Promise<void> {
  const rep = await demander<{ html: string }>('recu', { suivi });
  const lien = par<HTMLAnchorElement>('voir-recu');
  if (!rep.ok) return void (par('recu-refus').hidden = false);
  lien.href = URL.createObjectURL(new Blob([rep.data.html], { type: 'text/html;charset=utf-8' }));
  lien.hidden = false;
}

async function suivre(): Promise<void> {
  if (!suivi) return montrer('sans-suivi');
  montrer('verifie');
  for (;;) {
    const rep = await demander<Suivi>('suivi', { suivi });
    if (rep.ok && rep.data.state !== 'waiting') return dire(rep.data);
    if (rep.ok) document.querySelectorAll('[data-reference]').forEach((e) => (e.textContent = rep.data.reference));
    if (!rep.ok && rep.status >= 400 && rep.status < 500 && rep.status !== 429) {
      par('perdu-dit').textContent = rep.dit;
      return montrer('perdu');
    }
    const passe = Date.now() - DEBUT;
    par('coupe').hidden = rep.ok;
    par('long').hidden = passe < LONG;
    if (passe > TROP_LONG) return void (par('tourne').hidden = true);
    await pause(passe < LONG ? 5_000 : 15_000);
  }
}

document.querySelectorAll<HTMLElement>('[data-recommencer]').forEach((e) => (e.hidden = !LIEN.lire()));
void suivre();
