/* ============================================================
   @emela/shared — Ce que disent les réglages de la paie et de la fin d'exercice.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import { nomDuReglage } from './client/reglages';
import type { Reglage, ValeurReglee } from './client/reglages';
import type { RefusDit } from './paie-textes';

const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');
const mois = (m: string): string =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export const REGLAGES_DITS = {
  diviseur: {
    titre: 'Le prix d’un jour de congé',
    aide: 'Le salaire du mois, divisé par un nombre de jours. Il sert à compter les congés dus en fin d’exercice.',
  },
  treizieme: {
    titre: 'Le treizième mois',
    aide: 'Compté, il ajoute à la fin de l’exercice ce qui en est couru depuis janvier.',
  },
} as const;

export const direValeurReglage = (cle: string, valeur: string): string =>
  nomDuReglage(cle) === 'treizieme'
    ? valeur === '1'
      ? 'Compté'
      : 'Pas compté'
    : `Le mois divisé par ${valeur.replace('.', ',')}`;

/** Qui, quand, et depuis quand : sous chaque réglage. */
export function direQuiEtQuand(v: ValeurReglee): string {
  const depuis = `Vaut depuis le ${jour(v.since)}`;
  if (!v.by) return `${depuis}. Valeur livrée avec le logiciel : personne ne l’a changée.`;
  const qui = v.asked_by
    ? `Demandé par ${v.asked_by} le ${jour(v.on)}, accordé par ${v.by}`
    : `Changé par ${v.by}, le ${jour(v.on)}`;
  return `${qui}. ${depuis}${v.first_month ? ` ; premier mois payé avec : ${mois(v.first_month)}` : ''}.`;
}

/** Une valeur déjà enregistrée, qui ne vaut pas encore. */
export const direAVenir = (r: Reglage, dire: (valeur: string) => string): string | null =>
  r.coming && `À partir du ${jour(r.coming.since)} : ${dire(r.coming.value)}.`;

export const direDemande = (r: Reglage): string =>
  r.pending
    ? `${direValeurReglage(r.key, r.pending.value)}, à partir du ${jour(r.pending.since)}. Demandé par ${r.pending.by}, le ${jour(r.pending.on)}. D’après : ${r.pending.source}`
    : '';

const FAITS: Record<string, { dit: string; suite?: string }> = {
  demander_reglage: {
    dit: 'Demande enregistrée',
    suite: 'Demande enregistrée. Rien ne change encore : une autre personne l’accorde ou la refuse.',
  },
  accorder_reglage: { dit: 'Réglage accordé : il vaut à partir du jour demandé' },
  refuser_reglage: { dit: 'Demande refusée : rien n’a changé' },
  retirer_reglage: { dit: 'Demande retirée : rien n’a changé' },
};
export const direFaitReglage = (geste: string): { dit: string; suite?: string } => FAITS[geste];

export const direRefusReglage = (e: RefusServeur): RefusDit => ({
  type: e.type,
  error:
    e.status === 403 && !e.raison
      ? 'Ce geste revient à l’administration ou à la direction.'
      : e.raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a changé.',
});
