/* ============================================================
   @emela/shared — Le paiement en ligne, vu par la finance (MANDAT-G23).
   ------------------------------------------------------------
   Aucun montant n'est refait ici : ce qui s'affiche est ce que le serveur
   rend. Éteint, le serveur dit « introuvable », et nos pages aussi.
   ============================================================ */
import { method, writeMethod } from '../rh/client/frappe';
import { RefusServeur } from '../erreurs';

const API = 'university_finance.api.online_payment';

export type Paiement = {
  name: string;
  status: 'En route' | 'Payé' | 'À part' | 'Non abouti' | 'Repris par le prestataire';
  who: string | null;
  student_id: string | null;
  payer: string | null;
  student_fee: string | null;
  fee_label: string | null;
  /** Ce qu'il a voulu payer, sans les frais du prestataire. */
  amount: number;
  total_amount: number;
  service_fee: number;
  provider_id: string | null;
  provider_amount: number;
  provider_currency: string | null;
  /** Ce qui nous en revient, en francs, avant sa commission. Zéro : pas encore connu. */
  due_amount: number;
  commission: number;
  commission_known: 0 | 1;
  paid_on: string | null;
  creation: string;
  check_note: string | null;
  warning: string | null;
  receipt_number: string | null;
  posted_on: string | null;
  payout: string | null;
  /** Le virement où une personne l'a lu, et qu'une autre doit confirmer. */
  asked_payout: string | null;
  aside_cause: string | null;
  aside_note: string | null;
  aside_amount: number;
  aside_error: string | null;
  service_error: string | null;
  proposed_fee: string | null;
  proposed_label: string | null;
  /** Rendu en partie, ou dans une autre monnaie : ce qu'une personne dit qu'il nous en revient. */
  proposed_amount: number;
  proposed_by: string | null;
  proposed_by_me: boolean;
  proposed_reason: string | null;
  /** Pour l'argent à part : se compte-t-il ici, est-il repris, ou faut-il d'abord dire ce qui nous en revient. */
  can_attach?: boolean;
  can_take_back?: boolean;
  can_say_due?: boolean;
  /** Les frais de cette personne où il peut se compter. */
  fees?: { fee: string; label: string; remaining: number; of_payer: boolean }[];
};
export type VirementPrestataire = {
  name: string;
  reference: string;
  received_on: string;
  status: 'À confirmer' | 'Pointé' | 'Annulé';
  net_amount: number;
  gross_amount: number;
  commission_amount: number;
  gap: number;
  gap_outcome: string | null;
  gap_reason: string | null;
  cancellation_reason: string | null;
  payments: number;
  matched_by: string | null;
  is_mine: boolean;
  needs_direction: boolean;
  to_explain: boolean;
  can_settle: boolean;
  can_cancel: boolean;
  /** Lu à l'œil par une autre personne : rien n'est écrit en banque avant. */
  can_confirm: boolean;
};
export type LigneReleve = {
  name: string;
  date: string;
  deposit: number;
  description: string | null;
  reference_number: string | null;
};
export type EnLigne = {
  state: 'ALLUME' | 'FERME';
  lacks: string[];
  day: string;
  of_day: Paiement[];
  aside: Paiement[];
  warned: Paiement[];
  running: Paiement[];
  owed: Paiement[];
  day_total: number;
  aside_total: number;
  owed_total: number;
  owed_net: number;
  owed_commission: number;
  owed_unknown: number;
  /** Combien la page n'en montre pas : les sommes, elles, les comptent. */
  owed_hidden: number;
  ledger_gap: number;
  payouts: VirementPrestataire[];
  statement_lines: LigneReleve[];
  can_write: boolean;
  can_close: boolean;
};

/** Le paiement en ligne est-il montré, et prend-il de nouveaux paiements ? Éteint ou muet : non, et aucune page n'en parle. */
export const lireInterrupteur = (): Promise<{ montre: boolean; prend: boolean }> =>
  method<{ takes: boolean }>(`${API}.read_switch`).then(
    (r) => ({ montre: true, prend: r.takes }),
    () => ({ montre: false, prend: false }),
  );
/** `null` : il est éteint. */
export const lireEnLigne = (jour: string): Promise<EnLigne | null> =>
  method<EnLigne>(`${API}.read_online_payments`, jour ? { day: jour } : {}).catch((e) => {
    if (e instanceof RefusServeur && e.status === 404) return null;
    throw e;
  });

export type CorpsEnLigne = {
  paiement?: string;
  frais?: string;
  motif?: string;
  paiements?: string[];
  ligne?: string;
  reference?: string;
  jour?: string;
  montant?: string;
  virement?: string;
  issue?: string;
  matricule?: string;
};
type Geste = { exige: (keyof CorpsEnLigne)[]; faire: (c: CorpsEnLigne) => Promise<any> };
const GESTES: Record<string, Geste> = {
  rattacher: {
    exige: ['paiement', 'frais'],
    faire: (c) => writeMethod(`${API}.attach`, { payment: c.paiement, student_fee: c.frais, reason: c.motif }),
  },
  dire_du: {
    exige: ['paiement', 'montant'],
    faire: (c) => writeMethod(`${API}.say_due`, { payment: c.paiement, francs: c.montant, reason: c.motif }),
  },
  reprendre: { exige: ['paiement'], faire: (c) => writeMethod(`${API}.take_back`, { payment: c.paiement }) },
  redemander: { exige: ['paiement'], faire: (c) => writeMethod(`${API}.look_again`, { payment: c.paiement }) },
  pointer: {
    exige: ['paiements'],
    faire: (c) =>
      writeMethod(`${API}.match_payout`, {
        payments: c.paiements,
        ...(c.ligne
          ? { bank_transaction: c.ligne, reference: c.reference }
          : { reference: c.reference, received_on: c.jour, net_amount: Number(c.montant) }),
      }),
  },
  confirmer_virement: {
    exige: ['virement'],
    faire: (c) => writeMethod(`${API}.confirm_payout`, { payout: c.virement }),
  },
  expliquer: {
    exige: ['virement', 'issue', 'motif'],
    faire: (c) => writeMethod(`${API}.settle_payout_gap`, { payout: c.virement, outcome: c.issue, reason: c.motif }),
  },
  annuler_virement: {
    exige: ['virement', 'motif'],
    faire: (c) => writeMethod(`${API}.cancel_payout`, { payout: c.virement, reason: c.motif }),
  },
  couper: {
    exige: ['matricule'],
    // Un payeur porte un numéro à lui : le même champ sert aux deux.
    faire: (c) =>
      writeMethod(
        `${API}.cut_links`,
        /^PAY-\d+$/i.test(c.matricule!) ? { payer: c.matricule } : { student_id: c.matricule },
      ),
  },
  fermer: { exige: [], faire: () => writeMethod(`${API}.close_payments`, {}) },
};
const rempli = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : Boolean(v));
export const gesteEnLigneComplet = (geste: string, c: CorpsEnLigne): boolean =>
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste].exige.every((cle) => rempli(c[cle])) &&
  (geste !== 'pointer' || rempli(c.ligne) || Boolean(c.reference && c.jour && c.montant));
export const faireGesteEnLigne = (geste: string, c: CorpsEnLigne): Promise<any> => GESTES[geste].faire(c);

/** Un lien neuf, à copier. Le serveur n'en garde que l'empreinte : on ne le relira pas. */
export const creerLien = (qui: { matricule?: string; payeur?: string }): Promise<{ url: string; expires_on: string }> =>
  writeMethod(`${API}.create_link`, qui.payeur ? { payer: qui.payeur } : { student_id: qui.matricule });
