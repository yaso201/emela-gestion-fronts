/* ============================================================
   @emela/shared — La scolarité, une année entière : changer de filière, un tiers qui paie, relancer, attester,
   compter la caisse d'un absent, préparer la grille d'après (MANDAT-G21, second lot).
   ------------------------------------------------------------
   Aucun montant n'est refait ici : ce qui s'affiche est ce que le serveur rend.
   ============================================================ */
import { method, writeMethod } from '../rh/client/frappe';
import type { CorpsScolarite } from './client';

const API = 'university_finance.api';
const TIERS = `${API}.fee_payer`;
const CHANGER = `${API}.fee_change`;
const GRILLE = `${API}.fee_tariff`;
const REFERENTIEL = `${API}.referential_sync`;
const plein = (p: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => Boolean(e[1])));

type Sommes = { due: number; paid: number; outstanding: number };
/** Une demande à deux personnes : qui, quand, et ce que ce compte-ci peut en faire. */
type Demande = {
  name: string;
  student_fee: string;
  student_id: string;
  student_name: string | null;
  academic_year: string;
  amount: number;
  status: 'À approuver' | 'Appliqué' | 'Retrait à approuver' | 'Défait' | 'Refusé';
  reason: string | null;
  document: string | null;
  new_fee: string | null;
  requested_by_name: string | null;
  requested_on: string | null;
  approved_by_name: string | null;
  applied_on: string | null;
  undo_requested_by_name: string | null;
  undone_by_name: string | null;
  undone_on: string | null;
  undo_reason: string | null;
  is_mine: boolean;
  can_decide: boolean;
  can_undo: boolean;
};

// ------------------------------------------------------------------ changer de filière

export type Changement = Demande & {
  stop_date: string;
  program: string;
  academic_level: string | null;
  new_program: string;
  new_level: string | null;
};
export type Destination = {
  program: string;
  program_name: string;
  academic_level: string | null;
  tuition_fee: number;
};
type Apres = Sommes & { old_due: number; credit: number };
export type DeuxColonnes = {
  fee_name: string;
  student_id: string;
  refusal: string | null;
  student_name: string | null;
  academic_year: string;
  program: string;
  academic_level: string | null;
  new_program: string;
  new_level: string | null;
  price_rule: 'ENTIER' | 'PRORATA';
  changed_on: string;
  /** Le prix de la nouvelle filière : c'est lui que la seconde personne confirme. */
  amount: number;
  before: Sommes & { credit: number };
  after: Apres;
  instalments: { due_date: string; amount: number; paid: number }[];
  third: { payer: string; payer_name: string; before: Sommes; after: Apres } | null;
  /** Ce qui ne suit pas, et se redemande. */
  lost: { name: string; kind: string; amount: number }[];
  lost_at_enrolment: string[];
  lost_promotion: number;
};
export const lireDestinations = (fee_name: string): Promise<Destination[]> =>
  method(`${CHANGER}.list_destinations`, { fee_name });
export const lireChangements = (student_id?: string): Promise<Changement[]> =>
  method(`${CHANGER}.list_changes`, plein({ student_id }));
export const voirChangement = (
  fee_name: string,
  program: string,
  academic_level?: string | null,
  changed_on?: string,
): Promise<DeuxColonnes> =>
  method(
    `${CHANGER}.preview_change`,
    plein({ fee_name, program, academic_level: academic_level ?? undefined, changed_on }),
  );

// ------------------------------------------------------------------ un tiers paie

export type Payeur = Sommes & {
  payer: string;
  payer_name: string;
  kind: 'État' | 'Entreprise' | 'ONG' | 'Parent';
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  tax_id: string | null;
  address: string | null;
  is_active: 0 | 1;
  late_amount: number;
  late_since: string | null;
  students: number;
  students_owing: number;
};
export type Part = {
  fee_name: string;
  covered_fee: string;
  student_id: string;
  student_name: string | null;
  program: string;
  academic_level: string | null;
  academic_year: string;
  fee_category: string;
  grand_total: number;
  paid: number;
  outstanding_amount: number;
  /** Ce que l'étudiant, lui, doit encore. */
  student_outstanding: number;
  late_since: string | null;
  late_amount: number;
  replaced_by: string | null;
};
export type Virement = {
  /** Rien, pour un versement d'avant la répartition. */
  transfer: string | null;
  amount: number;
  students: number;
  reference: string;
  payment_mode: string;
  received_on: string;
  payment_status: 'Confirmed' | 'Cancelled';
  is_unpaid: 0 | 1;
  cancellation_reason: string | null;
  is_seen: boolean;
  /** Un virement ou un mobile money que personne n'a encore retrouvé au relevé. Un chèque, lui, revient impayé ou pas. */
  to_see: boolean;
  by_other: boolean;
};
export type FichePayeur = Payeur & {
  can_write: boolean;
  shares: Part[];
  transfers: Virement[];
  credits: { credit_note: string; available: number; fee_name: string; student_name: string | null }[];
};
export type PriseEnCharge = Demande & {
  kind: 'Prise en charge' | "Part rendue à l'étudiant";
  payer: string;
  payer_name: string;
  due_date: string | null;
  part_of: string | null;
};
/** Ce qu'un tiers doit sur un frais, à côté de l'étudiant. */
export type Couvert = Sommes & { payer: string; payer_name: string; fee_name: string };
export type DeuxComptes = {
  before: Sommes;
  student: Sommes & { credit: number };
  third: { due: number };
};
export type Repartition = {
  lines: { fee_name: string; student_id: string; student_name: string | null; outstanding: number; amount: number }[];
  amount: number;
  /** Ce que personne ne doit : le virement dépasse le reste. */
  too_much: number;
};
export const lirePayeurs = (): Promise<Payeur[]> => method(`${TIERS}.list_payers`);
export const lirePayeur = (payer: string): Promise<FichePayeur> => method(`${TIERS}.read_payer`, { payer });
/** Celles d'un étudiant ; sans étudiant, celles qui attendent une seconde personne. */
export const lirePrisesEnCharge = (student_id?: string): Promise<PriseEnCharge[]> =>
  method(`${TIERS}.list_covers`, plein({ student_id }));
export const voirPriseEnCharge = (fee_name: string, payer: string, amount: string): Promise<DeuxComptes> =>
  method(`${TIERS}.preview_cover`, { fee_name, payer, amount });
export const proposerRepartition = (payer: string, amount: string): Promise<Repartition> =>
  method(`${TIERS}.propose_split`, { payer, amount });

// ------------------------------------------------------------------ relancer

export type Relance = {
  name: string;
  channel: string;
  moment: string;
  late_amount: number;
  sent_on: string;
  sent_by_name: string | null;
  answer: string | null;
};
export type Appel = {
  student_id: string;
  student_name: string | null;
  phone: string | null;
  program: string;
  since: string;
  days: number;
  late_amount: number;
  last: Relance | null;
  done_today: boolean;
};
export type ListeAppels = {
  rows: Appel[];
  count: number;
  late_total: number;
  without_phone: number;
  programs: { program: string; program_name: string }[];
  can_write: boolean;
  day: string;
};
export const lireAppels = (program?: string): Promise<ListeAppels> =>
  method(`${API}.fee_reminder.list_calls`, plein({ program }));
export const lireRelances = (student_id: string): Promise<Relance[]> =>
  method(`${API}.fee_reminder.list_reminders`, { student_id });

// ------------------------------------------------------------------ les documents

export type Papier = { format: string; filename: string; content: string };
const PAPIERS: Record<string, { quoi: string; cle: string }> = {
  attestation: { quoi: 'payment_attestation', cle: 'fee_name' },
  situation: { quoi: 'account_statement', cle: 'student_id' },
  facture: { quoi: 'payer_invoice', cle: 'payer' },
};
export const papierConnu = (quoi: unknown): quoi is string => typeof quoi === 'string' && Object.hasOwn(PAPIERS, quoi);
export const lirePapier = (quoi: string, de: string, annee?: string): Promise<Papier> =>
  method(
    `${API}.fee_documents.${PAPIERS[quoi].quoi}`,
    plein({ [PAPIERS[quoi].cle]: de, academic_year: quoi === 'facture' ? annee : undefined }),
  );

// ------------------------------------------------------------------ la grille d'après

export type LigneSuivante = {
  name: string;
  modified: string;
  program: string;
  academic_level: string | null;
  registration_fee: number;
  tuition_fee: number;
  is_active: 0 | 1;
  effective_from: string;
  priced_by_name: string | null;
  is_mine: boolean;
  before: { registration_fee?: number; tuition_fee?: number };
};
export type DatesSuivantes = {
  name: string;
  /** Rien : elles valent pour toutes les filières. */
  program: string | null;
  is_active: 0 | 1;
  written_by_name: string | null;
  is_mine: boolean;
  /** « 30@2027-11-15; 40@2028-01-31 ». */
  value: string;
  dates: { share: number; due_date: string }[];
};
export type GrilleSuivante = {
  academic_year: string;
  lines: LigneSuivante[];
  schedules: DatesSuivantes[];
  waiting: number;
  can_edit: boolean;
  can_activate: boolean;
};
export const lireGrilleSuivante = (academic_year: string): Promise<GrilleSuivante> =>
  method(`${GRILLE}.read_next_year`, { academic_year });

// ------------------------------------------------- les programmes posés ici, tant que le campus ne parle pas

export type ProgrammePose = {
  program: string;
  program_name: string;
  can_remove: boolean;
  /** Un étudiant y est facturé : deux personnes disent qu'il est le même que celui du campus. */
  needs_two: boolean;
  /** Ce qu'une première personne a dit, et qui. */
  same_as: string | null;
  asked_by_name: string | null;
  is_mine: boolean;
};
export type ProgrammesIci = {
  /** Le campus est branché : il envoie la liste, et rien ne s'y ajoute d'ici. */
  plugged: boolean;
  can_add: boolean;
  can_match: boolean;
  here: ProgrammePose[];
  /** Posés ici, et que le campus n'a pas dans sa liste. */
  strangers: string[];
  /** Ceux du campus, pour dire « c'est le même que… ». */
  known: { program: string; program_name: string }[];
};
export const lireProgrammesIci = (): Promise<ProgrammesIci> => method(`${REFERENTIEL}.programs_here`);

// ------------------------------------------------------------------ les gestes

type Reponse = Record<string, any>;
type Geste = { exige: (keyof CorpsScolarite)[]; faire: (c: CorpsScolarite) => Promise<Reponse> };
const entier = (v?: string): number => Number(v ?? 0);
const fichePayeur = (c: CorpsScolarite) => ({
  payer_name: c.nom,
  kind: c.genre,
  contact_name: c.contact ?? '',
  phone: c.telephone ?? '',
  email: c.courriel ?? '',
  tax_id: c.ifu ?? '',
  address: c.adresse ?? '',
});

export const GESTES_ANNEE: Record<string, Geste> = {
  demander_changement: {
    exige: ['frais', 'programme', 'debut', 'motif', 'piece', 'cle'],
    faire: (c) =>
      writeMethod(`${CHANGER}.request_change`, {
        fee_name: c.frais,
        program: c.programme,
        academic_level: c.niveau,
        changed_on: c.debut,
        reason: c.motif,
        document: c.piece,
        request_key: c.cle,
      }),
  },
  confirmer_changement: {
    exige: ['demande', 'statut'],
    // Le prix et le statut qu'elle a lus : s'ils ont bougé depuis, le serveur le dit, et rien ne change.
    faire: (c) => writeMethod(`${CHANGER}.confirm_change`, { name: c.demande, amount: c.lu, seen: c.statut }),
  },
  defaire_changement: {
    exige: ['demande', 'motif'],
    faire: (c) => writeMethod(`${CHANGER}.undo_change`, { name: c.demande, reason: c.motif }),
  },
  ajouter_payeur: {
    exige: ['nom', 'genre'],
    faire: (c) => writeMethod(`${TIERS}.save_payer`, fichePayeur(c)),
  },
  corriger_payeur: {
    exige: ['payeur', 'nom', 'genre'],
    faire: (c) =>
      writeMethod(`${TIERS}.save_payer`, { payer: c.payeur, ...fichePayeur(c), is_active: c.sans_suite ? 0 : 1 }),
  },
  demander_prise: {
    exige: ['frais', 'payeur', 'montant', 'motif', 'piece', 'cle'],
    faire: (c) =>
      writeMethod(`${TIERS}.request_cover`, {
        fee_name: c.frais,
        payer: c.payeur,
        amount: entier(c.montant),
        reason: c.motif,
        document: c.piece,
        request_key: c.cle,
      }),
  },
  confirmer_prise: {
    exige: ['demande', 'statut'],
    faire: (c) => writeMethod(`${TIERS}.confirm_cover`, { name: c.demande, seen: c.statut }),
  },
  defaire_prise: {
    exige: ['demande', 'motif'],
    faire: (c) => writeMethod(`${TIERS}.undo_cover`, { name: c.demande, reason: c.motif }),
  },
  refuser_demande: {
    exige: ['demande', 'statut', 'motif'],
    faire: (c) =>
      writeMethod(`${API}.fee_adjustments.refuse_adjustment`, {
        name: c.demande,
        reason: c.motif,
        seen: c.statut,
      }),
  },
  rendre_part: {
    exige: ['frais', 'montant', 'motif', 'piece', 'cle'],
    faire: (c) =>
      writeMethod(`${TIERS}.return_share`, {
        fee_name: c.frais,
        amount: entier(c.montant),
        reason: c.motif,
        document: c.piece,
        request_key: c.cle,
      }),
  },
  defaire_part: {
    exige: ['demande', 'motif'],
    faire: (c) => writeMethod(`${TIERS}.undo_return`, { name: c.demande, reason: c.motif }),
  },
  enregistrer_virement: {
    exige: ['payeur', 'montant', 'mode', 'reference', 'jour', 'parts', 'cle'],
    faire: (c) =>
      writeMethod(`${TIERS}.record_transfer`, {
        payer: c.payeur,
        amount: entier(c.montant),
        payment_mode: c.mode,
        reference: c.reference,
        received_on: c.jour,
        lines: Object.entries(c.parts!).map(([fee_name, amount]) => ({ fee_name, amount: Number(amount) })),
        request_key: c.cle,
      }),
  },
  annuler_virement: {
    exige: ['virement', 'cause', 'motif'],
    faire: (c) =>
      writeMethod(`${TIERS}.cancel_transfer`, {
        transfer: c.virement,
        reason: c.motif,
        unpaid: c.cause === 'impaye' ? 1 : 0,
      }),
  },
  voir_virement: {
    exige: ['virement', 'piece'],
    faire: (c) => writeMethod(`${TIERS}.see_transfer`, { transfer: c.virement, proof_reference: c.piece }),
  },
  noter_appel: {
    exige: ['matricule', 'motif'],
    faire: (c) => writeMethod(`${API}.fee_reminder.note_call`, { student_id: c.matricule, answer: c.motif }),
  },
  compter_absent: {
    exige: ['caissier', 'mode', 'montant', 'jour', 'absence'],
    faire: (c) =>
      writeMethod(`${API}.cash_desk.count_absent_cash`, {
        cashier: c.caissier,
        payment_mode: c.mode,
        counted_amount: entier(c.montant),
        day: c.jour,
        reason: c.absence,
        difference_reason: c.motif,
      }),
  },
  preparer_annee: {
    exige: ['annee', 'debut'],
    faire: (c) =>
      writeMethod(`${GRILLE}.prepare_next_year`, {
        from_year: c.annee,
        effective_from: c.debut,
        tuition_increase: c.hausse ?? 0,
        registration_increase: c.hausse_droits ?? 0,
      }),
  },
  ajouter_programme: {
    exige: ['programme', 'nom'],
    faire: (c) => writeMethod(`${REFERENTIEL}.add_program`, { program: c.programme, program_name: c.nom }),
  },
  retirer_programme: {
    exige: ['programme'],
    faire: (c) => writeMethod(`${REFERENTIEL}.remove_program`, { program: c.programme }),
  },
  rapprocher_programme: {
    exige: ['programme', 'campus'],
    faire: (c) => writeMethod(`${REFERENTIEL}.match_program`, { program: c.programme, campus_program: c.campus }),
  },
  retirer_rapprochement: {
    exige: ['programme'],
    faire: (c) => writeMethod(`${REFERENTIEL}.drop_match`, { program: c.programme }),
  },
  poser_dates: {
    exige: ['annee', 'dates'],
    faire: (c) => writeMethod(`${GRILLE}.propose_schedule`, { academic_year: c.annee, value: c.dates }),
  },
  corriger_dates: {
    exige: ['demande', 'dates'],
    faire: (c) => writeMethod(`${GRILLE}.correct_schedule`, { name: c.demande, value: c.dates }),
  },
  activer_annee: {
    exige: ['annee', 'lu'],
    faire: (c) => writeMethod(`${GRILLE}.activate_next_year`, { academic_year: c.annee, lines_seen: entier(c.lu) }),
  },
};
