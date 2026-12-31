/* ============================================================
   @emela/shared — Ce que l'écran des rappels dit aux personnes.
   ============================================================ */
import { RefusServeur } from '../erreurs';
import type { ARevoir, Proposition, Rappel, StatutRappel } from './client/rappels';
import { nomDuMois } from './mois';
import { DERNIERE_PAIE } from './paie-textes';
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
/** Après un rejet, ou rien : les rappels du même mois que le serveur dit à revoir, et où ils sont dans la page. */
export function direARevoir(liste: ARevoir[], connus: Rappel[]) {
  if (!liste.length) return undefined;
  return {
    texte: 'D’autres rappels du même mois ne tiennent plus depuis ce rejet. Relisez-les.',
    lignes: liste.map((r) => {
      const verse = r.status === 'Solde' || connus.find((c) => c.name === r.name)?.passed_amount;
      const calcul =
        r.proposed_now === null
          ? 'le calcul ne sait plus dire combien'
          : r.proposed_now
            ? `le calcul dit maintenant ${direMontantRappel(r.proposed_now)}`
            : 'le calcul dit maintenant qu’il ne reste rien';
      return {
        texte: `${direMontantRappel(r.amount)} : ${calcul}. ${verse ? 'Déjà passé en paie : il se corrige par un autre rappel.' : 'S’il est faux, rejetez-le aussi.'}`,
        vers: `#rappel-${r.name}`,
      };
    }),
  };
}

/** Un rappel demandé ou approuvé, dont rien n'est encore passé, dans l'autre sens que le calcul : c'est lui qui se
 *  trompe. On le rejette, on n'en ajoute pas : l'argent partirait pour rien. */
export const demandeATort = (p: Proposition, connus: Rappel[]): boolean =>
  p.code === 'PROPOSED' &&
  p.amount !== null &&
  p.rappels.some(
    (r) =>
      r.amount < 0 !== p.amount! < 0 &&
      (r.status === 'Demande' || (r.status === 'Approuve' && !connus.find((c) => c.name === r.name)?.passed_amount)),
  );

/** Ce que le serveur sait du mois, en une phrase. Un code inconnu donne sa raison, jamais rien. */
export function direProposition(p: Proposition, annee: string, mois: string, connus: Rappel[]): string {
  const connu = Object.hasOwn(PROPOSITIONS, p.code) ? PROPOSITIONS[p.code] : undefined;
  if (p.code === 'PROPOSED' && p.amount !== null) {
    const m = nomDuMois({ annee, mois });
    const deja = p.already_requested ? ` Déjà demandé : ${direMontantRappel(p.already_requested)}.` : '';
    const constat = `${m.charAt(0).toUpperCase()}${m.slice(1)} devait ${francs(p.due ?? 0)} de brut et en a payé ${francs(p.paid ?? 0)}.${deja}`;
    if (demandeATort(p, connus))
      return `${constat} Ce rappel va contre le calcul, et n’est pas encore passé : faites-le rejeter, puis revenez voir ce mois.`;
    return `${constat} ${p.already_requested ? 'Il resterait' : 'Il reste'} ${direMontantRappel(p.amount)}.`;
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
    return `${francs(Math.abs(r.passed_amount))} ${repris ? 'repris' : 'versés'}, reste ${direMontantRappel(r.remaining_amount)}.`;
  // La liste ne sait pas si le mois d'origine a été refait depuis l'accord : elle ne promet rien.
  return 'Pas encore sur un bulletin. Si son mois d’origine est refait, il ne passera pas.';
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
    remede: 'Rejetez-le, puis regardez si ce mois doit encore quelque chose.',
    aTraiter: true,
  },
  NOT_PAID: {
    texte: 'Un rappel lui est dû, mais aucun bulletin ne le verse.',
    remede: 'Voyez plus haut pourquoi elle est laissée de côté.',
    aTraiter: true,
  },
  OVERPAYMENT_LEFT: {
    texte: 'Cette personne doit encore un trop-perçu, et n’a plus de bulletin : rien ne se reprendra tout seul.',
    remede: DERNIERE_PAIE,
    aTraiter: true,
  },
  NOTHING_RECOVERED: {
    texte: 'Son trop-perçu n’est pas repris ce mois : son net est déjà au minimum qu’on doit lui laisser.',
    remede: 'Ne lui demandez rien : la suite se reprendra toute seule, tant qu’une paie suit.',
  },
  PARTLY_RECOVERED: {
    texte: 'Son trop-perçu est repris en partie.',
    remede: 'Ne lui demandez rien : la suite se reprendra toute seule, tant qu’une paie suit.',
  },
  LAST_PAY_LEFT: {
    texte: 'Dernière paie de cette personne : le reste de son trop-perçu est une dette, qu’aucune paie ne reprendra.',
    remede: DERNIERE_PAIE,
    aTraiter: true,
  },
  PAID: { texte: 'Son rappel est sur ce bulletin.', remede: '' },
  RECOVERED: { texte: 'Son trop-perçu est repris en entier.', remede: '' },
};

const DITS: Record<string, string> = {
  ArrearsChangedError:
    'Le calcul du mois d’origine a changé depuis la demande. Rejetez-la, puis regardez si ce mois doit encore quelque chose.',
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
  // Le même type dit aussi « le montant a changé » et « ces heures sont réglées ailleurs » : là, la raison du serveur suffit.
  const connu = type === 'ArrearsChangedError' && !/mois d.origine/i.test(raison) ? undefined : DITS[type];
  const error = connu ?? (raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.`);
  return {
    type,
    error,
    recharger: /^Transition invalide|n'existe pas|depuis votre lecture|réglées ailleurs/.test(raison),
  };
}
