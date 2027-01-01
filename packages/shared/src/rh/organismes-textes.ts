/* ============================================================
   @emela/shared — Ce que disent « À payer aux organismes » et les archives.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { RefusDit } from './paie-textes';
import type { CorpsOrganisme, EtatObligation, Obligation, Verification } from './client/organismes';
import { francs } from './paiement-textes';

const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');
const combien = (n: number): string => `${n} fichier${n > 1 ? 's' : ''}`;
const jours = (n: number): string => `${n} jour${n > 1 ? 's' : ''}`;

export const ETAT_OBLIGATION: Record<EtatObligation, { variant: string; label: string }> = {
  LATE: { variant: 'error', label: 'En retard' },
  TO_COMPLETE: { variant: 'warning', label: 'À compléter' },
  PREPARED: { variant: 'info', label: 'À valider' },
  TO_PAY: { variant: 'info', label: 'À payer' },
  BLOCKED: { variant: 'warning', label: 'Bloqué' },
  TO_CLAIM: { variant: 'warning', label: 'À réclamer' },
  RECEIPT_MISSING: { variant: 'warning', label: 'Quittance à joindre' },
  SETTLED: { variant: 'success', label: 'Payé' },
};
/** Où l'on en est, en une phrase. */
export function direObligation(o: Obligation): string {
  const limite = `À payer au plus tard le ${jour(o.due_date)}`;
  const reste = o.days_late
    ? `${limite} : ${jours(o.days_late)} de retard.`
    : o.days_left
      ? `${limite} : dans ${jours(o.days_left)}.`
      : `${limite} : c’est aujourd’hui.`;
  // Bloqué, rien n'est encore dû : le serveur ne compte pas de retard. La date, elle, passe quand même.
  // Une raison du serveur peut finir par son propre point : il n'en faut jamais deux.
  if (o.state === 'BLOCKED') return [...o.blocked, limite].map((r) => `${r.replace(/\.$/, '')}.`).join(' ');
  if (o.state === 'TO_CLAIM')
    return `Payé ${francs(o.paid)}, déclaré ${francs(o.declared)} : l’organisme doit ${francs(-o.due)}.`;
  if (o.state === 'TO_COMPLETE')
    return `La paie a changé : payé ${francs(o.paid)}, déclaré ${francs(o.declared)}. ${reste}`;
  if (o.state === 'RECEIPT_MISSING') return 'Payé. Joignez la quittance : sans elle, rien ne prouve ce paiement.';
  if (o.state === 'SETTLED') return 'Payé, quittance jointe.';
  return reste;
}

export function direFaitOrganisme(
  geste: string,
  r: Record<string, any>,
  c: CorpsOrganisme,
): { dit?: string; suite?: string } {
  switch (geste) {
    case 'preparer_organisme':
      return {
        dit: 'Virement préparé',
        suite:
          'Virement préparé, pas encore écrit. Une autre personne le vérifie, puis le valide. Cette page n’envoie rien à la banque : le virement, lui, se fait chez elle.',
      };
    case 'valider_organisme':
      return {
        dit: 'Paiement validé',
        suite: 'Paiement validé et écrit. À la réception de la quittance, joignez-la ici.',
      };
    case 'retirer_organisme':
      return { dit: 'Virement retiré : la somme est de nouveau à payer' };
    case 'annuler_organisme':
      return { dit: 'Paiement annulé', suite: 'Paiement annulé : la somme est de nouveau à payer.' };
    case 'demander_annulation':
      return {
        dit: 'Demande notée',
        suite: 'Demande notée. Un responsable, qui n’est pas vous, annule ce paiement ici.',
      };
    case 'rattacher_ecriture':
      return { dit: 'Écriture rattachée', suite: 'Écriture rattachée : ce qu’elle a payé n’est plus à payer.' };
    case 'detacher_ecriture':
      return { dit: 'Écriture détachée : la somme est de nouveau à payer' };
    case 'remplacer_quittance':
      return { dit: 'Bonne quittance ajoutée : la première reste gardée' };
    case 'joindre_quittance':
      return { dit: 'Quittance jointe : elle se garde dix ans' };
    default:
      return {
        dit: 'Archive demandée',
        suite: `L’archive ${c.mois} (${c.sorte === 'paie' ? 'paie' : 'comptabilité'}) se prépare. Elle prend quelques minutes : revenez, et rechargez la page.`,
      };
  }
}

export const direRefusOrganisme = (e: RefusServeur): RefusDit => ({
  type: e.type,
  error:
    e.status === 403 && (!e.raison || /^Votre (rôle|compte)/.test(e.raison))
      ? 'Ce geste ne fait pas partie de votre rôle.'
      : e.raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a été écrit.',
});

/** Ce que la vérification a trouvé, du plus grave au plus ordinaire. Un chemin de fichier porte un numéro, jamais un nom. */
export function direVerification(v: Verification): string {
  const liste = (fichiers: string[]) => fichiers.slice(0, 5).join(', ') + (fichiers.length > 5 ? '…' : '');
  const graves = [
    v.damaged.length && `Dans l’archive, ${combien(v.damaged.length)} à relire : ${liste(v.damaged)}`,
    v.lost.length && `Dans le logiciel, il manque ${combien(v.lost.length)} : ${liste(v.lost)}`,
    v.altered.length && `Une pièce gardée n’est plus la même, pour ${combien(v.altered.length)} : ${liste(v.altered)}`,
  ].filter(Boolean);
  const vie = [
    v.changed.length && `une fiche a vécu depuis, un paiement annulé par exemple (${v.changed.length})`,
    v.added.length && `d’autres fichiers sont arrivés (${v.added.length})`,
  ].filter(Boolean);
  const suite = vie.length ? ` Depuis, ${vie.join(', et ')} : préparez une nouvelle archive, l’ancienne se garde.` : '';
  return graves.length
    ? `À signaler au responsable, tout de suite. ${graves.join('. ')}.${suite}`
    : `L’archive est entière : ${combien(v.files)} relu${v.files > 1 ? 's' : ''}, aucun abîmé, aucun perdu.${suite}`;
}
