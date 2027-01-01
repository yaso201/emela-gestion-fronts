/* ============================================================
   @emela/shared — Ce que la paie dit aux personnes.
   ------------------------------------------------------------
   Chaque code du serveur a ici son texte et ce qu'il faut faire. Un code
   inconnu s'affiche quand même, avec la raison du serveur : on ne le tait
   jamais. `tests/statique/codes-serveur.mjs` compare ces tables aux codes
   du serveur ; un code ajouté sans texte y rougit.
   ============================================================ */
import { RefusServeur } from '../erreurs';
import type { PayrollRunStatus } from './types';

export type Texte = { texte?: string; remede: string };
type Table = Record<string, Texte>;

const PUIS = ', puis générez de nouveau.';

/** Laissés de côté : aucun bulletin ce mois. */
export const LAISSES: Table = {
  NO_CONTRACT: { texte: 'Aucun contrat.', remede: `Les RH créent son contrat${PUIS}` },
  CONTRACT_NOT_ACTIVE: { texte: 'Son contrat est en brouillon.', remede: `Les RH l’activent${PUIS}` },
  SUSPENSION_DATES_MISSING: {
    texte: 'Son contrat est suspendu, sans dates.',
    remede: `Les RH donnent les jours de la suspension, dans sa fiche de contrat${PUIS}`,
  },
  SUSPENDED: {
    texte: 'Son contrat est suspendu tout le mois, et rien n’est maintenu.',
    remede: `Rien si c’est exact. Sinon, les RH corrigent les jours de la suspension${PUIS}`,
  },
  CONTRACT_DATES_MISSING: {
    texte: 'Son contrat est résilié ou expiré, sans date de fin.',
    remede: `Les RH saisissent la date réelle de fin${PUIS}`,
  },
  CONTRACT_END_CONTRADICTORY: {
    texte: 'Son contrat est clos, mais sa date de fin dit le contraire.',
    remede: `Les RH saisissent la date réelle de fin${PUIS}`,
  },
  CONTRACT_AFTER_DEPARTURE: {
    texte: 'Un contrat commence après sa date de départ.',
    remede: `Si cette personne est revenue, les RH mettent sa fiche à jour ; sinon, ils corrigent le contrat. Puis générez de nouveau.`,
  },
  DEPARTURE_DATE_PAST: {
    texte: 'Sa fiche est active, mais sa date de départ est passée.',
    remede: `Les RH corrigent la date, ou enregistrent le départ${PUIS}`,
  },
  CONTRACT_NOT_COVERING: {
    texte: 'Aucun contrat ne couvre ce mois.',
    remede: `Les RH prolongent ou renouvellent le contrat${PUIS}`,
  },
  NO_BASE_SALARY: { texte: 'Contrat sans salaire de base.', remede: `Les RH complètent le contrat${PUIS}` },
  FULL_ABSENCE: {
    texte: 'Absence sans solde tout le mois.',
    remede: `Rien si c’est exact. Sinon, les RH corrigent l’absence${PUIS}`,
  },
  BELOW_SMIG: {
    texte: 'Le brut du mois plein est sous le salaire minimum.',
    remede: `Les RH corrigent le salaire de base ou une prime${PUIS}`,
  },
  OTHER_COMPANY: {
    texte: 'Cette personne est rattachée à une autre société.',
    remede: `Les RH corrigent la société de sa fiche${PUIS}`,
  },
  // Le serveur dit quel paramètre est en cause : sa raison reste la seule utile.
  CALCULATION_ERROR: { remede: `Signalez-le à l’administrateur : un réglage de la paie est en cause${PUIS}` },
};

/** Payés, à vérifier. */
export const ALERTES: Table = {
  CONTRACT_NOT_ACTIVE: {
    texte: 'Un contrat en brouillon couvre le reste du mois : ces jours ne sont pas payés.',
    remede: 'Si ces jours ont été travaillés, les RH activent le contrat.',
  },
  CONTRACT_DATES_MISSING: {
    texte: 'Un contrat résilié n’a pas de date réelle de fin : ses jours ne sont pas payés.',
    remede: 'Les RH saisissent la date réelle de fin.',
  },
  CONTRACT_END_CONTRADICTORY: {
    texte: 'Un contrat a été clos avant sa date de fin : les jours suivants ne sont pas payés.',
    remede: 'Les RH confirment la date réelle de fin.',
  },
  CONTRACT_AFTER_DEPARTURE: {
    texte: 'Un contrat commence après le départ : ses jours ne sont pas payés.',
    remede: 'Si cette personne est revenue, les RH mettent sa fiche à jour ; sinon, ils corrigent le contrat.',
  },
  CONTRACT_GAP: {
    texte: 'Des jours sans contrat entre deux contrats.',
    remede: 'Les RH confirment l’interruption, ou corrigent une date.',
  },
  CONTRACT_ENDED: {
    texte: 'Contrat fini en cours de mois, sans contrat suivant ni date de départ.',
    remede: 'Demandez aux RH : un départ (la date), ou une suite (le nouveau contrat).',
  },
  SUSPENSION_DATES_MISSING: {
    texte: 'Un contrat suspendu sans dates couvre le reste du mois : ces jours ne sont pas payés.',
    remede: 'Les RH donnent les jours de la suspension, dans sa fiche de contrat.',
  },
  SETTLEMENT_ONLY: {
    texte: 'Son bulletin ne porte que son solde de tout compte : ce mois ne lui doit pas de salaire.',
    remede: 'Vérifiez que c’est voulu.',
  },
  ARREARS_ONLY: {
    texte: 'Son bulletin ne porte que son rappel : rien d’autre ne lui est dû ce mois.',
    remede: 'Vérifiez que c’est voulu.',
  },
  EMPLOYEE_NOT_ACTIVE: {
    texte: 'Fiche inactive, sans date de départ : le bulletin est fait quand même.',
    remede: 'Les RH mettent la fiche à jour.',
  },
};

/** Acomptes approuvés, que cette paie ne retient pas. */
export const ACOMPTES: Table = {
  QUOTA: {
    texte: 'Il dépasse ce qu’on peut encore retenir ce mois : il est reporté.',
    remede: 'Rien : il sera repris le mois prochain.',
  },
  NOT_PAID: {
    texte: 'Cette personne n’a pas de bulletin ce mois.',
    remede: 'Voyez plus haut pourquoi elle est laissée de côté.',
  },
  NOT_YET_DUE: {
    texte: 'Il est dû plus tard, mais aucune paie n’est prévue après ce mois.',
    remede:
      'Récupérez-le sur le solde de tout compte, et prévenez la paie si cette personne revient un jour : il serait repris.',
  },
  DUE_UNREADABLE: {
    texte: 'Son mois de remboursement est illisible.',
    remede: 'Les RH le rejettent et le refont.',
  },
};
/** Retenu en partie : le reste suit, si une paie suit. */
export const ACOMPTE_EN_PARTIE: Texte = {
  texte: 'Une part est retenue ce mois ; le reste suit le mois d’après.',
  remede: 'Rien : il se reprend tout seul.',
};
/** Rien n'est retenu, mais l'acompte reste dû : rendu à la main, il serait retenu une seconde fois. */
export const ACOMPTE_RIEN_RETENU: Texte = {
  texte: 'Rien n’est retenu ce mois ; la suite se retiendra toute seule.',
  remede: 'Ne demandez rien à la personne.',
};
/** Plus de paie connue : le remboursement est la seule voie, et la paie doit le savoir si une autre vient. */
export const DERNIERE_PAIE =
  'Convenez d’un remboursement avec elle, et prévenez la paie si elle revient un jour : le reste serait repris.';

export const CHANGEMENTS: Table = {
  BASE_CHANGED: {
    texte: 'Son salaire de base n’est plus celui du mois précédent.',
    remede: 'Vérifiez que c’est voulu.',
  },
  PRIME_CHANGED: { texte: 'Ses primes ne sont plus celles du mois précédent.', remede: 'Vérifiez que c’est voulu.' },
};

/** Un mois validé, relu avec les fiches d'aujourd'hui. */
export const ECARTS: Table = {
  AMOUNT_CHANGED: {
    texte: 'Ce qui est dû n’est plus ce que dit le bulletin.',
    remede: 'Si le changement vaut pour un autre mois, corrigez sa date ; sinon, renvoyez le mois.',
  },
  PAID_NOT_OWED: {
    texte: 'Il y a un bulletin, mais rien ne serait dû aujourd’hui.',
    remede: 'Vérifiez la date de départ et le contrat ; sinon, renvoyez le mois.',
  },
  OWED_NOT_PAID: {
    texte: 'Il n’y a pas de bulletin, mais cette personne serait à payer aujourd’hui.',
    remede: 'Renvoyez le mois pour générer son bulletin, ou corrigez la date de son contrat.',
  },
  NOT_CALCULABLE: {
    texte: 'Son bulletin ne se calcule plus avec les fiches d’aujourd’hui.',
    remede: 'Corrigez sa fiche, ou renvoyez le mois. Cet écart ne s’accepte pas.',
  },
};

/** Un mois émis ne se renvoie plus : il s'annule en entier. */
export const remedeEmis = (remede: string): string =>
  remede.replace('renvoyez le mois', 'annulez tout le mois').replace('Renvoyez le mois', 'Annulez tout le mois');

/** Contrôle du mois : le message est celui du serveur ; l'écran ajoute ce qu'il faut faire. */
export const CONTROLE: Table = {
  ENTRY_MISSING: {
    remede: 'La comptabilité retrouve ce qui est arrivé à l’écriture. Ensuite : annuler la paie transmise.',
  },
  ENTRY_DUPLICATE: { remede: 'La comptabilité annule l’écriture en trop.' },
  ENTRY_NOT_REVERSED: { remede: 'La comptabilité contre-passe cette écriture.' },
  ENTRY_DATE: { remede: 'La comptabilité vérifie la date : la charge doit tomber dans le mois payé.' },
  ENTRY_AMOUNT: { remede: 'La comptabilité compare ce compte aux bulletins. Ne payez pas avant.' },
  ACCOUNTS_UNREADABLE: { remede: 'L’administrateur corrige les comptes dans les paramètres de paie.' },
  DECLARATION_CNSS: { remede: 'Générez de nouveau la déclaration avant de la déposer.' },
  DECLARATION_ITS: { remede: 'Générez de nouveau la déclaration avant de la déposer.' },
  DECLARATION_VPS: { remede: 'Générez de nouveau l’état avant de le déposer.' },
  DECLARATION_WARNING: { remede: 'L’administrateur vérifie les taux de ce mois. Ne déposez rien avant.' },
  NOMINATIVE_MISSING: { remede: 'Ajoutez cette personne à l’état nominatif du trimestre, à la main.' },
  PAYMENT_AMOUNT: {
    remede:
      'La personne qui paie compare ce paiement aux bulletins. Annuler l’écriture ne reprend pas l’argent : ne payez rien une seconde fois avant de savoir.',
  },
  PAYMENT_DEAD: {
    remede:
      'La personne qui paie annule ce paiement, avec un motif. Si l’argent est parti, elle le note de nouveau avec sa référence, sans refaire le virement.',
  },
  PAYMENT_AMENDED: { remede: 'La comptabilité et la personne qui paie vérifient ensemble l’écriture de remplacement.' },
  PAYMENT_ORPHAN: {
    remede:
      'Cherchez d’abord qui cet argent a payé, et ne payez rien avant. Si l’écriture est en trop, la personne qui paie l’annule.',
  },
  PAYMENT_ON_CANCELLED: {
    remede:
      'La personne qui paie annule ce paiement, avec un motif. L’argent déjà parti se note ensuite sur la nouvelle paie, sans le renvoyer.',
  },
  ACOMPTE_AMOUNT: { remede: 'Comparez les acomptes de cette personne à son bulletin.' },
  ACOMPTE_NOT_PAID: { remede: 'Vérifiez que l’acompte a bien été versé ; sinon, la retenue est à rendre.' },
  ACOMPTE_PAYMENT_AMOUNT: { remede: 'Retrouvez l’acompte changé ou supprimé, avec la personne qui paie.' },
  ACOMPTE_PAID_REJECTED: { remede: 'Convenez d’un remboursement avec la personne.' },
  CHEQUE_NO_NUMBER: {
    remede:
      'La personne qui paie annule ce paiement, puis enregistre les chèques déjà remis, avec leurs numéros. Elle n’en refait aucun.',
  },
  CHEQUE_DUPLICATE: { remede: 'Comparez les deux paiements au talon, puis annulez le chèque mal noté.' },
  CHEQUE_HOLE: { remede: 'La personne qui paie retrouve ces chèques, et les note dans le carnet.' },
  CHEQUE_ON_STATEMENT: {
    remede:
      'Si la banque a rendu l’argent, attendez le retour au relevé. Si le chèque était bon, notez-le de nouveau. Sinon, la personne a été payée deux fois.',
  },
  CANCELLED_ON_STATEMENT: {
    remede:
      'L’argent est parti : ne le renvoyez pas. S’il est bien arrivé, notez ce paiement de nouveau avec sa référence, et la comptabilité rapproche la ligne avec lui. Sinon, demandez le retour à la banque.',
  },
  ORDER_CHANGED: { remede: 'Vérifiez ces bulletins avant tout. N’annulez pas un ordre que la banque a exécuté.' },
  ORDER_ON_STATEMENT: {
    remede: 'Si l’ordre a vraiment payé, notez-le payé quand même. Sinon, attendez le retour au relevé.',
  },
  NOT_FINAL: { remede: 'Terminez les validations, puis émettez les bulletins.' },
  NOT_TRANSMITTED: { remede: 'La paie envoie le mois en comptabilité.' },
  NOT_PAID: { remede: 'La personne qui paie termine les paiements.' },
  NO_COORDINATES: { remede: 'Les RH complètent le mode de paiement, la banque et le compte dans chaque fiche.' },
  ORDER_NOT_EXECUTED: { remede: 'Quand la banque l’a exécuté, notez-le payé. S’il n’est pas parti, annulez-le.' },
  // À relire, sans bloquer le mois.
  TRANSFER_WITHOUT_ORDER: { remede: 'Comparez sa référence à celle de la banque ou de l’opérateur.' },
  RETURN_NOT_RECORDED: { remede: 'La personne qui paie annule le chèque, ou note le rejet du virement.' },
  ORDER_SAME_TOTAL: { remede: 'Demandez à la banque ce que ce débit a payé, avant de payer de nouveau.' },
  REJECTION_NOT_ON_STATEMENT: {
    remede: 'Ne payez pas cette personne avant de voir le retour au relevé. S’il tarde, demandez-le à la banque.',
  },
  ORDER_MOVED: { remede: 'Demandez à la personne si elle a reçu son argent sur l’ancien compte.' },
  SHARED_ACCOUNT: { remede: 'Rien si c’est voulu, un couple par exemple. Sinon, les RH corrigent la fiche.' },
  STATEMENT_UNEXPLAINED: {
    remede:
      'La comptabilité rapproche ces débits. L’un d’eux peut être un second paiement : ne payez pas de nouveau avant de savoir.',
  },
  CHEQUE_OTHER_AMOUNT: {
    remede: 'Comparez le talon et l’image du chèque avec la banque. Ne refaites pas ce chèque avant sa réponse.',
  },
  PAYER_AMONG_PAID: { remede: 'Une autre personne relit ce montant.' },
  ARREARS_PAID_BY_APPROVER: { remede: 'Une autre personne relit ce rappel et sa pièce.' },
  ARREARS_NOT_AS_PROPOSED: { remede: 'Une autre personne relit ce rappel, sa pièce et le motif de l’approbation.' },
  PRIME_AUTHOR_AMONG_PAID: { remede: 'Une autre personne relit cette prime.' },
  ACOMPTE_BEFORE_TAKEOVER: { remede: 'La comptabilité vérifie que l’écriture d’ouverture reprend cet acompte.' },
  CHEQUE_NEW_BOOK: { remede: 'Retrouvez les chèques qui restaient à l’ancien carnet.' },
};

const INCONNU = 'Voyez cette personne avec les RH avant de valider.';
const phrase = (t: string) => (t && !/[.!?»]$/.test(t) ? `${t}.` : t);
const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Ce que dit l'écran pour un code : jamais rien. Un code inconnu donne la raison du serveur, puis le code. */
export function dire(table: Table, code = '', raison = '', inconnu = INCONNU): { texte: string; remede: string } {
  const connu = Object.hasOwn(table, code) ? table[code] : undefined;
  const serveur = majuscule(raison.trim());
  if (connu) return { texte: connu.texte ?? phrase(serveur), remede: connu.remede };
  return { texte: `${serveur || 'Le serveur signale un cas nouveau'} (${code || 'sans code'}).`, remede: inconnu };
}

// ------------------------------------------------------------------------ gestes

/** À qui revient un geste : la fin de « Ce geste revient à… ». */
const REVIENT: Record<string, string> = {
  open: 'à la paie',
  generate: 'à la paie',
  issue: 'à la paie',
  cancel: 'à la paie',
  transmit: 'à la paie',
  validate_finance: 'à la finance',
  validate_direction: 'à la direction',
  accept_gaps: 'à la direction',
  return: 'à la finance ou à la direction',
  cancel_transmitted: 'à la personne qui paie',
};

export type RefusDit = {
  error: string;
  type: string;
  /** La page n'est plus à jour : proposer de la recharger. */
  recharger?: boolean;
  /** Le mois n'est plus d'accord avec les fiches : lire et montrer la liste. */
  ecarts?: boolean;
};

const DITS: Record<string, string> = {
  CycleStateError: 'Ce mois a avancé entre-temps. Rechargez la page pour voir où il en est.',
  CycleBusyError: 'Quelqu’un d’autre agit sur ce mois en ce moment. Rien n’a été fait. Réessayez dans un instant.',
  MonthChangedError:
    'Un bulletin a changé depuis que vous avez lu ce mois. Rien n’a été fait. Rechargez la page, relisez les totaux, puis décidez.',
  GapsChangedError: 'La liste a changé pendant que vous la lisiez. Rien n’a été validé.',
  ReturnReasonRequiredError: 'Dites pourquoi : le motif reste au dossier.',
  CycleLockedError: 'Ce mois est validé : ses montants ne bougent plus. Il faut d’abord le renvoyer.',
};
/** Le serveur n'a pas confirmé une écriture : elle a pu passer. Dire « rien n'est fait » serait une supposition. */
export const SANS_CONFIRMATION =
  'Le serveur n’a pas confirmé : la demande a pu passer. Rechargez la page avant de recommencer.';
export const MOIS_CHANGE =
  'Ce mois a changé pendant que vous le lisiez. Rien n’a été fait. Rechargez la page, relisez-le, puis décidez.';
const COMPTA = 'La comptabilité a refusé. Le mois n’a pas bougé.';

/** Un refus du cycle de paie → la phrase de l'écran. Le motif d'une erreur inconnue n'est jamais inventé. */
export function direRefusPaie(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  const dit = (error: string, plus: Partial<RefusDit> = {}): RefusDit => ({ error, type, ...plus });
  if (type === 'PermissionError') {
    // Le refus de rôle cite des noms techniques, ou rien. Les autres (sa propre paie) disent quoi faire.
    const deRole = !raison || /^Votre (rôle|compte)/.test(raison);
    return dit(deRole ? `Ce geste revient ${REVIENT[geste] ?? 'à une autre personne'}.` : raison);
  }
  if (type === 'SeparationOfDutiesError')
    return dit(
      geste === 'validate_direction' || geste === 'accept_gaps'
        ? 'Vous avez déjà validé pour la finance : une autre personne valide pour la direction.'
        : raison || 'Une autre personne doit faire ce geste.',
    );
  if (
    type === 'CycleIncompleteError' &&
    (geste === 'validate_direction' || geste === 'issue' || geste === 'accept_gaps')
  )
    return dit(raison || 'Ce mois n’est plus d’accord avec les fiches.', { ecarts: true });
  if (type === 'TransmissionRefusedError' || type === 'ReversalRefusedError') return dit(`${COMPTA} ${raison}`.trim());
  if (DITS[type])
    return dit(DITS[type], {
      recharger: type === 'CycleStateError' || type === 'MonthChangedError',
      ecarts: type === 'GapsChangedError',
    });
  return dit(raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.`);
}

// ------------------------------------------------------------------- où en est le mois

/** Où en est le mois, et qui doit agir. */
export const SUITE: Record<PayrollRunStatus, string> = {
  Preparation: 'La paie génère les bulletins et relit le compte rendu. Quand tout est juste, la finance valide.',
  'Validee finance': 'Les montants ne bougent plus. La direction relit et valide.',
  'Validee direction':
    'Les deux validations sont faites. La paie émet les bulletins ; les salariés n’en voient rien avant.',
  Generee: 'Les salariés voient leur bulletin. Il reste à envoyer le mois en comptabilité.',
  'Transmise ERPNext': 'Le mois est en comptabilité. Il reste à payer.',
  Annulee: 'Cette paie a été annulée. Ses acomptes et ses heures ont été rendus. Elle reste lisible.',
};
