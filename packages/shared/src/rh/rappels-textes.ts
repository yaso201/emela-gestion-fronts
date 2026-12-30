/* ============================================================
   @emela/shared — Ce que l'écran des rappels dit aux personnes.
   ============================================================ */
import { RefusServeur } from '../erreurs';
import type { Proposition, Rappel, StatutRappel } from './client/rappels';
import { nomDuMois } from './mois';
import type { RefusDit, Texte } from './paie-textes';
import { francs } from './paiement-textes';

export const ETAT_RAPPEL: Record<StatutRappel, { variant: string; label: string }> = {
  Demande: { variant: 'warning', label: 'À approuver' },
  Approuve: { variant: 'info', label: 'Approuvé' },
  Solde: { variant: 'success', label: 'Soldé' },
  Rejete: { variant: 'neutral', label: 'Rejeté' },
};
/** « 44 000 F à verser », « 23 333 F à reprendre » : jamais un signe moins à interpréter. */
export const direMontantRappel = (montant: number): string =>
  montant < 0 ? `${francs(-montant)} à reprendre` : `${francs(montant)} à verser`;

export const PROPOSITIONS: Record<string, { texte?: string; formulaire: boolean }> = {
  PROPOSED: { formulaire: true },
  NOTHING_DUE: {
    texte: 'Ce mois a payé ce qu’il devait. Un rappel serait contraire au calcul : la personne qui approuve le verra.',
    formulaire: true,
  },
  UNDATED_CHANGE: {
    texte:
      'Un salaire ou une prime a changé sans date : le système ne sait pas depuis quand. Datez le changement, ou écrivez le montant.',
    formulaire: true,
  },
  NO_CAMPAIGN: { texte: 'Ce mois n’a pas été payé dans ce logiciel. Écrivez le montant.', formulaire: true },
  NOT_CALCULABLE: { texte: 'Ce mois ne se recalcule plus. Écrivez le montant.', formulaire: true },
  OPEN_CAMPAIGN: {
    texte:
      'Ce mois est encore en préparation : corrigez la fiche, puis générez de nouveau. Aucun rappel n’est à demander.',
    formulaire: false,
  },
};
/** Ce que le serveur sait du mois, en une phrase. Un code inconnu donne sa raison, jamais rien. */
export function direProposition(p: Proposition, annee: string, mois: string): string {
  const connu = Object.hasOwn(PROPOSITIONS, p.code) ? PROPOSITIONS[p.code] : undefined;
  if (p.code === 'PROPOSED' && p.amount !== null) {
    const m = nomDuMois({ annee, mois });
    const deja = p.already_requested ? `, et ${francs(Math.abs(p.already_requested))} sont déjà demandés` : '';
    return (
      `${m.charAt(0).toUpperCase()}${m.slice(1)} devait ${francs(p.due ?? 0)} de brut et en a payé ${francs(p.paid ?? 0)}${deja}. ` +
      (p.amount < 0 ? `La personne a reçu ${francs(-p.amount)} de trop.` : `Il manque ${francs(p.amount)}.`)
    );
  }
  return connu?.texte ?? `${p.reason} (${p.code}).`;
}

/** Où en est un rappel. Les montants viennent du serveur ; ici, seul leur sens se dit. */
export function direSuivi(r: Rappel): string {
  const repris = r.amount < 0;
  if (r.status === 'Demande') return 'Attend l’accord d’une autre personne.';
  if (r.status === 'Rejete') return 'Rejeté : rien n’est passé au bulletin.';
  if (r.status === 'Solde') return repris ? 'Repris en entier.' : 'Versé au bulletin.';
  if (r.passed_amount)
    return `${francs(Math.abs(r.passed_amount))} ${repris ? 'repris' : 'versés'}, reste ${francs(Math.abs(r.remaining_amount))}, au prochain bulletin.`;
  return repris ? 'Sera repris à partir du prochain bulletin généré.' : 'Sera versé au prochain bulletin généré.';
}

/** Les rappels au compte rendu de la génération. `aTraiter` : quelqu'un doit agir. */
export const RAPPELS: Record<string, Texte & { aTraiter?: boolean }> = {
  WAITING_APPROVAL: {
    texte: 'Un rappel est demandé, personne ne l’a encore approuvé : ce mois ne le compte pas.',
    remede: 'La personne qui paie ou la direction l’approuve ou le rejette, puis la paie génère de nouveau.',
    aTraiter: true,
  },
  ORIGIN_CHANGED: {
    texte: 'Le mois d’origine a été refait depuis l’accord : le rappel ne passe plus.',
    remede: 'Rejetez-le, puis demandez-le de nouveau.',
    aTraiter: true,
  },
  NOT_PAID: {
    texte: 'Un rappel lui est dû, mais aucun bulletin ne le verse.',
    remede: 'Voyez plus haut pourquoi elle est laissée de côté.',
    aTraiter: true,
  },
  OVERPAYMENT_LEFT: {
    texte: 'Cette personne doit encore un trop-perçu, et n’a plus de bulletin : rien ne se reprendra tout seul.',
    remede: 'Convenez d’un remboursement avec elle.',
    aTraiter: true,
  },
  NOTHING_RECOVERED: {
    texte: 'Son trop-perçu n’est pas repris ce mois : son net est déjà au minimum qu’on doit lui laisser.',
    remede: 'Si aucun autre mois ne vient, convenez d’un remboursement avec elle.',
  },
  PARTLY_RECOVERED: {
    texte: 'Son trop-perçu est repris en partie.',
    remede: 'Rien si une paie suit : elle reprend le reste. Sinon, convenez d’un remboursement.',
  },
  PAID: { texte: 'Son rappel est sur ce bulletin.', remede: '' },
  RECOVERED: { texte: 'Son trop-perçu est repris en entier.', remede: '' },
};

const DITS: Record<string, string> = {
  ArrearsChangedError: 'Le calcul du mois d’origine a changé depuis la demande. Rejetez-la, puis refaites-la.',
  SeparationOfDutiesError: 'Vous avez demandé ce rappel, ou vous l’avez modifié : une autre personne l’approuve.',
};
export function direRefusRappel(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  if (type === 'PermissionError' && (!raison || /^Votre (rôle|compte)/.test(raison)))
    return {
      type,
      error:
        geste === 'approuver'
          ? 'Ce geste revient à la personne qui paie, ou à la direction.'
          : geste === 'rejeter'
            ? 'Votre compte ne peut pas rejeter ce rappel.'
            : 'Ce geste revient à la paie ou au responsable RH.',
    };
  const error = DITS[type] ?? (raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.`);
  return { type, error, recharger: /^Transition invalide|n'existe pas/.test(raison) };
}
