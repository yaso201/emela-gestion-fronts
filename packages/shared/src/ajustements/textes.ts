/* ============================================================
   @emela/shared — Ce que disent les écrans qui réduisent, arrêtent et rendent.
   Un message d'argent se relit avec cette question : s'il est déjà sorti, que se passe-t-il quand on obéit ?
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import { francs } from '../rh/paiement-textes';
import type { RefusDit } from '../rh/paie-textes';
import { jour, MODE, nommer } from '../scolarite/textes';
import type {
  CorpsAjustement,
  Demande,
  Moi,
  PaiementCandidat,
  PaiementRelu,
  Paye,
  Remboursement,
  ReponseAjustement,
  SorteAjustement,
  StatutAjustement,
} from './client';

type Etat = { variant: string; label: string };
export const ETAT_AJUSTEMENT: Record<StatutAjustement, Etat> = {
  'À approuver': { variant: 'warning', label: 'À approuver' },
  Appliqué: { variant: 'success', label: 'Appliqué' },
  Refusé: { variant: 'neutral', label: 'Refusé' },
  'Retrait à approuver': { variant: 'warning', label: 'Retrait à approuver' },
  Défait: { variant: 'neutral', label: 'Défait' },
};
export const nomSorte = (s: SorteAjustement): string => s.replace("'", '’');
const PERIODES: Record<string, string> = {
  AVANT_RENTREE: 'avant la rentrée',
  S1: 'au premier semestre',
  S2: 'au second semestre',
};
/** « Départ le 10/02/2027, au premier semestre : 50 % reste dû ». */
export const direArret = (d: Demande): string =>
  `Départ le ${jour(d.stop_date)}, ${PERIODES[d.stop_period ?? ''] ?? d.stop_period ?? 'période inconnue'} : ${d.keep_rate} % du frais ${d.keep_rate > 0 ? 'reste dû' : 'n’est dû'}`;
export const especes = (mode: string): boolean => mode === 'Especes';
export const parMode = (mode: string): string => MODE[mode]?.en ?? `par ${mode}`;

// ------------------------------------------------------------------ qui peut quoi, et pourquoi pas

const ROLES: Record<string, string> = {
  Director: 'la direction',
  'Accounts Manager': 'le responsable de la finance',
  'Accounts User': 'la finance',
};
/** « La direction », « Le responsable de la finance ou la direction ». */
export function quiApprouve(roles: string[] = []): string {
  const dits = [...new Set(roles.map((r) => ROLES[r]).filter(Boolean))];
  // « La finance » couvre son responsable.
  const utiles = dits.includes('la finance') ? dits.filter((d) => d !== 'le responsable de la finance') : dits;
  const phrase = utiles.join(' ou ') || 'une autre personne';
  return phrase[0].toUpperCase() + phrase.slice(1);
}
export const demandeur = (d: Demande): string | null =>
  d.status === 'Retrait à approuver' ? d.undo_requested_by : d.requested_by;

/** `null` : cette personne peut. Sinon, la raison à lire à la place du bouton. */
export function pourquoiPasApprouver(moi: Moi, auteur: string | null, roles: string[] = []): string | null {
  if (auteur === moi.compte) return 'Vous l’avez demandé : une autre personne approuve.';
  return roles.some((r) => moi.roles.includes(r)) ? null : `${quiApprouve(roles)} approuve.`;
}
export function pourquoiPasPayer(moi: Moi, r: Remboursement): string | null {
  if (!moi.finance) return 'La finance paie.';
  return r.created_by_user === moi.compte ? 'Vous l’avez demandé : une autre personne de la finance paie.' : null;
}
export function pourquoiPasAutoriser(moi: Moi, r: Paye): string | null {
  if (!moi.direction) return 'Payé par erreur ? La direction autorise d’abord le retour de l’argent.';
  return [r.created_by_user, r.owner, r.paid_by].includes(moi.compte)
    ? 'Payé par erreur ? Vous l’avez demandé ou payé : une autre personne de la direction autorise le retour.'
    : null;
}
export function pourquoiPasRecevoir(moi: Moi, r: Remboursement): string | null {
  if (!moi.finance) return 'La finance reçoit l’argent, et le note ici.';
  return r.return_authorized_by === moi.compte
    ? 'Vous avez autorisé ce retour : une autre personne de la finance reçoit l’argent.'
    : null;
}
export function pourquoiPasAnnulerCandidat(moi: Moi, p: PaiementCandidat): string | null {
  if (!moi.finance) return 'La finance annule.';
  return [p.owner, p.validated_by].includes(moi.compte)
    ? 'Vous l’avez saisi ou validé : une autre personne de la finance l’annule.'
    : null;
}
/** Chez qui est l'argent d'un remboursement payé. */
export const chezQui = (r: Pick<Remboursement, 'student_name' | 'student_id' | 'payment_mode'>): string =>
  `${nommer(r.student_name ?? null, r.student_id)}, ${especes(r.payment_mode) ? 'remis en espèces' : `envoyé ${parMode(r.payment_mode)}`}`;

/** Le nombre de jours entiers depuis une date du serveur. */
export const joursDepuis = (depuis: string, aujourdhui: string): number =>
  Math.round((Date.parse(aujourdhui.slice(0, 10)) - Date.parse(depuis.slice(0, 10))) / 86_400_000);
export const ilYA = (n: number): string => (n <= 0 ? 'aujourd’hui' : n === 1 ? 'hier' : `il y a ${n} jours`);

// ------------------------------------------------------------------ ce que le serveur a fait

export type FaitAjustement = { dit: string; suite?: string };
const reste = (r: ReponseAjustement): string => `il reste ${francs(r.outstanding_amount ?? 0)} à payer`;
const enAttente = (r: ReponseAjustement): boolean => r.status === 'À approuver';
const FAIT: Record<string, (r: ReponseAjustement, c: CorpsAjustement) => FaitAjustement> = {
  ajuster: (r) =>
    enAttente(r)
      ? {
          dit: 'Demande envoyée à la direction',
          suite: `${r.kind} de ${francs(r.amount ?? 0)} : la direction doit approuver. Le frais n’a pas bougé. Ne dites pas encore à l’étudiant que c’est accordé.`,
        }
      : { dit: `${r.kind} enregistrée`, suite: `${r.kind} de ${francs(r.amount ?? 0)} : ${reste(r)}.` },
  bourse: (r) => ({
    dit: 'Bourse demandée',
    suite: enAttente(r)
      ? `Cette bourse retirerait ${francs(r.amount ?? 0)}. Une autre personne la valide. Le frais n’a pas bougé.`
      : `Bourse : ${r.status?.toLowerCase()}. Pour ce frais, ${reste(r)}.`,
  }),
  arreter: (r) => ({
    dit: 'Arrêt proposé',
    suite: enAttente(r)
      ? `Le frais baisserait de ${francs(r.amount ?? 0)}. Rien n’a changé : une autre personne confirme l’arrêt.`
      : `Un arrêt existait déjà pour ce frais : ${r.status?.toLowerCase()}.`,
  }),
  utiliser: (r) => ({
    dit: 'Avoir utilisé',
    suite: `${francs(r.amount ?? 0)} payés avec l’avoir. Pour ce frais, ${reste(r)}. Rien n’est entré en caisse, et il n’y a pas de reçu.`,
  }),
  approuver: (r) => {
    if (r.status === 'Défait') return { dit: 'Retrait approuvé', suite: `La pénalité est retirée : ${reste(r)}.` };
    const aRendre = (r.credit_notes as { credit_type: string; status: string }[] | undefined)?.some(
      (n) => n.credit_type === 'refund' && n.status !== 'Processed',
    );
    return {
      dit: r.kind === 'Arrêt' ? 'Arrêt confirmé' : 'Demande approuvée',
      suite: [
        `${nomSorte(r.kind!)} : le frais baisse de ${francs(r.amount ?? 0)}, ${reste(r)}.`,
        r.kind === 'Arrêt' && aRendre
          ? 'Il a payé plus que cela : demandez son remboursement, à la page « Rembourser ». Rien ne part tout seul.'
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
  },
  refuser: (r) =>
    r.status === 'Appliqué'
      ? { dit: 'Retrait refusé', suite: 'La pénalité reste due.' }
      : { dit: 'Demande refusée', suite: 'Le frais n’a pas bougé.' },
  defaire: (r) =>
    r.status === 'Retrait à approuver'
      ? {
          dit: 'Retrait envoyé à la direction',
          suite: 'La direction doit approuver ce retrait. La pénalité reste due jusque-là.',
        }
      : {
          dit: r.kind === 'Arrêt' ? 'Arrêt défait' : 'Geste défait',
          suite: `${nomSorte(r.kind!)} de ${francs(r.amount ?? 0)}, défait : ${reste(r)}.`,
        },
  demander_rendu: (r) =>
    r.status === 'Pending Approval'
      ? {
          dit: 'Demande envoyée à la direction',
          suite: `Remboursement de ${francs(r.refund_amount ?? 0)} : la direction doit approuver. Ne rendez rien encore.`,
        }
      : {
          dit: 'Remboursement prêt à payer',
          suite: `Une autre personne de la finance remet les ${francs(r.refund_amount ?? 0)}, et le note ici. Ne les remettez pas vous-même.`,
        },
  approuver_rendu: () => ({
    dit: 'Remboursement approuvé',
    suite: 'L’argent n’est pas sorti. La finance le paie, à la page « Rembourser ».',
  }),
  payer_rendu: (r) => ({
    dit: 'Remboursement noté payé',
    suite: especes(r.payment_mode ?? '')
      ? `${francs(r.refund_amount ?? 0)} sont sortis de votre caisse, dans les comptes. Remettez-les maintenant, une seule fois, si ce n’est pas déjà fait. Faites signer un reçu.`
      : `${francs(r.refund_amount ?? 0)} sont notés sortis ${parMode(r.payment_mode ?? '')}. Envoyez-les maintenant, une seule fois, si ce n’est pas déjà fait.`,
  }),
  annuler_rendu: (r) =>
    r.status === 'Paid'
      ? {
          dit: 'Ce remboursement venait d’être payé',
          suite:
            'Il a été payé pendant que vous lisiez la page. L’argent est dehors. Le retour est autorisé : la finance le note quand il est revenu.',
        }
      : {
          dit: 'Demande annulée',
          suite:
            'Rien n’est sorti des comptes, et l’avoir reste à rendre. L’argent était déjà remis ? Redemandez ce remboursement tout de suite, et faites-le noter payé, sans rien remettre de plus à l’étudiant.',
        },
  autoriser_retour: () => ({
    dit: 'Retour autorisé',
    suite: 'L’argent n’est pas revenu : il est toujours dehors. La finance le note ici quand elle l’a en main.',
  }),
  recevoir_retour: (r) => ({
    dit: 'Argent revenu',
    suite: `${francs(r.refund_amount ?? 0)} sont revenus${especes(r.payment_mode ?? '') ? ', et comptés dans votre caisse : mettez-y les billets' : ''}. ${r.a_rendre ? 'L’avoir est de nouveau à rendre.' : 'Rien n’est plus à lui rendre : cet argent est à son compte, ou paie son frais.'}`,
  }),
  annuler_candidat: (r, c) => ({
    dit: 'Paiement annulé',
    suite: [
      `Le candidat doit de nouveau ${francs(r.outstanding_amount ?? 0)}.`,
      c.cause === 'rendu'
        ? c.mode === 'Cash'
          ? 'Rendez-lui son argent une seule fois, si ce n’est pas déjà fait. Pas de votre caisse : là où l’admission a déposé cet argent. Faites signer un reçu.'
          : 'Cet argent n’est pas passé par une caisse : ne le rendez pas en espèces. Faites-le renvoyer par la banque, une seule fois.'
        : 'Rien n’est à rendre : cet argent n’est jamais entré.',
    ].join(' '),
  }),
};
export const direFaitAjustement = (geste: string, r: ReponseAjustement, c: CorpsAjustement): FaitAjustement =>
  FAIT[geste](r, c);

/** L'arrêt défait a emporté des demandes de remboursement, et l'argent déjà rendu manque de nouveau. */
const nommerRendus = (l: Remboursement[]): string => l.map((r) => `${r.name}, ${francs(r.refund_amount)}`).join(' ; ');
export const direDemandesTombees = (l: Remboursement[]): string =>
  l.length
    ? `Demandes de remboursement annulées : ${nommerRendus(l)}. Ne les payez pas. L’une d’elles est déjà remise ? Dites-le tout de suite à votre responsable : cet argent n’est noté nulle part.`
    : '';
/** Payée pendant qu'on défaisait l'arrêt : elle n'est pas tombée, et son argent est dehors. */
export const direPayesEntreTemps = (l: Remboursement[]): string =>
  l.length
    ? `Payé pendant ce temps : ${nommerRendus(l)}. Cet argent est dehors, et il fait partie de ce qui reste à payer.`
    : '';
export const direSansReponse = (l: Remboursement[]): string =>
  l.length ? `À vérifier avant de payer quoi que ce soit, à la page « Rembourser » : ${nommerRendus(l)}.` : '';
/** Ce clic n'a rien écrit : c'était déjà payé. L'avis reste, car il dit s'il faut remettre l'argent. */
export const DEJA_PAYE = [
  'Ce remboursement était déjà noté payé : ce clic n’a rien écrit.',
  'Une autre personne l’a noté, ou vous ne savez pas ? Ne remettez pas d’argent : il a déjà été remis.',
  'Vous venez de le noter vous-même, et la réponse s’était perdue ? Remettez-le une seule fois, si ce n’est pas fait.',
].join(' ');
export const DEJA_REVENU =
  'Ce retour était déjà noté : ce clic n’a rien écrit. Vous avez encore de l’argent de ce remboursement en main ? Demandez à qui l’a noté avant de le ranger.';
/** Une page ancienne : l'argent du candidat a peut-être déjà été rendu par qui a annulé. */
export const direDejaAnnule = (p: PaiementRelu, moi: string): string =>
  p.cancelled_by === moi
    ? 'Vous aviez déjà annulé ce paiement : ce clic n’a rien écrit. Si vous rendez l’argent, rendez-le une seule fois.'
    : `Ce paiement était déjà annulé${p.cancelled_by ? ` par ${p.cancelled_by}` : ''}${p.cancellation_reason ? `, « ${p.cancellation_reason} »` : ''} : ce clic n’a rien écrit. Ne rendez rien au candidat sans parler à cette personne.`;

export const PAGE_CHANGEE = 'Cette ligne a changé pendant que vous la lisiez. Rien n’est parti : rechargez la page.';
/** Une autre remise, ou une autre date, posée pendant la lecture. Le renvoi d'un geste déjà écrit ne passe pas par là. */
export const FRAIS_CHANGE =
  'Ce frais a changé depuis que vous l’avez ouvert : quelqu’un y a peut-être déjà fait ce geste. Rien n’est parti. Rechargez, et regardez « Déjà fait » et « À approuver ».';
export const direDateChangee = (date: string | null): string =>
  `La date de départ a changé : c’est maintenant le ${jour(date)}. Rien n’est confirmé. Rechargez, et relisez la part due.`;
export const REPONSE_PERDUE =
  'Le serveur n’a pas confirmé : le geste est peut-être fait. Rechargez la page avant de recommencer.';

// ------------------------------------------------------------------ les refus

const REVIENT: Record<string, string> = {
  approuver_rendu: 'à la direction',
  autoriser_retour: 'à la direction',
  approuver: 'à une autre personne',
  refuser: 'à une autre personne',
};
/** Le serveur écrit quelques refus sans accents, ou avec le nom d'un rôle : la phrase de l'écran les remplace. */
const REFUS: [RegExp, string][] = [
  [/^Seul le role|compte Director avant paiement/i, 'La direction doit d’abord approuver.'],
  [/^Seul un remboursement en attente/i, 'Cette demande n’attend plus d’accord. Rechargez la page.'],
  [/^Un remboursement annule ne peut pas/i, 'Cette demande vient d’être annulée.'],
  [/^Qui a demande ou paye/i, 'Vous l’avez demandé ou payé : une autre personne de la direction autorise le retour.'],
  [
    /reste au compte de l'etudiant/i,
    'Cet étudiant est toujours inscrit : son avoir reste à son compte. Il peut payer un autre frais.',
  ],
  [/^L'avoir \S+ est annule/i, 'Cet avoir est annulé : il ne se rembourse pas.'],
  [/^L'avoir \S+ n'est pas approuve/i, 'Cet avoir attend encore l’accord de la direction.'],
  [/^Un paiement s'annule par un autre/i, 'Vous l’avez saisi ou validé : une autre personne de la finance l’annule.'],
  [/^Seul un paiement confirme s'annule/i, 'Ce paiement n’est plus confirmé. Rechargez la page.'],
];
const DEPASSE = /^Le remboursement \([\d.]+\) depasse (.+?) : ([\d.]+)\.$/i;
function phrase(raison: string): string {
  const depasse = DEPASSE.exec(raison);
  if (depasse)
    return `Ce montant est trop grand : il reste ${francs(Number(depasse[2]))} ${/^ce qui reste/.test(depasse[1]) ? 'sur cet avoir' : 'd’argent reçu et confirmé sur ce frais'}.`;
  return REFUS.find(([motif]) => motif.test(raison))?.[1] ?? raison;
}
const MANQUE = 'Votre compte n’a pas le droit de faire cela.';

/** Un refus du serveur → la phrase de l'écran, et ce qu'il faut faire si l'argent est déjà dehors. */
export function direRefusAjustement(e: RefusServeur, geste: string, mode = ''): RefusDit {
  const { type, raison, status } = e;
  const dit = (error: string, plus: Partial<RefusDit> = {}): RefusDit => ({ error, type, ...plus });
  if (/a déjà servi pour un autre geste/.test(raison))
    return dit('Votre premier envoi est bien passé, avec d’autres valeurs. Rechargez la page pour le voir.', {
      recharger: true,
    });
  if (/^Le montant a changé/.test(raison)) return dit(`Rien n’est fait. ${raison}`, { recharger: true });
  const deRole = status === 403 && (!raison || raison === MANQUE || /^Votre (rôle|compte)/.test(raison));
  const phraseDite = deRole ? `Ce geste revient ${REVIENT[geste] ?? 'à la finance'}.` : phrase(raison);
  const erreur = phraseDite || 'Le serveur a refusé, sans dire pourquoi. Rien n’a été fait.';
  if (geste !== 'payer_rendu') return dit(erreur);
  // En espèces, la somme sort de la caisse de qui note : elle revient à qui a donné ses billets.
  const note = especes(mode) ? 'elle note, et vous rend cette somme de sa caisse' : 'elle note, sans rien envoyer';
  // La personne a peut-être déjà les billets en main : c'est la première chose à lire.
  const suite = /est close/.test(raison)
    ? `Une autre personne, dont la caisse est ouverte, paie ; ou vous demain. Déjà remis ? Dites-le-lui : ${note}.`
    : status === 403
      ? `Déjà remis ? Dites-le à la personne qui paiera : ${note}.`
      : 'Déjà remis ? Dites-le tout de suite à votre responsable : cet argent n’est noté nulle part.';
  return dit(`Ne remettez pas d’argent. ${erreur} ${suite}`);
}
