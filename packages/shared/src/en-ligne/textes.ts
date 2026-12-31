/* Le paiement en ligne : ce que disent les gestes de la finance, une fois faits. */
import { francs } from '../rh/paiement-textes';
import type { Paiement, VirementPrestataire } from './client';

export const direSens = (gap: number): string =>
  gap < 0 ? `${francs(-gap)} de moins que prévu` : `${francs(gap)} de plus que prévu`;
/** Ce que le prestataire nous versera pour ce paiement, s'il a dit sa commission. */
export const direCommission = (p: Paiement): string =>
  p.commission_known ? `commission ${francs(p.commission)}` : 'commission pas encore connue';
export const etatPaiement = (p: Paiement): { variant: string; label: string } =>
  p.status === 'Payé'
    ? { variant: 'success', label: 'Compté' }
    : p.status === 'À part'
      ? { variant: 'warning', label: 'À part' }
      : { variant: 'neutral', label: p.status };

/** La phrase du succès, et ce qui reste à faire. */
export function direFaitEnLigne(geste: string, rep: any): { dit: string; suite?: string } {
  if (geste === 'rattacher')
    return rep.status === 'Payé'
      ? { dit: `Compté. Reçu ${rep.receipt_number}.` }
      : {
          dit: 'Proposé.',
          suite: 'Une autre personne de la finance l’accorde, sur cette page. Rien n’est compté avant.',
        };
  if (geste === 'redemander')
    return rep.check_note
      ? { dit: '', suite: rep.check_note }
      : { dit: `Le prestataire a répondu : ${String(rep.status).toLowerCase()}.` };
  if (geste === 'pointer') {
    const v = rep as VirementPrestataire;
    return v.gap
      ? {
          dit: 'Virement pointé.',
          suite: `La banque a reçu ${direSens(v.gap)}. Une autre personne, responsable de la finance, dit ce qu’est cet écart.`,
        }
      : { dit: 'Virement pointé : le compte est juste.' };
  }
  if (geste === 'expliquer') return { dit: 'Écart expliqué.' };
  if (geste === 'annuler_virement') return { dit: 'Virement annulé.', suite: 'Ses paiements attendent de nouveau.' };
  if (geste === 'couper')
    return {
      dit: rep.cut
        ? `${rep.cut} lien${rep.cut > 1 ? 's' : ''} coupé${rep.cut > 1 ? 's' : ''}.`
        : 'Aucun lien ne servait.',
    };
  return { dit: 'Fermé.', suite: 'Plus aucun nouveau paiement. Ceux qui sont partis se compteront encore.' };
}
