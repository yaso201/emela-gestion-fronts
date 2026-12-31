/* ============================================================
   @emela/shared — La scolarité : les appels au serveur.
   ------------------------------------------------------------
   Contrats : corpus, gestion/G06/CONTRAT-API-SCOLARITE.md, et gestion/G16/PLAN.md §5 pour les lectures.
   Aucun montant n'est refait ici : ce qui s'affiche est ce que le serveur rend.
   ============================================================ */
import { method, resourceCreate, resourceUpdate, writeMethod } from '../rh/client/frappe';

const API = 'university_finance.api';
const LIRE = `${API}.scolarite_lecture`;
const GUICHET = `${API}.cash_desk`;

/** Une page de vingt lignes, et combien il y en a en tout. */
export type Page<L> = { count: number; page: number; pages: number; rows: L[] };
const propre = (p: Record<string, string | number | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(p).flatMap(([cle, v]) => (v ? [[cle, String(v)]] : [])));

export type Etudiant = {
  student_id: string;
  /** Vide : la personne n'est pas encore identifiée. */
  student_name: string | null;
  phone: string | null;
  program: string;
  academic_level: string | null;
  academic_year: string;
};
export const chercherEtudiants = (query: string, page = 1): Promise<Page<Etudiant>> =>
  method(`${LIRE}.search_students`, propre({ query, page }));

// ------------------------------------------------------------------ le compte

export type StatutFrais = 'NFA' | 'DU' | 'PPY' | 'PYD' | 'RET' | 'ANN' | 'SOL';
export type Echeance = {
  installment_number: number;
  due_date: string;
  amount: number;
  paid_amount: number;
  status: 'A payer' | 'Payee' | 'En retard' | 'Annulee';
};
export type Versement = {
  name: string;
  amount: number;
  overpaid_amount: number;
  payment_mode: string;
  reference: string;
  received_on: string;
  payment_status: 'Pending' | 'Confirmed' | 'Cancelled';
  receipt_number: string | null;
  proof_status: string | null;
  accounting_status: string | null;
  accounting_error: string | null;
  confirmed_by: string | null;
  cancelled_by: string | null;
  cancelled_on: string | null;
  cancellation_reason: string | null;
  is_unpaid: 0 | 1;
  can_confirm: boolean;
  can_cancel: boolean;
  /** Il s'annule, mais par un autre compte que celui-ci. */
  cancel_by_other: boolean;
  /** L'avoir né de ce versement a servi. */
  credit_used: boolean;
  can_be_unpaid: boolean;
  /** Repris de l'admission, et toujours confirmé là-bas : il s'annule chez elle. */
  from_admission: boolean;
};
export type Avoir = {
  name: string;
  credit_amount: number;
  /** Ce qu'il en reste. */
  available: number;
  taken_back: number;
  credit_type: 'avoir' | 'refund';
  reason: string | null;
  status: string;
};
export type Ajustement = {
  name: string;
  kind: string;
  amount: number;
  status: string;
  reason: string | null;
  applied_on: string | null;
};
export type Frais = {
  name: string;
  fee_category: string;
  program: string;
  academic_level: string | null;
  academic_year: string;
  grand_total: number;
  paid_amount: number;
  outstanding_amount: number;
  /** Rendu à l'étudiant sur un versement revenu impayé : compté en plus dans le reste. */
  unpaid_extra: number;
  financial_status: StatutFrais;
  can_pay: boolean;
  instalments: Echeance[];
  payments: Versement[];
  credit_notes: Avoir[];
  adjustments: Ajustement[];
};
export type Compte = {
  student_id: string;
  student_name: string | null;
  phone: string | null;
  /** Le compte connecté : la caisse où l'argent entrerait. */
  cashier: string;
  payment_modes: string[];
  /** Les caisses de ce compte closes aujourd'hui : plus rien n'y entre. */
  closed_modes: string[];
  fees: Frais[];
};
export const lireCompte = (student_id: string): Promise<Compte> => method(`${LIRE}.read_account`, { student_id });
export const lireRecu = (payment_name: string): Promise<{ html: string; receipt_number: string }> =>
  method(`${API}.payment_receipt.get_payment_receipt_html`, { payment_name });

// ------------------------------------------------------------------ la caisse

export type LigneCaisse = {
  name: string;
  at: string;
  kind: 'Reçu' | 'Annulé' | 'Reçu d’un autre jour, annulé' | 'Remboursé' | 'Remboursement revenu' | string;
  student_id: string;
  student_name: string | null;
  receipt_number: string | null;
  reference: string | null;
  /** Ce que la ligne pèse dans la caisse, avec son signe. */
  amount: number;
  /** Ce qui est écrit sur le reçu. */
  receipt_amount: number;
};
export type Arrete = {
  name: string;
  status: 'Ouvert' | 'Clos';
  counted_amount: number;
  difference: number;
  is_counted: 0 | 1;
  difference_reason: string | null;
  counted_by: string | null;
  closed_by: string | null;
  /** Un versement est passé depuis le compte. */
  is_stale: boolean;
};
export type ModeCaisse = {
  payment_mode: string;
  receipts: number;
  expected: number;
  closing: Arrete | null;
  lines: LigneCaisse[];
  can_count: boolean;
  can_close: boolean;
  close_by_other: boolean;
  /** Un écart sans motif : personne ne peut la clore. */
  needs_reason: boolean;
};
export type Caisse = {
  cashier: string;
  cashier_name: string;
  day: string;
  is_mine: boolean;
  is_today: boolean;
  modes: ModeCaisse[];
  other_cashiers: { cashier: string; cashier_name: string; to_count: number; to_close: number; closed: number }[];
};
export const lireCaisse = (day?: string, cashier?: string): Promise<Caisse> =>
  method(`${LIRE}.read_cash_day`, propre({ day, cashier }));
export type CaisseOuverte = {
  cashier: string;
  cashier_name: string;
  day: string;
  payment_mode: string;
  receipts: number;
  total: number;
};
export const lireCaissesOuvertes = (page = 1): Promise<Page<CaisseOuverte>> =>
  method(`${LIRE}.read_open_cash`, propre({ page }));

// ------------------------------------------------------------------ à traiter, les retards

export type SorteTache = 'invalide' | 'ecriture' | 'non_impute' | 'inscription' | 'acompte' | 'prix';
export type Tache = {
  kind: SorteTache;
  name: string;
  since: string;
  student_id: string | null;
  student_name: string | null;
  amount?: number | null;
  grid_price?: number | null;
  doctype?: string;
  cause?: string | null;
  program?: string | null;
  academic_year?: string | null;
  payment_mode?: string;
  needs_manager?: boolean;
  /** L'écriture a été défaite en comptabilité : elle ne se repasse pas. */
  is_undone?: boolean;
  can_act: boolean;
};
export const lireTaches = (
  page = 1,
): Promise<Page<Tache> & { counts: Record<SorteTache, number>; can_replay_all: boolean }> =>
  method(`${LIRE}.list_to_do`, propre({ page }));

export type Retard = {
  fee_name: string;
  student_id: string;
  student_name: string | null;
  program: string;
  academic_level: string | null;
  academic_year: string;
  fee_category: string;
  since: string;
  days: number;
  late_amount: number;
  outstanding_amount: number;
  instalments: {
    installment_number: number;
    due_date: string;
    amount: number;
    paid_amount: number;
    late_amount: number;
  }[];
};
export type Programme = { program: string; program_name: string };
export type Retards = Page<Retard> & {
  students: number;
  late_total: number;
  programs: Programme[];
  due_dates: string[];
};
export const lireRetards = (f: { program?: string; due_date?: string; page?: number }): Promise<Retards> =>
  method(`${LIRE}.list_overdue`, propre(f));

// ------------------------------------------------------------------ la grille

export type Tarif = Programme & {
  name: string;
  /** L'instant de la dernière écriture : une fiche changée depuis ne s'écrase pas. */
  modified: string;
  academic_level: string | null;
  registration_fee: number;
  no_registration_fee: 0 | 1;
  tuition_fee: number;
  is_active: 0 | 1;
  effective_from: string;
  effective_to: string | null;
  notes: string | null;
  state: 'inactive' | 'coming' | 'in_force' | 'ended';
  instalments: { amount: number; due_date: string }[];
  schedule_error?: string;
};
export type Grille = Page<Tarif> & {
  academic_year: string | null;
  years: string[];
  can_edit: boolean;
  missing_programs: Programme[];
};
export const lireGrille = (academic_year?: string, page = 1): Promise<Grille> =>
  method(`${LIRE}.list_tariffs`, propre({ academic_year, page }));

export type FraisMalPrice = {
  fee_name: string;
  student_id: string;
  student_name: string | null;
  program: string;
  academic_level: string | null;
  fee_category: string;
  billed_price: number | null;
  grid_price: number | null;
  grid_error: string | null;
  deposit: number;
  blocked: 'payment' | 'paid' | 'no_price' | 'no_fee' | null;
};
export const lireMauvaisPrix = (
  academic_year: string,
  page = 1,
): Promise<Page<FraisMalPrice> & { academic_year: string; can_rebill: boolean }> =>
  method(`${LIRE}.list_mispriced_fees`, propre({ academic_year, page }));

// ------------------------------------------------------------------ les gestes

export type CorpsScolarite = {
  /** L'étudiant et le caissier que la page montrait. */
  matricule?: string;
  caissier?: string;
  frais?: string;
  liste?: string[];
  montant?: string;
  mode?: string;
  reference?: string;
  versement?: string;
  motif?: string;
  /** Pourquoi on annule un versement : d'elle dépend si de l'argent se rend. */
  cause?: string;
  /** La personne a lu à qui le paiement va être rattaché. */
  vu?: boolean;
  jour?: string;
  arrete?: string;
  piece?: string;
  demande?: string;
  niveau?: string;
  paiement?: string;
  annee?: string;
  debut?: string;
  fin?: string;
  tarif?: string;
  lu?: string;
  programme?: string;
  droits?: string;
  sans_droits?: boolean;
  scolarite?: string;
  acompte?: string;
};
/** Ce qui s'est passé, écrit en tête du motif. */
export const CAUSES: Record<string, string> = {
  erreur: 'Saisi par erreur ou deux fois',
  rendu: 'L’étudiant reprend son argent',
  impaye: 'Revenu impayé',
};
type Reponse = Record<string, any>;
type Geste = { exige: (keyof CorpsScolarite)[]; faire: (c: CorpsScolarite) => Promise<Reponse> };

const GESTES: Record<string, Geste> = {
  encaisser: {
    exige: ['frais', 'montant', 'mode', 'reference'],
    faire: (c) =>
      writeMethod(`${GUICHET}.record_payment`, {
        fee_name: c.frais,
        amount: Number(c.montant),
        payment_mode: c.mode,
        reference: c.reference,
      }),
  },
  confirmer: {
    exige: ['versement'],
    faire: (c) => writeMethod(`${GUICHET}.confirm_payment`, { payment_name: c.versement }),
  },
  annuler_versement: {
    exige: ['versement', 'cause', 'motif'],
    faire: (c) =>
      writeMethod(`${GUICHET}.cancel_payment`, {
        payment_name: c.versement,
        reason: `${CAUSES[c.cause!]} : ${c.motif}`,
        unpaid: c.cause === 'impaye' ? 1 : 0,
      }),
  },
  compter: {
    exige: ['mode', 'montant', 'jour'],
    faire: (c) =>
      writeMethod(`${GUICHET}.count_cash`, {
        payment_mode: c.mode,
        counted_amount: Number(c.montant),
        day: c.jour,
        difference_reason: c.motif,
      }),
  },
  clore: { exige: ['arrete'], faire: (c) => writeMethod(`${GUICHET}.close_cash`, { closing_name: c.arrete }) },
  rejouer_ecriture: {
    exige: ['versement'],
    faire: (c) => writeMethod(`${API}.accounting_bridge.replay_failed_entries`, { payment_name: c.versement }),
  },
  rejouer_ecritures: {
    exige: [],
    faire: () => writeMethod(`${API}.accounting_bridge.replay_failed_entries`, {}),
  },
  pointer: {
    exige: ['versement', 'piece'],
    faire: (c) => writeMethod(`${GUICHET}.check_deposit`, { payment_name: c.versement, proof_reference: c.piece }),
  },
  rejouer_inscription: {
    exige: ['demande'],
    faire: (c) =>
      writeMethod(`${API}.student_fees.replay_refused_enrolment`, { log_name: c.demande, academic_level: c.niveau }),
  },
  imputer: {
    exige: ['paiement', 'frais'],
    faire: (c) =>
      writeMethod(`${API}.applicant_fees.attach_admission_payment`, {
        admission_payment: c.paiement,
        fee_name: c.frais,
      }),
  },
  preremplir: {
    exige: ['annee', 'debut'],
    faire: (c) => writeMethod(`${API}.fee_tariff.prefill_tariffs`, { academic_year: c.annee, effective_from: c.debut }),
  },
  ajouter_tarif: {
    exige: ['programme', 'annee', 'debut', 'scolarite'],
    faire: (c) =>
      resourceCreate('Fee Tariff', {
        program: c.programme,
        academic_level: c.niveau ?? '',
        academic_year: c.annee,
        is_active: 0,
        ...prix(c),
      }),
  },
  corriger_tarif: {
    exige: ['tarif', 'lu', 'debut', 'scolarite'],
    faire: (c) => resourceUpdate('Fee Tariff', c.tarif!, { modified: c.lu, ...prix(c) }),
  },
  activer_tarif: {
    exige: ['tarif', 'lu'],
    faire: (c) => resourceUpdate('Fee Tariff', c.tarif!, { modified: c.lu, is_active: 1 }),
  },
  retirer_tarif: {
    exige: ['tarif', 'lu'],
    faire: (c) => resourceUpdate('Fee Tariff', c.tarif!, { modified: c.lu, is_active: 0 }),
  },
  refacturer: {
    exige: ['liste', 'motif'],
    faire: (c) =>
      writeMethod(`${API}.student_fees.rebill_fees`, {
        fee_names: c.liste,
        reason: c.motif,
        keep_deposit: c.acompte,
      }),
  },
};
const prix = (c: CorpsScolarite) => ({
  effective_from: c.debut,
  effective_to: c.fin ?? null,
  registration_fee: Number(c.droits ?? 0), // un montant et la case cochée se contredisent : le serveur le dit
  no_registration_fee: c.sans_droits ? 1 : 0,
  tuition_fee: Number(c.scolarite),
});

const rempli = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : Boolean(v));
export const gesteScolariteComplet = (geste: unknown, corps: CorpsScolarite): geste is string =>
  typeof geste === 'string' &&
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste].exige.every((cle) => rempli(corps[cle])) &&
  (!corps.cause || Object.hasOwn(CAUSES, corps.cause));
export const faireGesteScolarite = (geste: string, corps: CorpsScolarite): Promise<Reponse> =>
  GESTES[geste].faire(corps);

/** Ce que la page montrait n'est plus vrai. Un envoi rejoué, lui, passe : le serveur rend le premier résultat. */
export async function pageDepassee(
  geste: string,
  c: CorpsScolarite,
): Promise<false | 'compte' | 'caisse' | 'caissier'> {
  if (geste === 'encaisser' && c.matricule) {
    const { fees, cashier } = await lireCompte(c.matricule);
    // Un autre s'est connecté dans un autre onglet : l'argent entrerait dans sa caisse à lui.
    if (c.caissier && cashier !== c.caissier) return 'caissier';
    const frais = fees.find((f) => f.name === c.frais);
    if (!frais || frais.payments.some((p) => p.reference === c.reference && p.payment_status !== 'Cancelled'))
      return !frais && 'compte';
    return String(frais.outstanding_amount) !== c.lu && 'compte';
  }
  if (geste === 'compter' && c.caissier && c.jour) {
    const { cashier } = await lireCaisse(c.jour);
    return cashier !== c.caissier && 'caissier';
  }
  if (geste === 'clore' && c.caissier && c.jour) {
    const { modes } = await lireCaisse(c.jour, c.caissier);
    const mode = modes.find((m) => m.closing?.name === c.arrete);
    return (!mode || repereCaisse(mode) !== c.lu) && 'caisse';
  }
  return false;
}
/** Ce que la personne a lu avant de clore : le total des reçus, et ce qui a été compté. */
export const repereCaisse = (m: ModeCaisse): string => `${m.expected}|${m.closing?.counted_amount ?? ''}`;
