/* ============================================================
   @emela/shared — La comptabilité à l'écran : ce que l'on dit, en français et sans mot d'un logiciel.
   ============================================================ */
import { dateFr } from '../dates';
import type { RefusServeur } from '../erreurs';
import { francs } from '../rh/paiement-textes';
import type { CorpsCompta, Exercice, Moyen, PaiementFait, PieceDuMois, PointDuMois, ReponseCompta } from './client';

const MOYENS: Record<Moyen | 'banque' | 'bureau', string> = {
  virement: 'Virement',
  cheque: 'Chèque',
  especes: 'Espèces',
  prelevement: 'Prélèvement',
  banque: 'Par la banque',
  bureau: 'Écrit au bureau',
};
export const nomMoyen = (moyen: PaiementFait['way']): string => MOYENS[moyen];
export const ligne = (n: number, un: string, plusieurs = `${un}s`): string => `${n} ${n > 1 ? plusieurs : un}`;
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** « samedi 10/10/2026 » : une échéance qui tombe un jour sans banque se voit. */
export const jourEtDate = (iso: string): string =>
  `${JOURS[new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()]} ${dateFr(iso)}`;
/** « A, B ou C » : à qui le demander. */
export const nommerPersonnes = (noms: string[]): string =>
  noms.length > 1 ? `${noms.slice(0, -1).join(', ')} ou ${noms.at(-1)}` : (noms[0] ?? 'personne pour l’instant');

/** « Bénéfice de 10 F », « Perte de 10 F » : un nombre négatif ne se lit pas seul. */
export const direResultat = (montant: number): string =>
  montant === 0 ? 'Ni bénéfice, ni perte' : `${montant > 0 ? 'Bénéfice' : 'Perte'} de ${francs(Math.abs(montant))}`;
/** « 12 versements attendent depuis le 03/01/2027 » ; la comptabilité compte aussi les remboursements et les écarts : des pièces. */
export const direAttente = (a: { count: number; since: string | null }, nom = 'pièce'): string =>
  `${ligne(a.count, `${nom} attend`, `${nom}s attendent`)} depuis le ${dateFr(a.since)}`;
/** « : 50 000 F reçus, 5 000 F rendus ». Les deux ne s'additionnent pas ; un écart de caisse n'est ni l'un ni l'autre. */
export const direArgent = (a: { received?: number; returned?: number }): string => {
  const dits = [a.received ? `${francs(a.received)} reçus` : '', a.returned ? `${francs(a.returned)} rendus` : ''];
  const dit = dits.filter(Boolean).join(', ');
  return dit && ` : ${dit}`;
};

/** « 2 paiements en ligne sont reçus et pas encore comptés. » : ils ne se rattrapent pas ici. Rien s'il n'y en a pas. */
export const direEnLigne = (combien = 0): string =>
  combien
    ? `${ligne(combien, 'paiement en ligne est reçu et pas encore compté', 'paiements en ligne sont reçus et pas encore comptés')}.`
    : '';

export const ETATS_EXERCICE: Record<Exercice['state'], { label: string; variant: string }> = {
  closed: { label: 'Clos', variant: 'neutral' },
  past: { label: 'Fini, à clore', variant: 'warning' },
  current: { label: 'Ouvert', variant: 'success' },
  next: { label: 'À venir', variant: 'info' },
};

/** Où l'on règle chaque point de la liste de fermeture. Sans page à nous, on dit où : « au bureau ». */
type Reglage = { vers?: string; texte: string };
const PAIE: Reglage = { vers: '/paie/controle', texte: 'Voir le contrôle de la paie' };
const VACATAIRES: Reglage = { vers: '/paiement/vacataires', texte: 'Voir les notes de vacataires' };
const A_TRAITER: Reglage = { vers: '/scolarite/a-traiter', texte: 'Voir ce que la scolarité doit traiter' };
const BANQUE: Reglage = { vers: '/comptabilite/banque', texte: 'Donner une explication à chaque ligne du relevé' };
const FIN_D_EXERCICE: Reglage = { vers: '/cloture', texte: 'Voir la fin de l’exercice' };
// Deux pages d'autres lots (G23, G25) : éteintes, le serveur ne dit rien de ces points.
const EN_LIGNE: Reglage = { vers: '/scolarite/en-ligne', texte: 'Voir les paiements en ligne' };
const CREANCES: Reglage = { vers: '/scolarite/creances', texte: 'Voir ce que doivent les étudiants' };
const REGLAGES: Record<string, Reglage> = {
  MONTH_NOT_OVER: { texte: 'Le mois se ferme à partir du premier jour du mois suivant.' },
  DRAFT: { texte: 'Ces pièces ont été commencées au bureau : qui les a commencées les finit ou les supprime.' },
  ENTRY_FAILED: A_TRAITER,
  RECEIPT_NOT_BOOKED: A_TRAITER,
  REFUND_NOT_BOOKED: A_TRAITER,
  RECEIPT_CANCELLED: { texte: 'Demandez à la personne nommée où est l’argent, et écrivez sa réponse en fermant.' },
  PAYMENT_CANCELLED: {
    texte: 'Demandez à la personne nommée si l’argent est resté chez nous, et écrivez sa réponse en fermant.',
  },
  MONEY_IN_TRANSIT: { vers: '/scolarite/banque', texte: 'Voir l’argent porté à la banque' },
  DEPRECIATION_LATE: {
    texte: 'Le serveur passe les amortissements chaque nuit. S’ils manquent encore demain, prévenez l’administrateur.',
  },
  STATEMENTS_WRONG: { vers: '/comptabilite/etats?etat=balance', texte: 'Lire les états, et ce qu’ils disent dessous' },
  BANK_ENTRY_NOT_CLEARED: {
    vers: '/comptabilite/banque?vue=pas-encore-vues',
    texte: 'Voir ce que la banque n’a pas encore montré',
  },
  STATEMENT_LINE_UNEXPLAINED: BANQUE,
  ORDER_NOT_SETTLED: { vers: '/paiement', texte: 'Voir les ordres de virement' },
  // La comptabilité ne lit pas la page des acomptes : on dit à qui demander.
  ACOMPTE_NOT_WITHHELD: {
    texte: 'Demandez à la personne de la paie sur quel bulletin il se retient, et écrivez sa réponse en fermant.',
  },
  ORGANISM_LATE: { vers: '/declarations', texte: 'Voir ce qui est dû aux organismes' },
  YEAR_END_NOT_DONE: FIN_D_EXERCICE,
  YEAR_END_PREPARED: FIN_D_EXERCICE,
  YEAR_END_CHANGED: FIN_D_EXERCICE,
  ONLINE_OWED: EN_LIGNE,
  ONLINE_ASIDE: EN_LIGNE,
  ONLINE_TO_CONFIRM: EN_LIGNE,
  ONLINE_GAPS: EN_LIGNE,
  RECEIVABLE_NOT_OPENED: CREANCES,
  RECEIVABLE_GAP: CREANCES,
  CREDIT_GAP: CREANCES,
  NOTE_NOT_IN_LEDGER: VACATAIRES,
  NOTE_NOT_PAID: VACATAIRES,
};
/** La page de la banque, sur le compte de cette pièce : avec deux comptes, l'autre ne la montrerait pas. */
const laBanque = (piece?: PieceDuMois, vue = ''): string => {
  const suite = new URLSearchParams({
    ...(vue && { vue }),
    ...(piece?.bank_account && { compte: piece.bank_account }),
  });
  return `/comptabilite/banque${suite.size ? `?${suite}` : ''}`;
};
/** Ce qui règle ce point. Un point que l'on ne connaît pas vient du contrôle de la paie : les autres ont leur ligne ci-dessus. */
export const reglageDe = (
  point: Pick<PointDuMois, 'code' | 'count' | 'details'>,
  mois: { month: string; first_open: { month: string; label: string } | null },
): Reglage => {
  if (point.code === 'PREVIOUS_MONTH_OPEN' && mois.first_open)
    return {
      vers: `/comptabilite/mois?mois=${mois.first_open.month}`,
      texte: `Fermer d’abord ${mois.first_open.label.toLowerCase()}`,
    };
  // Une explication de banque attend l'autre personne : elle se valide sur la page de la banque, et ne se finit pas au bureau.
  const enBanque = point.code === 'DRAFT' ? point.details.filter((d) => d.line) : [];
  if (enBanque.length)
    return {
      vers: laBanque(enBanque[0], enBanque.every((d) => d.undoes) ? 'expliquees' : ''),
      texte:
        enBanque.length === point.count
          ? 'Des explications de banque attendent une autre personne : les valider'
          : 'Valider les explications de banque. Les autres pièces ont été commencées au bureau : qui les a commencées les finit ou les supprime',
    };
  if (point.code === 'STATEMENT_LINE_UNEXPLAINED') return { ...BANQUE, vers: laBanque(point.details[0]) };
  const [annee, numero] = mois.month.split('-');
  const reglage = REGLAGES[point.code] ?? PAIE;
  if (reglage === PAIE) return { ...PAIE, vers: `${PAIE.vers}?annee=${annee}&mois=${numero}` };
  // Le mois que l'on ferme est souvent d'un autre exercice que celui d'aujourd'hui.
  if (point.code === 'STATEMENTS_WRONG') {
    const fin = new Date(Date.UTC(Number(annee), Number(numero), 0)).toISOString().slice(0, 10);
    return { ...reglage, vers: `${reglage.vers}&du=${mois.month}-01&au=${fin}` };
  }
  return reglage;
};

// ------------------------------------------------------------------ ce que le serveur a fait, ce qu'il a refusé

/** Le serveur nomme qui peut payer ; ici, ces personnes valident. */
export const quiValide = (phrase: string): string => phrase.replace(/^Peuvent payer/, 'Peuvent la valider');
/** Pourquoi la page propose cette écriture pour cette ligne. */
export const POURQUOI = {
  sure: { label: 'Même numéro', variant: 'success' },
  likely: { label: 'Même montant, dates proches', variant: 'info' },
  amount: { label: 'Même numéro, autre montant', variant: 'warning' },
} as const;

export type FaitDit = { dit: string; suite?: string };
const jourDit = (c: CorpsCompta) => dateFr(c.jour);
/** Un geste réussi, dit avec ce que le serveur rend. */
export function direFaitCompta(geste: string, rep: ReponseCompta, c: CorpsCompta): FaitDit {
  switch (geste) {
    case 'saisir_depense':
      return {
        dit: `Dépense enregistrée : ${francs(rep.amount)}.`,
        suite: `Dépense enregistrée : ${francs(rep.amount)}. Une autre personne vérifie la pièce, puis paie. ${rep.who_can_pay}`,
      };
    case 'payer_depense':
      return {
        dit:
          rep.left > 0
            ? `${francs(rep.amount)} payés. Il reste ${francs(rep.left)}.`
            : `Dépense payée : ${francs(rep.amount)}.`,
      };
    case 'reprendre_depense':
      return { dit: `Dépense annulée : ${francs(rep.amount)}. Elle reste au dossier, avec le motif.` };
    case 'defaire_paiement':
      return {
        dit:
          c.devenu === 'revenu'
            ? `Retour écrit au ${jourDit(c)} : ${francs(rep.amount)}. La dépense est de nouveau à payer.`
            : `Paiement annulé : ${francs(rep.amount)}. La dépense est de nouveau à payer.`,
      };
    case 'ajouter_fournisseur':
      return { dit: `${rep.label} est dans la liste des fournisseurs.` };
    case 'payer_note':
      return { dit: `Note de frais payée : ${francs(Number(c.montant))}.` };
    case 'fermer_mois':
      return { dit: `${rep.label} est fermé.` };
    case 'rouvrir_mois':
      return { dit: `${rep.label} est rouvert.` };
    case 'fermer_exercice':
      return {
        dit: `L’exercice ${rep.fiscal_year} est fermé.`,
        suite: `L’exercice ${rep.fiscal_year} est fermé. ${direResultat(rep.result)}.`,
      };
    case 'rouvrir_exercice':
      return { dit: `L’exercice ${rep.fiscal_year} est rouvert. Ses mois restent fermés.` };
    case 'demander_compte':
    case 'demander_ecritures':
      return { dit: 'Demande enregistrée. Une autre personne l’accorde.' };
    case 'accorder_ecritures':
      return { dit: rep.enabled ? 'C’est allumé : chaque versement entre en comptabilité.' : 'C’est éteint.' };
    case 'accorder_compte':
      return { dit: 'Le compte est changé. Ce qui est déjà écrit ne bouge pas.' };
    case 'refuser_ecritures':
      return { dit: 'Demande refusée : rien ne change.' };
    case 'retirer_ecritures':
      return { dit: 'Demande retirée.' };
    case 'rattraper':
      return {
        dit: `${ligne(rep.count, 'pièce écrite', 'pièces écrites')} : ${francs(rep.amount)}.`,
        suite: rep.left.count
          ? `${ligne(rep.count, 'pièce écrite', 'pièces écrites')}, ${francs(rep.amount)}. Il en reste ${rep.left.count} : voici le lot suivant.`
          : `${ligne(rep.count, 'pièce écrite', 'pièces écrites')}, ${francs(rep.amount)}. Plus rien n’attend entre ces deux dates.`,
      };
    case 'ecrire_releve':
      return {
        dit: `${ligne(rep.written, 'ligne lue', 'lignes lues')}.`,
        suite: rep.written ? 'Le relevé est lu. Donnez maintenant une explication à chaque ligne.' : undefined,
      };
    case 'rapprocher_ligne':
      return {
        dit:
          rep.left > 0
            ? `${francs(rep.matched)} rapprochés. Il reste ${francs(rep.left)} à expliquer sur cette ligne.`
            : `Ligne rapprochée : ${francs(rep.matched)}.`,
      };
    case 'reprendre_explication':
      if (rep.pending)
        return {
          dit: 'Écriture inverse préparée.',
          suite: `Le mois de cette explication est fermé : une écriture inverse est prête, au ${dateFr(rep.day)}. De l’argent ressort de nos comptes : une autre personne la valide. ${quiValide(rep.who_can)}`,
        };
      return rep.left > 0
        ? { dit: `La ligne est de nouveau à expliquer : ${francs(rep.left)}.` }
        : { dit: 'L’explication reste comme elle était.' };
    case 'separer_ligne':
      return { dit: `La ligne est de nouveau à expliquer : ${francs(rep.left)}.` };
    case 'expliquer_ligne':
      return rep.pending
        ? {
            dit: `Explication écrite : ${francs(rep.amount)}.`,
            suite: `Explication écrite : ${francs(rep.amount)}, au ${dateFr(rep.day)}. De l’argent est sorti : une autre personne la valide. ${quiValide(rep.who_can)}`,
          }
        : { dit: `Ligne expliquée : ${francs(rep.amount)}, au ${dateFr(rep.day)}.` };
    case 'valider_explication':
      return {
        dit:
          rep.left > 0
            ? `C’est validé. La ligne est de nouveau à expliquer : ${francs(rep.left)}.`
            : `Explication validée : ${francs(rep.amount)}.`,
      };
    default:
      return { dit: 'C’est fait.' };
  }
}

const REVIENT: Record<string, string> = {
  ajouter_fournisseur: 'au chef comptable',
  fermer_mois: 'au chef comptable',
  rouvrir_mois: 'au chef comptable ou à la direction',
  fermer_exercice: 'au chef comptable',
  rouvrir_exercice: 'au chef comptable ou à la direction',
  demander_ecritures: 'au chef comptable',
  demander_compte: 'au chef comptable',
  accorder_ecritures: 'au chef comptable ou à la direction',
  accorder_compte: 'au chef comptable ou à la direction',
  refuser_ecritures: 'au chef comptable ou à la direction',
  rattraper: 'au chef comptable',
};
/** Ce qu'il faut relire avant de recommencer : la page montrait autre chose. */
const PERIME =
  /relisez|arrête le lot|est déjà clos|n'est pas clos|attend déjà|(attend|attendait) (une autre personne|plus personne)|déjà (annulée?|écrit|fermé|validé|une explication|son écriture)|d.explication à reprendre|n’est plus à payer|n'est plus à payer|n’est pas fermé|n'est pas fermé/i;
/** Un refus : la raison du serveur, et ce qu'elle appelle. */
export function direRefusCompta(e: RefusServeur, geste: string): { error: string; type: string; recharger?: boolean } {
  const { type, raison, status } = e;
  if (status === 403)
    return {
      type,
      error:
        raison && !/^Votre (rôle|compte)/.test(raison)
          ? raison
          : `Ce geste revient ${REVIENT[geste] ?? 'à la comptabilité'}. Rien n’est parti.`,
    };
  return {
    type,
    error: raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a été fait.',
    recharger: PERIME.test(raison) || undefined,
  };
}
