/* La banque dans le navigateur : voir un relevé avant de l'écrire, choisir une ou plusieurs de nos écritures, dire ce que la banque a fait. */
import type { ApercuReleve, LigneReleve } from '@emela/shared/comptabilite';
import { lireFichier } from '../../../../../packages/shared/src/navigateur/fichier';
import { francs } from '../../../../../packages/shared/src/rh/paiement-textes';
import { montrerTraits } from '../paiement/navigateur';
import { garderLeRefus } from './refus';

const tiroir = (geste: string) => document.getElementById(`t-${geste}`);
const element = <T extends keyof HTMLElementTagNameMap>(nom: T, texte = '', classe = ''): HTMLElementTagNameMap[T] => {
  const e = document.createElement(nom);
  e.textContent = texte;
  if (classe) e.className = classe;
  return e;
};
const combien = (n: number, un: string, plusieurs = `${un}s`) => `${n} ${n > 1 ? plusieurs : un}`;

// ------------------------------------------------------------------ lire un relevé

const releve = tiroir('ecrire_releve');
if (releve) {
  const fichier = releve.querySelector<HTMLInputElement>('[data-piece-jointe]')!;
  const lire = releve.querySelector<HTMLButtonElement>('[data-lire-releve]')!;
  const ecrire = releve.querySelector<HTMLButtonElement>('[data-envoyer]')!;
  const apercu = releve.querySelector<HTMLElement>('[data-apercu]')!;
  const lues = releve.querySelector<HTMLElement>('[data-lues]')!;
  const empreinte = releve.querySelector<HTMLInputElement>('[name="empreinte"]')!;
  const confirmer = releve.querySelector<HTMLElement>('[data-a-confirmer]')!;
  const coche = confirmer.querySelector<HTMLInputElement>('input')!;

  // Un autre fichier : ce que l'on a vu ne vaut plus.
  const oublier = () => {
    apercu.replaceChildren();
    lues.replaceChildren();
    empreinte.value = '';
    ecrire.hidden = true;
    lire.hidden = false;
    confirmer.hidden = coche.disabled = true;
    coche.checked = false;
  };
  releve.addEventListener('ouvert', oublier);
  fichier.addEventListener('change', oublier);

  const liste = (lignes: LigneReleve[]) => {
    const ul = element('ul', '', 'lignes');
    for (const l of lignes) {
      const li = element('li');
      const qui = element('span', '', 'qui');
      qui.append(
        element('b', l.label || 'Ligne sans libellé'),
        element('small', `Le ${l.day}${l.reference ? `, référence ${l.reference}` : ''}`),
      );
      const recu = l.deposit > 0;
      li.append(
        qui,
        element('span', recu ? 'Reçu' : 'Sorti', `em-badge em-badge--${recu ? 'success' : 'neutral'}`),
        element('span', francs(recu ? l.deposit : l.withdrawal), 'combien num'),
      );
      ul.append(li);
    }
    return ul;
  };
  const montrer = (a: ApercuReleve) => {
    const neuves = a.to_write.length;
    const dit: HTMLElement[] = [
      element(
        'p',
        neuves
          ? `${combien(neuves, 'ligne à enregistrer', 'lignes à enregistrer')} : ${francs(a.total_deposit)} reçus, ${francs(a.total_withdrawal)} sortis.`
          : 'Toutes ces lignes sont déjà lues : il n’y a rien à enregistrer.',
        'fort',
      ),
    ];
    if (neuves && a.already_there)
      dit.push(element('p', `${combien(a.already_there, 'autre est déjà lue', 'autres sont déjà lues')}.`));
    if (a.left_out.length) {
      const reste = element('details', '', 'groupe');
      const ul = element('ul', '', 'lignes');
      ul.append(
        ...a.left_out.map((l) =>
          element('li', `Ligne ${l.line} : ${[l.label, l.amount].filter(Boolean).join(', ') || 'sans montant'}`),
        ),
      );
      reste.append(
        element(
          'summary',
          `${combien(a.left_out.length, 'ligne laissée de côté', 'lignes laissées de côté')} : un solde, un total`,
        ),
        ul,
      );
      dit.push(reste);
    }
    // Le résumé se dit à voix haute ; la liste, jusqu'à mille lignes, se lit quand on y va.
    apercu.replaceChildren(...dit);
    lues.replaceChildren(...(neuves ? [liste(a.to_write)] : []));
    empreinte.value = a.digest;
    ecrire.hidden = !neuves;
    lire.hidden = true;
    const doutes = a.to_confirm.map((l) => l.line);
    if (neuves && (doutes.length || a.one_way)) {
      // Une seule case, mais elle dit tout ce qu'elle confirme.
      const sens = a.total_deposit > 0 ? 'de l’argent reçu' : 'de l’argent sorti';
      const quoi = [
        a.one_way && `toutes ces lignes sont ${sens}, aucune ne va dans l’autre sens`,
        doutes.length > 1 && `les lignes ${doutes.join(', ')} se ressemblent, et sont toutes vraies`,
        doutes.length === 1 && `la ligne ${doutes[0]} ressemble à une autre, et elle est vraie`,
      ].filter(Boolean);
      confirmer.querySelector('[data-confirmer-quoi]')!.textContent =
        `J’ai vérifié sur le relevé : ${quoi.join(' ; et ')}.`;
      confirmer.hidden = coche.disabled = false;
    }
  };
  lire.addEventListener('click', async () => {
    window.EmelaEnvoi.effacerRefus(lire);
    if (!fichier.files?.length) {
      window.EmelaEnvoi.afficherRefus(lire, 'À remplir : Le relevé.');
      fichier.focus();
      return;
    }
    const piece = await lireFichier(lire, fichier);
    if (!piece) return;
    const { banque } = JSON.parse(releve.dataset.valeurs ?? '{}');
    const rep = await window.EmelaEnvoi.envoyer(lire, '/api/comptabilite/releve', { banque, piece });
    if (rep.ok) montrer(rep.data as ApercuReleve);
  });
}

// ------------------------------------------------------------------ choisir dans nos écritures

const choix = tiroir('rapprocher_ligne');
if (choix) {
  const pieces = choix.querySelector<HTMLInputElement>('[name="pieces"]')!;
  const trier = choix.querySelector<HTMLInputElement>('[data-trier]')!;
  const cases = [...choix.querySelectorAll<HTMLInputElement>('[data-choisie]')];
  const aucune = choix.querySelector<HTMLElement>('[data-aucune]')!;
  // « 600 000 », « 600000 », « électricité », « electricite » : la même recherche.
  const simple = (texte: string) =>
    texte
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/(\d)\s+(?=\d)/g, '$1')
      .trim();
  const textes = new Map(cases.map((c) => [c, simple(c.closest<HTMLElement>('label')!.dataset.texte!)]));
  let sens = '';
  const filtrer = () => {
    const mots = simple(trier.value);
    for (const c of cases) {
      const ligne = c.closest<HTMLElement>('label')!;
      // Une écriture cochée reste visible : ce que l'on ne voit pas ne part pas.
      ligne.hidden = ligne.dataset.sens !== sens || (!c.checked && !textes.get(c)!.includes(mots));
    }
    aucune.hidden = cases.some((c) => !c.closest<HTMLElement>('label')!.hidden);
  };
  choix.addEventListener('ouvert', () => {
    const bouton = JSON.parse(choix.dataset.valeurs ?? '{}');
    sens =
      document
        .querySelector<HTMLElement>(
          `[data-ouvre="rapprocher_ligne"][data-traits^="plusieurs"][data-valeurs*="${CSS.escape(bouton.ligne)}"]`,
        )
        ?.dataset.traits?.split(' ')[1] ?? '';
    cases.forEach((c) => (c.checked = false));
    trier.value = '';
    pieces.value = bouton.pieces ?? '';
    filtrer();
  });
  trier.addEventListener('input', filtrer);
  choix.addEventListener('change', (e) => {
    if (!(e.target as HTMLElement).dataset.choisie) return;
    const choisies = cases.filter((c) => c.checked).map((c) => JSON.parse(c.dataset.choisie!));
    pieces.value = choisies.length ? JSON.stringify(choisies) : '';
    // D'autres écritures, une autre somme : ce qui a été confirmé se redemande.
    const confirme = choix.querySelector<HTMLElement>('[data-si-refus]')!;
    confirme.hidden = true;
    confirme.querySelectorAll('input').forEach((c) => ((c.checked = false), (c.disabled = true)));
  });
}

// ------------------------------------------------------------------ dire ce que la banque a fait

const explication = tiroir('expliquer_ligne');
if (explication) {
  const radios = [...explication.querySelectorAll<HTMLInputElement>('[name="objet"]')];
  let sens = '';
  const montrer = () => {
    const autre = radios.find((r) => r.checked && !r.disabled)?.value === 'autre';
    montrerTraits(explication, [sens, autre ? `autre-${sens}` : '']);
  };
  explication.addEventListener('ouvert', () => {
    sens = radios.find((r) => !r.disabled)?.closest<HTMLElement>('[data-si]')?.dataset.si ?? '';
    montrer();
  });
  radios.forEach((r) => r.addEventListener('change', montrer));
}
// Nous avons déjà ce montant : qui explique, puis qui valide, disent que c'est un autre argent.
for (const geste of ['expliquer_ligne', 'valider_explication']) garderLeRefus(tiroir(geste), 'AlreadyOursError');

// Arrivée par une recherche : la page se recharge après un geste sans demander « renvoyer le formulaire ? ».
if (document.querySelector('[data-cherche]')) history.replaceState(null, '', location.href);
