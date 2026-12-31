/* ============================================================
   @emela/shared — Ce que l'écran du paiement dit aux personnes.
   ============================================================ */
import { RefusServeur } from '../erreurs';
import type {
  CorpsPaiement,
  ModePaiement,
  NumeroCheque,
  Ordre,
  ReponsePaiement,
  StatutCheque,
} from './client/paiement';
import type { RefusDit } from './paie-textes';

const entier = new Intl.NumberFormat('fr-FR');
const exact = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Un montant à payer se lit exact : ses centimes, s'il en a, sont ce qu'il faut voir. */
export const francs = (n: number): string =>
  `${(Number.isInteger(n) ? entier : exact).format(n)} F`.replace(/\s/g, '\u00a0'); // jamais coupé en fin de ligne
export const personnes = (n: number): string => `${n} personne${n > 1 ? 's' : ''}`;

export const MODES: Record<ModePaiement, string> = {
  Cheque: 'Chèques',
  Bank: 'Virements',
  'Mobile Money': 'Mobile money',
  Cash: 'Espèces',
};
/** Ce qui manque à une fiche pour être payée. */
const MANQUES: Record<string, string> = {
  payment_mode: 'le mode de paiement',
  bank_name: 'la banque',
  account: 'le numéro de compte',
  operator: 'l’opérateur de mobile money',
  mobile_number: 'le numéro de mobile money',
  payee: 'la personne à qui verser, après le décès',
};
export const direManques = (codes: string[]): string =>
  codes.includes('departure')
    ? 'Son départ est accordé : cet acompte ne se verse plus, aucune paie ne le reprendrait. Faites-le rejeter par la RH.'
    : `Il manque ${codes.map((c) => MANQUES[c] ?? c).join(' et ')}.`;

export const ETAT_ORDRE: Record<Ordre['status'], { variant: string; label: string }> = {
  Prepare: { variant: 'warning', label: 'En attente de la banque' },
  Execute: { variant: 'success', label: 'Payé' },
  Annule: { variant: 'neutral', label: 'Annulé' },
};
export const ETAT_CHEQUE: Record<StatutCheque, { variant: string; label: string }> = {
  Servi: { variant: 'success', label: 'Utilisé' },
  Gache: { variant: 'neutral', label: 'Gâché' },
  Annule: { variant: 'error', label: 'Annulé' },
  Rendu: { variant: 'warning', label: 'À expliquer' },
  'Hors paie': { variant: 'info', label: 'Hors paie' },
};
/** Un numéro noté gâché ou annulé peut l'avoir été par erreur ; un chèque utilisé peut s'annuler. */
export const chequeModifiable = (n: NumeroCheque): boolean =>
  Boolean(n.cheque) && ['Servi', 'Gache', 'Annule'].includes(n.status);

// --------------------------------------------------------------------- réponses

// Un message d'argent se relit avec cette question : si la banque a déjà payé, que se passe-t-il quand on obéit ?
const FAIT: Record<string, (r: ReponsePaiement, c: CorpsPaiement) => string> = {
  payer: (r) => `Paiement noté : écriture ${r.journal_entry}`,
  verser: (r) => `Versement noté : écriture ${r.journal_entry}`,
  enregistrer_cheques: (r) => (r.count === 1 ? 'Chèque enregistré' : `${r.count} chèques enregistrés`),
  gacher: (r) => `Chèque ${r.number} noté gâché`,
  annuler_cheque: (r, c) =>
    r.status !== 'given_back'
      ? `Chèque ${r.number} annulé`
      : c.ecriture
        ? `Numéro ${r.number} rendu : notez le même chèque avec son bon numéro, sans en refaire un`
        : `Numéro ${r.number} rendu : il peut servir`,
  preparer_ordre: (r) => `Ordre ${r.transfer_order} préparé`,
  payer_ordre: (r) => `Ordre ${r.transfer_order} noté payé`,
  annuler_ordre: (r) => `Ordre ${r.transfer_order} annulé`,
  annuler_paiement: (r, c) =>
    c.ordre
      ? `Écriture annulée. L’ordre ${c.ordre} attend de nouveau la banque : ne payez pas ces personnes autrement`
      : r.acomptes && !r.payroll_slips
        ? 'Versement annulé : à verser de nouveau. Si l’argent est parti, notez-le sans le renvoyer'
        : c.campagne
          ? 'Paiement annulé : à payer de nouveau. Si l’argent est parti, notez-le sans le renvoyer'
          : 'Paiement annulé. Ouvrez le mois de ces personnes avant de payer : un ordre attend peut-être encore la banque',
  noter_rejet: () => 'Rejet noté : cette personne est de nouveau à payer',
};
/** Les mêmes gestes, pour des vacataires : la confirmation le dit toujours. */
const FAIT_VACATAIRES: Record<string, (r: ReponsePaiement, c: CorpsPaiement) => string> = {
  enregistrer_cheques: (r) =>
    r.count === 1 ? 'Chèque de vacataire enregistré' : `${r.count} chèques de vacataires enregistrés`,
  preparer_notes: (r) => `Ordre de vacataires ${r.transfer_order} préparé`,
  payer_ordre: (r) => `Ordre de vacataires ${r.transfer_order} noté payé`,
  annuler_ordre: (r) => `Ordre de vacataires ${r.transfer_order} annulé`,
  annuler_cheque: (r) =>
    `Chèque de vacataire ${r.number} ${r.status === 'given_back' ? 'rendu : notez le même chèque avec son bon numéro, sans en refaire un' : 'annulé'}${r.piece ? `, note ${r.piece}` : ''}`,
  remettre_note: (r) => `Espèces du vacataire notées : écriture ${r.journal_entry}`,
  annuler_note: (_, c) =>
    c.ordre
      ? `Paiement de vacataires annulé. L’ordre ${c.ordre} attend de nouveau la banque : ne payez pas ces personnes autrement`
      : 'Paiement de vacataires annulé : à payer de nouveau. Si l’argent est parti, notez-le sans le renvoyer',
  rejeter_note: () => 'Rejet noté : ce vacataire est de nouveau à payer',
};
const DEJA_VACATAIRES: Record<string, string> = {
  already_paid: 'Ces vacataires étaient déjà payés : rien de plus n’a été écrit',
};
/** Des espèces déjà notées : ce clic n'a rien écrit, et lui seul ne dit pas si l'argent est sorti. L'avis reste à l'écran. */
export const direDejaRemis = (r: ReponsePaiement, c: CorpsPaiement): string | undefined => {
  if (r.status !== 'already_paid' || (c.geste !== 'remettre_note' && c.mode !== 'Cash')) return;
  const ecriture = r.journal_entry ?? r.journal_entries?.join(', ');
  return [
    `Ces espèces étaient déjà notées${ecriture ? `, écriture ${ecriture}` : ''} : ce clic n’a rien écrit.`,
    'Une autre personne les a notées, ou vous ne savez pas ? Ne remettez pas d’argent : il a déjà été remis.',
    'Vous venez de les noter vous-même, et la réponse s’était perdue ? Remettez-les une seule fois, si ce n’est pas fait.',
  ].join(' ');
};
/** Ce que le serveur a fait, y compris quand il n'a rien eu à faire. */
export const direFaitPaiement = (geste: string, r: ReponsePaiement, c: CorpsPaiement): string =>
  c.pour === 'vacataires' && r.status === 'already_paid'
    ? (DEJA_VACATAIRES[geste] ?? DEJA_VACATAIRES.already_paid)
    : c.pour === 'vacataires' && r.status !== 'already_prepared' && FAIT_VACATAIRES[geste]
      ? FAIT_VACATAIRES[geste](r, c)
      : direFaitPaie(geste, r, c);
const direFaitPaie = (geste: string, r: ReponsePaiement, c: CorpsPaiement): string =>
  r.status === 'already_paid'
    ? 'C’était déjà payé : rien de plus n’a été écrit'
    : r.status === 'already_prepared'
      ? `L’ordre ${r.transfer_order} couvre déjà ces personnes`
      : FAIT[geste](r, c);

/** L'annonce s'efface en trois secondes. Quand une autre personne paiera, ce qui suit doit rester à l'écran. */
export const direSuite = (geste: string, r: ReponsePaiement, c: CorpsPaiement): string | undefined =>
  direDejaRemis(r, { ...c, geste }) ??
  (r.status !== 'already_paid' &&
  (['annuler_note', 'annuler_paiement'].includes(geste) || (geste === 'annuler_cheque' && c.ecriture))
    ? `${direFaitPaiement(geste, r, c)}. Une autre personne paiera peut-être : dites-lui si l’argent est parti.`
    : undefined);

/** « Une autre personne la paie » : dit à qui a déjà donné l'argent, ce refus ferait payer deux fois. */
const DEJA_DONNE: Record<string, string> = {
  remettre_note: 'Déjà remis ? Dites-le à la personne qui paiera, et d’où venait l’argent : elle note, sans remettre.',
  payer_ordre:
    'La banque l’a déjà exécuté ? Donnez-lui la date du relevé : elle le note payé. D’ici là, n’annulez pas l’ordre et ne payez personne autrement.',
  enregistrer_cheques:
    'Chèque déjà remis ? Dites son numéro à la personne qui paiera : elle le note, sans en refaire un.',
};
export const refusPayeur = (geste: string, error: string, siDonne = DEJA_DONNE[geste] ?? ''): string =>
  [geste === 'remettre_note' ? 'Ne remettez pas d’argent.' : '', error, siDonne].filter(Boolean).join(' ');

/** Un refus du paiement → la phrase de l'écran. La raison du serveur nomme ce qui bloque : elle passe entière. */
export function direRefusPaiement(e: RefusServeur, geste = ''): RefusDit {
  const dit = refusPaiement(e);
  // La personne a peut-être déjà les billets en main : c'est la première chose à lire.
  if (e.type === 'PermissionError') return { ...dit, error: refusPayeur(geste, dit.error) };
  if (geste !== 'remettre_note') return dit;
  // « Elle note, sans remettre » ne vaut que pour un droit qui manque. Déjà payée, ces billets sont de trop.
  const deja = /déjà payée/.test(e.raison) ? 'Déjà remis ? C’est un second paiement : faites-le rendre.' : '';
  return { ...dit, error: refusPayeur(geste, dit.error, deja) };
}
function refusPaiement(e: RefusServeur): RefusDit {
  const { type, raison } = e;
  // Pas de tiroir, pas assez dedans, ou clos : le choix du tiroir paraît, ou reste.
  if (/^Drawer(Missing|Short)Error$/.test(type)) return { type: 'DrawerMissingError', error: raison };
  if (type === 'PermissionError')
    return {
      type,
      error: !raison || /^Votre (rôle|compte)/.test(raison) ? 'Ce geste revient à la personne qui paie.' : raison,
    };
  if (type === 'PaymentChangedError')
    return {
      type,
      recharger: true,
      error: `Rien n’a été écrit : la liste a changé depuis que vous l’avez lue. ${raison}`,
    };
  return { type, error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.` };
}
