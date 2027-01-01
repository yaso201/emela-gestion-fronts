/* ============================================================
   @emela/shared — Ce que l'écran des départs dit aux personnes.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { AvantDepart, Attentes, Depart, DepartLu, SorteDepart, SorteSolde } from './client/departs';
import type { RefusDit } from './paie-textes';
import { francs } from './paiement-textes';
import { direDeMois, direMois } from './retenues-textes';
import { jourFr } from './vacataires-textes';

export const SORTES_DEPART: Record<SorteDepart, string> = {
  Demission: 'Démission',
  'Fin de contrat': 'Fin de contrat, au jour prévu',
  'Rupture amiable': 'Rupture amiable',
  Licenciement: 'Licenciement',
  Retraite: 'Retraite',
  Deces: 'Décès',
};
export const SORTES_SOLDE: Record<SorteSolde, string> = {
  Conges: 'Congés non pris',
  Preavis: 'Préavis payé',
  Indemnite: 'Indemnité de départ',
  Autre: 'Autre somme',
};
type Etat = { variant: string; label: string };
export function etatDepart(d: Depart): Etat {
  if (d.status === 'Demande') return { variant: 'warning', label: 'À décider' };
  if (d.status === 'Rejete') return { variant: 'neutral', label: 'Refusé' };
  if (d.status === 'Annule') return { variant: 'neutral', label: 'Annulé' };
  if (d.cancel_requested_by) return { variant: 'warning', label: 'Annulation à décider' };
  return d.closed_on ? { variant: 'neutral', label: 'Parti' } : { variant: 'info', label: 'Accordé' };
}
export const ETAT_SOLDE: Record<Depart['settlement_status'], Etat> = {
  'A saisir': { variant: 'warning', label: 'Solde à saisir' },
  Demande: { variant: 'warning', label: 'Solde à approuver' },
  Approuve: { variant: 'success', label: 'Solde approuvé' },
};
/** Ce départ est réglé : parti, soldé, reçu remis. */
export const estRegle = (d: Depart): boolean =>
  ['Rejete', 'Annule'].includes(d.status) || Boolean(d.closed_on && d.receipt_on && d.certificate_on);

/** Qui doit agir, et sur quoi. */
export function direSuiteDepart(d: DepartLu): string {
  if (d.status === 'Demande')
    return `Rien ne change avant l’accord de la direction : ${d.deciders.join(', ')}. La paie compte encore cette personne.`;
  if (d.status === 'Rejete') return 'La direction a refusé : la personne reste.';
  if (d.status === 'Annule')
    return d.account_stays_closed
      ? 'Ce départ est annulé : la personne reste. Son compte, lui, reste fermé : un administrateur l’avait fermé, un autre le rouvre.'
      : 'Ce départ est annulé : la personne reste.';
  if (d.cancel_requested_by)
    return `Son annulation est demandée : ${d.deciders.join(', ')} décide. D’ici là, le départ tient.`;
  const quand = d.closed_on
    ? 'La fiche est close, et le compte est fermé.'
    : d.close_access_now
      ? 'Le compte est déjà fermé. La fiche se clôt la nuit d’après le dernier jour.'
      : 'La fiche se clôt, et le compte se ferme, la nuit d’après le dernier jour.';
  const solde = {
    'A saisir': 'La paie saisit maintenant le solde de tout compte.',
    Demande: 'Le solde attend l’accord d’une autre personne.',
    Approuve: d.lines.length
      ? 'Le solde part sur la dernière paie, ou sur la première encore ouverte.'
      : 'Rien ne s’ajoute au dernier salaire.',
  }[d.settlement_status];
  return `${quand} ${d.lines.length && d.lines.every((l) => l.passed_in) ? 'Le solde est sur un bulletin.' : solde}`;
}

export const direProtection = (p: string | null): string =>
  p === 'Maternite'
    ? 'Protégée par sa maternité ce jour-là : elle ne se licencie pas.'
    : p === 'Representant du personnel'
      ? 'Représente le personnel : un licenciement demande l’autorisation de l’inspection du travail.'
      : '';

const jours = (n: number): string => `${n.toLocaleString('fr-FR')} jour${n >= 2 ? 's' : ''}`;
const periode = (c: { from_date: string; to_date: string }) => `du ${jourFr(c.from_date)} au ${jourFr(c.to_date)}`;
/** Le serveur rend zéro, faute de savoir. */
const NON_CHIFFRE = ['NOT_CALCULABLE', 'UNDATED_CHANGE'];
/** Ce qui attend cette personne, une phrase par chose à régler. */
export function direAttentes(a: Attentes): string[] {
  const { after = [], across = [], asked = [] } = a.leaves ?? {};
  return [
    ...across.map(
      (c) => `Un congé dépasse le dernier jour, ${periode(c)} : raccourcissez-le, sinon le départ sera refusé.`,
    ),
    ...after.map((c) => `Un congé posé après le départ, ${periode(c)} : il s’annulera tout seul.`),
    ...asked.map((c) => `Un congé demandé, pas encore décidé, ${periode(c)}.`),
    a.team.length
      ? `${a.team.length > 1 ? `${a.team.length} personnes dépendent` : 'Une personne dépend'} d’elle (${a.team.map((t) => t.employee_name).join(', ')}) : son équipe passera à son propre responsable.`
      : '',
    ...a.waiting.map((w) => {
      const quoi = `${w.what[0].toUpperCase()}${w.what.slice(1)}`;
      return /^Ordre de virement/.test(quoi)
        ? `${quoi} : l’argent ne doit plus partir à ce compte ? Annulez-le avant que la banque ne le paie.`
        : `${quoi} : ${w.count}.`;
    }),
    ...a.paid_beyond.map(
      (p) =>
        `La paie ${direDeMois(p.month)} est déjà validée, et paie des jours d’après son départ${p.amount ? ` : ${francs(-p.amount)} de trop` : ''}. ${
          p.amount === 0 && !NON_CHIFFRE.includes(p.code ?? '')
            ? 'Sa reprise est déjà demandée.'
            : 'Demandez-en la reprise à la page « Rappels ».'
        }`,
    ),
  ].filter(Boolean);
}
export const direConges = (a: Attentes): string =>
  `${jours(a.leave_days.left)} de congés non pris (${jours(a.leave_days.acquired)} acquis, ${jours(a.leave_days.taken)} pris)`;

/** Avant de demander, dans le tiroir : le contrat, la protection, les congés, puis ce qui attend. */
export function direAvant(a: AvantDepart): string[] {
  const actuel = a.contracts.find((c) => ['Actif', 'Suspendu'].includes(c.status));
  return [
    !actuel
      ? 'Aucun contrat actif : le départ serait refusé.'
      : actuel.end_date
        ? `Son contrat finit le ${jourFr(actuel.end_date)}. Ce jour-là, c’est une fin de contrat ; avant, une rupture.`
        : 'Son contrat n’a pas de date de fin.',
    direProtection(a.protection),
    `${direConges(a)}.`,
    ...direAttentes(a),
  ].filter(Boolean);
}

export const direJoursEnTrop = (d: DepartLu): string =>
  d.days_over
    ? `Ce solde paie ${jours(d.days_over.paid)} de congés, et il n’en reste que ${jours(d.days_over.left)} au compteur.`
    : '';

/** Des jours payés après le départ, et que personne ne reprend : l'accord du solde demande pourquoi. */
export const direTropVerse = (d: DepartLu): string =>
  (d.unclaimed ?? [])
    .map((p) => `${p.amount === null ? 'une somme à établir' : francs(p.amount)} en ${direMois(p.month)}`)
    .join(', ');

/** L'impôt du solde, avec le dernier mois ou à part : l'expert n'a pas encore tranché. */
export const direImpot = (t: NonNullable<DepartLu['tax']>): string =>
  !t.difference
    ? `Payé en ${direMois(t.pays_in)} ou avec ${direMois(t.last_month)}, l’impôt est le même : ${francs(t.tax_apart)} sur les deux mois.`
    : `Payé en ${direMois(t.pays_in)}, le solde s’impose sur ce mois-là : ${francs(t.tax_apart)} d’impôt sur les deux mois, au lieu de ${francs(t.tax_together)} s’il s’imposait avec ${direMois(t.last_month)}. La personne touche ${francs(Math.abs(t.difference))} de ${t.difference >= 0 ? 'plus' : 'moins'}. L’expert-comptable n’a pas encore dit laquelle est la règle.`;

export function direRefusDepart(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  if (type === 'PermissionError' && (!raison || /^Votre (rôle|compte)/.test(raison)))
    return {
      type,
      error: /solde|beneficiaire/.test(geste)
        ? 'Ce geste revient à la paie, puis à la personne qui paie ou à la direction.'
        : /^(accorder|refuser|annulation)/.test(geste)
          ? 'Ce geste revient à la direction.'
          : 'Ce geste revient aux ressources humaines.',
    };
  if (type === 'DepartureChangedError')
    return { type, recharger: true, error: 'Ce départ a changé depuis que vous l’avez lu. Rien n’est écrit.' };
  return { type, error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.` };
}
