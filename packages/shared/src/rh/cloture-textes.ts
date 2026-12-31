/* ============================================================
   @emela/shared — Ce que disent la fin d'exercice, l'AIB du mois et le relevé de l'année.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { RefusDit } from './paie-textes';
import type { EcritureAib, Exercice, LigneReleves } from './client/cloture';
import { francs } from './paiement-textes';

const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');

/** Où l'on en est de cet exercice, en une phrase. */
export function direExercice(e: Exercice): string {
  const p = e.piece;
  if (p?.status === 'Validée' && p.changed)
    return 'Validée, mais la paie ou une facture a changé depuis. Relisez ce qui suit ; s’il faut la refaire, un autre chef comptable l’annule d’abord.';
  if (p?.status === 'Validée')
    return `Validée par ${p.approved_by_me ? 'vous' : p.approved_by}. Le ${jour(e.opening_date)}, tout est repris : l’exercice suivant ne porte que le sien.${p.approved_by_me ? ' S’il faut l’annuler, un autre chef comptable le fait.' : ''}`;
  if (p?.changed)
    return 'La paie ou une facture a changé depuis la préparation : retirez-la, puis préparez-en une autre.';
  if (p)
    return p.mine
      ? 'Préparée par vous : une autre personne la valide.'
      : `Préparée par ${p.by}. À relire, puis à valider.`;
  if (e.closed) return 'Le dernier mois de cet exercice est fermé, sans régularisation. Rouvrez-le pour en écrire une.';
  if (!e.over)
    return `L’exercice finit le ${jour(e.closing_date)}. Ces montants sont ceux d’aujourd’hui : rien ne s’écrit encore.`;
  if (!e.can_prepare) return 'Rien n’est encore préparé : la finance relit ces lignes, puis prépare.';
  return 'Relisez chaque ligne. Un montant que vous changez dit pourquoi.';
}

export const direResultat = (e: Exercice): string =>
  e.result === 0
    ? 'Le résultat ne change pas'
    : `Le résultat ${e.result < 0 ? 'baisse' : 'monte'} de ${francs(Math.abs(e.result))}`;

const FAITS: Record<string, { dit: string; suite?: string }> = {
  preparer_exercice: {
    dit: 'Régularisation préparée',
    suite: 'Régularisation préparée. Rien n’est écrit : une autre personne la relit, puis la valide.',
  },
  valider_exercice: {
    dit: 'Régularisation validée',
    suite: 'Les deux écritures sont passées : celle du dernier jour, et son retour le lendemain.',
  },
  retirer_exercice: { dit: 'Régularisation retirée : rien n’avait été écrit' },
  annuler_exercice: { dit: 'Les deux écritures sont annulées' },
  expliquer_aib: { dit: 'Écriture expliquée : elle compte dans l’AIB du mois' },
};
export const direFaitCloture = (geste: string): { dit: string; suite?: string } => FAITS[geste];

export const direRefusCloture = (e: RefusServeur): RefusDit => ({
  type: e.type,
  error:
    e.status === 403 && (!e.raison || /^Votre (rôle|compte)/.test(e.raison))
      ? 'Ce geste revient à la finance.'
      : e.raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a été écrit.',
});

/** Ce qu'il faut savoir avant de remettre ce relevé. */
export function direReleve(l: LigneReleves): string {
  const mois = `${l.months} mois`;
  const avant = l.taken_over ? `, dont ${l.taken_over} payé${l.taken_over > 1 ? 's' : ''} avant le système` : '';
  if (l.missing.length) return `${mois}${avant}. Il manque : ${l.missing.join(', ').toLowerCase()}`;
  return `${mois}${avant}`;
}

/** L'impôt refait sur l'année. `gap` = retenu moins dû : positif, on a trop retenu. */
export const direEcartImpot = (gap: number): string =>
  `Impôt refait sur l’année : ${francs(Math.abs(gap))} ${gap > 0 ? 'retenus en trop' : 'de moins retenus que dû'}. Rien n’est retenu ni rendu : à confirmer par l’expert.`;

/** Une pièce au compte de l'AIB, sans facture : le seul geste qui sort ce mois de l'attente. */
export function direEcritureAib(o: EcritureAib): string {
  if (o.reason) return `Expliqué par une autre personne : ${o.reason}`;
  if (!o.attach) return 'Le paiement attend : une autre personne que son auteur dit pourquoi, ou la pièce s’annule.';
  return o.voucher_type === 'Payment Entry'
    ? 'Cet argent est déjà sorti, et ce paiement ne se rattache pas : annulez-le, puis payez l’AIB d’ici.'
    : 'L’AIB est déjà payé par cette écriture : une autre personne que son auteur la rattache à son mois, plus haut.';
}
