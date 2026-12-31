/* Le guichet, dans le navigateur : les deux temps de l'encaissement, et la réponse perdue.
   La référence d'un versement naît à l'ouverture du formulaire. Elle reste dans l'onglet jusqu'à une réponse sûre : un
   nouvel envoi porte la même, et le serveur rend alors le premier versement au lieu d'en créer un second. */
import '../paiement/navigateur';

type Attente = { reference: string; montant: string; mode: string; piece: string };
/** Un doute est à celui qui a l'argent : sur un poste partagé, le suivant le lit, sans pouvoir le reprendre. */
type Ou = { frais: string; caissier: string };
const debut = (frais: string): string => `emela:versement:${frais}:`;
const lire = ({ frais, caissier }: Ou): Attente | null => {
  try {
    return JSON.parse(sessionStorage.getItem(debut(frais) + caissier) ?? 'null');
  } catch {
    return null;
  }
};
const caissiersEnDoute = (frais: string): string[] => {
  try {
    return Object.keys(sessionStorage).flatMap((c) =>
      c.startsWith(debut(frais)) ? [c.slice(debut(frais).length)] : [],
    );
  } catch {
    return [];
  }
};
const garder = ({ frais, caissier }: Ou, attente: Attente | null): void => {
  try {
    if (attente) sessionStorage.setItem(debut(frais) + caissier, JSON.stringify(attente));
    else sessionStorage.removeItem(debut(frais) + caissier);
  } catch {
    /* stockage refusé : la page rechargée montre quand même les versements */
  }
};
type Connu = { reference: string; name: string; montant: number; mode: string; recu: string | null; jour: string };
const connusDe = (bloc: HTMLElement | null): Connu[] => JSON.parse(bloc?.dataset.references ?? '[]');
const aujourdhui = (): string =>
  new Intl.DateTimeFormat('fr-CA', { timeZone: 'Africa/Porto-Novo', dateStyle: 'short' }).format(new Date());
/** « ESP-261231-7F3K9A2C » : lisible sur un reçu, et jamais deux fois la même. */
const nouvelle = (): string => {
  const jour = aujourdhui();
  const hasard = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]);
  return `ESP-${jour.replace(/-/g, '').slice(2)}-${hasard.join('')}`;
};

const tiroir = document.getElementById('t-encaisser');
if (tiroir) {
  const un = <E extends HTMLElement>(s: string): E => tiroir.querySelector<E>(s)!;
  const montant = un<HTMLInputElement>('[name="montant"]');
  const reference = un<HTMLInputElement>('[name="reference"]');
  const piece = un<HTMLInputElement>('#v-piece');
  const envoi = un<HTMLButtonElement>('[data-envoyer]');
  const modes = [...tiroir.querySelectorAll<HTMLInputElement>('[name="mode"]')];
  const choisi = (): HTMLInputElement | undefined => modes.find((m) => m.checked);
  const especes = (): boolean => !choisi()?.dataset.piece;
  let nee = '';
  /** Le frais dont la réponse s'est perdue : jusqu'au rechargement, on renvoie la même chose ou rien. */
  let incertain = '';
  let textes: Record<string, string> = {};

  const temps = (lequel: 'saisir' | 'relire'): void => {
    tiroir.querySelectorAll<HTMLElement>('[data-temps]').forEach((e) => (e.hidden = e.dataset.temps !== lequel));
    un(lequel === 'saisir' ? '[name="montant"]' : '[data-recap]').focus();
  };
  const montrerPiece = (): void => {
    un('[data-la-piece]').hidden = !choisi();
    un('[data-piece-nom]').textContent = choisi()?.dataset.piece || 'Numéro du reçu fait à la main (facultatif)';
    un('[data-piece-aide]').textContent = especes()
      ? 'Seulement si l’argent a été reçu pendant une panne, sur le carnet.'
      : 'Tel qu’il est écrit. Il ne sert qu’une fois sur ce compte ; sur celui d’un autre étudiant, la page ne le voit pas.';
  };
  modes.forEach((m) => m.addEventListener('change', montrerPiece));
  const ouvert = (): Ou => JSON.parse(tiroir.dataset.valeurs ?? '{}');
  const memeAujourdhui = (montant: number, mode: string): Connu | undefined =>
    connusDe(document.querySelector<HTMLElement>(`[data-frais="${ouvert().frais}"]`)).find(
      (v) => v.montant === montant && v.mode === mode && v.jour === aujourdhui() && v.recu,
    );

  // Le bouton qui ouvre donne ce que la page a lu ; l'événement « ouvert » vient après le remplissage.
  document.addEventListener('click', (e) => {
    const bouton = (e.target as Element).closest<HTMLElement>('[data-ouvre="encaisser"]');
    if (bouton) textes = JSON.parse(bouton.dataset.textes ?? '{}');
  }, true); // prettier-ignore
  tiroir.addEventListener('ouvert', () => {
    const attente = lire(ouvert());
    nee = attente?.reference ?? nouvelle();
    montant.value = attente?.montant ?? '';
    piece.value = attente?.piece ?? '';
    modes.forEach((m) => (m.checked = m.value === attente?.mode));
    montrerPiece();
    temps('saisir');
    if (incertain && incertain === ouvert().frais) un('[data-relire]').click();
  });

  un('[data-relire]').addEventListener('click', (e) => {
    const bouton = e.currentTarget as HTMLElement;
    const refuser = (texte: string, champ: HTMLElement): void => {
      window.EmelaEnvoi.afficherRefus(bouton, texte);
      champ.focus();
    };
    const francs = montant.value.replace(/\s/g, '');
    if (!/^\d{1,9}$/.test(francs) || Number(francs) === 0)
      return refuser('Écrivez le montant reçu en francs entiers, en chiffres seulement.', montant);
    const mode = choisi();
    if (!mode) return refuser('À choisir : le mode de paiement.', modes[0]);
    if (mode.dataset.piece && !piece.value.trim()) return refuser(`À remplir : ${mode.dataset.piece}.`, piece);
    window.EmelaEnvoi.effacerRefus(bouton);
    reference.value = piece.value.trim() || nee;
    const somme = window.fcfa(Number(francs));
    const recap = un('[data-recap]');
    const fort = document.createElement('b');
    fort.className = 'num';
    fort.textContent = somme;
    recap.replaceChildren(
      fort,
      ` ${mode.dataset.en}${mode.dataset.piece ? `, n° ${piece.value.trim()}` : ''}, de ${textes.qui}, ${textes.pour}.`,
    );
    un('[data-surplus]').hidden = Number(francs) <= Number(textes.reste_exact);
    envoi.textContent = `Encaisser ${somme}`;
    const deja = memeAujourdhui(Number(francs), mode.value);
    const pareil = un('[data-pareil]');
    pareil.hidden = !deja;
    pareil.textContent = deja
      ? `Un versement du même montant, par le même moyen, est déjà enregistré aujourd’hui sur ce compte : reçu ${deja.recu}. Si c’est celui-là, n’encaissez pas une seconde fois.`
      : '';
    temps('relire');
    un('[data-corriger]').hidden = incertain === ouvert().frais;
  });
  un('[data-corriger]').addEventListener('click', () => temps('saisir'));
  // Entrée dans un champ : la relecture, jamais l'envoi.
  tiroir.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type !== 'hidden') {
      e.preventDefault();
      un('[data-relire]').click();
    }
  });

  // Avant l'envoi : la référence se garde. Après : elle s'oublie dès que le serveur a dit non pour de bon.
  document.addEventListener('click', (e) => {
    if ((e.target as Element).closest('[data-envoyer]') !== envoi) return;
    garder(ouvert(), { reference: reference.value, montant: montant.value, mode: choisi()?.value ?? '', piece: piece.value });
  }, true); // prettier-ignore
  envoi.addEventListener('repondu', (e) => {
    const { ok, data } = (e as CustomEvent).detail;
    const { frais } = ouvert();
    if (ok) return;
    // Un doute ne se lève qu'en relisant la page : un refus reçu ensuite ne dit rien du premier envoi.
    if (!data.error || data.incertain) {
      incertain = frais;
      un('[data-corriger]').hidden = true;
    } else if (incertain !== frais) garder(ouvert(), null);
  });
}

// La page vient d'être relue au serveur : ce qui attendait une réponse en a une.
document.querySelectorAll<HTMLElement>('[data-frais]').forEach((bloc) => {
  const frais = bloc.dataset.frais!;
  const moi = { frais, caissier: bloc.dataset.caissier! };
  for (const caissier of caissiersEnDoute(frais).filter((c) => c !== moi.caissier)) {
    const sien = lire({ frais, caissier });
    if (!sien) continue;
    if (connusDe(bloc).some((v) => v.reference === sien.reference)) garder({ frais, caissier }, null);
    else {
      const avis = bloc.querySelector<HTMLElement>('[data-attente-autre]')!;
      avis.querySelector('[data-attente-somme]')!.textContent = window.fcfa(Number(sien.montant.replace(/\s/g, '')));
      avis.hidden = false;
    }
  }
  const attente = lire(moi);
  if (!attente) return;
  const trouve = connusDe(bloc).find((v) => v.reference === attente.reference);
  if (trouve) {
    garder(moi, null);
    const url = new URL(location.href);
    if (url.searchParams.get('recu') !== trouve.name) {
      url.searchParams.set('recu', trouve.name);
      location.replace(url);
    }
    return;
  }
  const alerte = bloc.querySelector<HTMLElement>('[data-attente]')!;
  alerte.querySelector('[data-attente-somme]')!.textContent = window.fcfa(Number(attente.montant.replace(/\s/g, '')));
  alerte.hidden = false;
  alerte.querySelector('[data-oublier]')!.addEventListener('click', () => {
    garder(moi, null);
    alerte.hidden = true;
  });
});
