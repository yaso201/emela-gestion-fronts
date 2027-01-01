/* ============================================================
   @emela/shared — La scolarité : les appels au serveur.
   ------------------------------------------------------------
   Contrats : corpus, gestion/G06/CONTRAT-API-SCOLARITE.md, et gestion/G16/PLAN.md §5 pour les lectures.
   Aucun montant n'est refait ici : ce qui s'affiche est ce que le serveur rend.
   ============================================================ */
import { fiche, method, resourceCreate, resourceUpdate, writeMethod } from '../rh/client/frappe';
import { GESTES_ANNEE } from './annee';
import type { Couvert } from './annee';
import { CAISSE_CHANGEE, CAISSIER_CHANGE, COMPTE_CHANGE, dejaAnnule, DEJA_CONFIRME, PRIX_CHANGE } from './textes';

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
  /** Seulement s'il en est un autre du même nom. */
  date_of_birth: string | null;
  program: string;
  academic_level: string | null;
  academic_year: string;
};
/** Un nom, un téléphone : dans le corps, jamais dans une adresse que les serveurs notent. */
export const chercherEtudiants = (query: string, page = 1): Promise<Page<Etudiant>> =>
  writeMethod(`${LIRE}.search_students`, { query, page });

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
  cancelled_by_me: boolean;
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
  /** Repris de l'admission, qui l'a retiré depuis : il s'annule ici, et rien ne se rend. */
  was_admission: boolean;
  /** Au compte du mauvais étudiant : ce compte-ci peut l'en détacher. */
  can_detach: boolean;
  /** Repris de l'ancien suivi : ni écriture, ni caisse. */
  is_taken_over: 0 | 1;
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
  is_taken_over: 0 | 1;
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
  is_taken_over: 0 | 1;
  /** Il a changé de filière : ce frais-là est remplacé, ou en remplace un autre. */
  replaced_by: string | null;
  replaces: string | null;
  /** Ce qu'un tiers paie à côté, sur la même scolarité. */
  covered_by: Couvert | null;
  instalments: Echeance[];
  payments: Versement[];
  credit_notes: Avoir[];
  adjustments: Ajustement[];
};
export type Identite = {
  is_named: boolean;
  /** Dit par le campus ou l'admission : il ne se corrige pas d'ici. */
  is_confirmed: boolean;
  first_name: string | null;
  last_name: string | null;
  date_of_birth: string | null;
  source: string | null;
  document: string | null;
  written_by: string | null;
  written_on: string | null;
  /** Ce que le campus dit d'autre que nous. */
  gap: string | null;
  can_name: boolean;
  documents: string[];
  same_name: { student_id: string | null; date_of_birth: string | null; program: string | null }[];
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
  identity: Identite;
  /** Le solde que le campus a reçu en dernier. Rien n'est encore parti pour lui : rien. */
  campus: { amount: number | null; on: string | null; is_current: boolean } | null;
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
  /** Rien : l'argent est passé hors guichet, `is_move`. La ligne dit la sorte, jamais un bénéficiaire. */
  student_id: string | null;
  is_move?: true;
  /** Qui a écrit ce mouvement. */
  by?: string;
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
  /** Comptée par un responsable, parce que son caissier n'est pas là. */
  absence_reason: string | null;
  /** Le compte d'avant, quand une autre personne a recompté. */
  former?: { amount: number; by: string | null } | null;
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
  /** La caisse d'un autre, qui n'est pas là pour la compter. */
  can_count_absent: boolean;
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
  /** Ses écarts d'un mois, pour qui clôt et pour la direction ; rien sur sa propre caisse. */
  recent_gaps: { days: number; count: number; missing: number; extra: number } | null;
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

// ------------------------------------------------------------------ la banque

export type CaisseClose = {
  name: string;
  cashier_name: string;
  day: string;
  payment_mode: string;
  /** Rien, pour qui doit encore lire le relevé. */
  amount: number | null;
};
export type Remise = {
  name: string;
  reference: string;
  payment_mode: string;
  /** Rien, pour qui peut encore le lire au relevé. */
  amount: number | null;
  credited_amount: number;
  gap: number;
  /** Lu d'abord, s'il n'était pas la somme des caisses. */
  first_reading: number | null;
  first_read_by_name: string | null;
  deposited_on: string;
  deposited_by_name: string;
  closings: CaisseClose[];
  can_confirm: boolean;
  can_withdraw: boolean;
  can_settle: boolean;
  /** Au-dessus du seuil : seule la direction le dit perdu. `is_for_me` : ce compte est à elle. */
  needs_direction: boolean;
  is_for_me: boolean;
};
export type RemiseRetiree = {
  reference: string;
  payment_mode: string;
  amount: number;
  deposited_on: string;
  deposited_by_name: string;
  withdrawn_on: string;
  withdrawn_by_name: string;
  reason: string;
};
export type Banque = {
  to_deposit: CaisseClose[];
  to_confirm: Remise[];
  gaps: Remise[];
  withdrawn: RemiseRetiree[];
  can_deposit: boolean;
};
export const lireBanque = (): Promise<Banque> => method(`${API}.bank_deposit.read_bank_deposits`);

// ------------------------------------------------------------------ les étudiants repris, les inscrits

export type Repris = {
  student_id: string;
  student_name: string | null;
  due: number;
  outstanding: number;
  is_checked: boolean;
  can_check: boolean;
  is_importer: boolean;
  /** Le campus ne sait encore rien de lui. */
  is_held: boolean;
  can_announce: boolean;
  can_ask_removal: boolean;
  /** Son retrait de la reprise est demandé : une autre personne le confirme. */
  removal: { asked_by_name: string; reason: string; is_mine: boolean; can_confirm: boolean; can_drop: boolean } | null;
};
export type FinReprise = {
  state: 'open' | 'ending' | 'ended' | 'reopening';
  asked_by_name: string | null;
  asked_on: string | null;
  confirmed_by_name: string | null;
  confirmed_on: string | null;
  is_mine: boolean;
  can_change: boolean;
};
type Reprise = {
  left: number;
  /** Ni relus, ou pas encore annoncés au campus : ce que « Terminée » laisserait derrière elle. */
  unfinished: number;
  open: number;
  total: number;
  can_check: boolean;
  end: FinReprise;
};
export type ListeRepris = Page<Repris> & Reprise;
const PAR_PAGE = 20;
/** Les étudiants repris de l'ancien suivi ; seulement ceux qui attendent quelqu'un, sauf `tous`. */
export async function lireRepris(tous: boolean, page = 1): Promise<ListeRepris> {
  const lu: Reprise & { rows: Repris[] } = await method(`${API}.takeover.list_taken_over`, {
    only_unchecked: tous ? '0' : '1',
    start: String((page - 1) * PAR_PAGE),
    page_length: String(PAR_PAGE),
  });
  const count = tous ? lu.total : lu.open;
  const pages = Math.max(Math.ceil(count / PAR_PAGE), 1);
  // Le dernier compte de la dernière page vient d'être relu : elle n'existe plus, et les autres attendent toujours.
  if (page > pages) return lireRepris(tous, pages);
  return { ...lu, count, page, pages };
}
export type Annonce = {
  students: number;
  late: number;
  late_thirty_days: number;
  outstanding: number;
  days_are_sent: boolean;
  can_announce: boolean;
};
export const lireAnnonce = (): Promise<Annonce> => method(`${API}.takeover.read_campus_announcement`);

export type Inscrits = {
  academic_year: string;
  listed: number;
  billed: number;
  faults: { line: number; cause: string }[];
  missing: {
    student_id: string;
    program: string;
    /** L'inscription est arrivée, et a été refusée : elle se rejoue. */
    log: string | null;
    cause: string | null;
    is_known_program: boolean;
    /** Facturé, mais pas de tout : les frais qui manquent. */
    lacks: string[] | null;
    level: string | null;
    /** Son frais de l'année a été annulé ici. */
    is_cancelled: boolean;
  }[];
  /** Écrits autrement sur la liste : Excel retire les zéros de tête. */
  written_otherwise: { student_id: string; written: string }[];
  other_program: { student_id: string; program: string; billed_program: string; fee_name: string }[];
  unlisted: { student_id: string; student_name: string | null; program: string; fee_name: string }[];
  can_bill: boolean;
};
/** La liste du campus, comparée aux frais de l'année. Le serveur n'en garde rien. */
export const comparerInscrits = (lines: string, academic_year: string): Promise<Inscrits> =>
  writeMethod(`${API}.takeover.compare_enrolled`, { lines, academic_year });

// ------------------------------------------------------------------ à traiter, les retards

export type SorteTache =
  | 'invalide'
  | 'ecriture'
  | 'non_impute'
  | 'inscription'
  | 'acompte'
  | 'remise'
  | 'banque'
  | 'prix';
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
  reference?: string;
  /** Le virement d'un tiers, réparti sur plusieurs étudiants : il se pointe en une fois. */
  transfer?: string | null;
  written_by?: string;
  days?: number;
  /** Une remise : à porter, à voir à la banque, ou un écart à expliquer. */
  step?: 'porter' | 'voir' | 'ecart' | 'relu';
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
  blocked: 'changed' | 'payment' | 'paid' | 'no_price' | 'no_fee' | null;
};
export const lireMauvaisPrix = (
  academic_year: string,
  page = 1,
): Promise<Page<FraisMalPrice> & { academic_year: string; can_rebill: boolean }> =>
  method(`${LIRE}.list_mispriced_fees`, propre({ academic_year, page }));

/** Ceux-là seulement, relus juste avant de les refaire. */
export const relireMauvaisPrix = (academic_year: string, noms: string[]): Promise<Page<FraisMalPrice>> =>
  method(`${LIRE}.list_mispriced_fees`, { academic_year, fee_names: JSON.stringify(noms) });
export const lireTarif = (nom: string): Promise<Tarif> => fiche('Fee Tariff', nom);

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
  /** Le prix que la page montrait, frais par frais, et à qui est chacun. */
  prix?: Record<string, string>;
  qui?: Record<string, { nom: string; matricule: string }>;
  /** La personne a lu à qui le paiement va être rattaché, ou ce que devient le prix. */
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
  /** Le programme du campus qu'on dit être le même que celui posé ici. */
  campus?: string;
  droits?: string;
  sans_droits?: boolean;
  scolarite?: string;
  acompte?: string;
  /** Une remise à la banque, et ce qu'est devenu son écart. */
  remise?: string;
  issue?: string;
  nom?: string;
  prenoms?: string;
  naissance?: string;
  telephone?: string;
  /** La pièce d'identité lue au guichet : son genre, jamais son numéro. */
  papier?: string;
  /** La clé d'un geste d'argent : le même envoi, deux fois, n'en fait qu'un. */
  cle?: string;
  /** Un payeur, sa fiche, son virement et comment il se répartit : la part de chacun. */
  payeur?: string;
  genre?: string;
  contact?: string;
  courriel?: string;
  ifu?: string;
  adresse?: string;
  sans_suite?: boolean;
  virement?: string;
  parts?: Record<string, string>;
  absence?: string;
  hausse?: string;
  hausse_droits?: string;
  dates?: string;
  /** Le statut que la page montrait : une demande tranchée depuis se relit. */
  statut?: string;
};
/** Ce qui s'est passé, écrit en tête du motif. */
export const CAUSES: Record<string, string> = {
  erreur: 'Saisi par erreur ou deux fois',
  rendu: 'L’étudiant reprend son argent',
  impaye: 'Revenu impayé',
  retire: 'Retiré par l’admission',
  repris: 'Faux dans l’ancien suivi',
};
type Reponse = Record<string, any>;
type Geste = { exige: (keyof CorpsScolarite)[]; faire: (c: CorpsScolarite) => Promise<Reponse> };

const retrait = (c: CorpsScolarite, step: string) =>
  writeMethod(`${API}.takeover_exit.remove_from_takeover`, { student_id: c.matricule, step, reason: c.motif });

const GESTES: Record<string, Geste> = {
  ...GESTES_ANNEE,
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
    exige: ['versement', 'matricule'],
    faire: (c) => writeMethod(`${GUICHET}.confirm_payment`, { payment_name: c.versement }),
  },
  annuler_versement: {
    exige: ['versement', 'matricule', 'cause', 'motif'],
    faire: (c) =>
      writeMethod(`${GUICHET}.cancel_payment`, {
        payment_name: c.versement,
        reason: `${CAUSES[c.cause!]} : ${c.motif}`,
        unpaid: c.cause === 'impaye' ? 1 : 0,
      }),
  },
  detacher: {
    exige: ['versement', 'matricule', 'motif'],
    faire: (c) =>
      writeMethod(`${GUICHET}.cancel_payment`, {
        payment_name: c.versement,
        reason: `Rattaché au mauvais étudiant : ${c.motif}`,
      }),
  },
  nommer: {
    exige: ['matricule', 'nom', 'prenoms', 'naissance', 'papier'],
    faire: (c) =>
      writeMethod(`${API}.student_identity.name_student`, {
        student_id: c.matricule,
        last_name: c.nom,
        first_name: c.prenoms,
        date_of_birth: c.naissance,
        document: c.papier,
        phone: c.telephone,
        same_person_checked: c.vu ? 1 : 0,
      }),
  },
  porter: {
    exige: ['liste', 'reference', 'jour'],
    faire: (c) =>
      writeMethod(`${API}.bank_deposit.hand_to_bank`, {
        closings: c.liste,
        reference: c.reference,
        deposited_on: c.jour,
      }),
  },
  voir_remise: {
    exige: ['remise', 'montant'],
    faire: (c) =>
      writeMethod(`${API}.bank_deposit.confirm_bank_deposit`, {
        deposit: c.remise,
        amount: Number(c.montant),
        accept_gap: c.vu ? 1 : 0,
      }),
  },
  expliquer_ecart: {
    exige: ['remise', 'issue', 'motif'],
    faire: (c) =>
      writeMethod(`${API}.bank_deposit.settle_deposit_gap`, { deposit: c.remise, outcome: c.issue, reason: c.motif }),
  },
  retirer_remise: {
    exige: ['remise', 'motif'],
    faire: (c) => writeMethod(`${API}.bank_deposit.withdraw_bank_deposit`, { deposit: c.remise, reason: c.motif }),
  },
  vu_au_releve: {
    exige: ['versement', 'piece'],
    faire: (c) => writeMethod(`${GUICHET}.see_on_statement`, { payment_name: c.versement, proof_reference: c.piece }),
  },
  relire_repris: {
    exige: ['matricule', 'lu'],
    faire: (c) =>
      writeMethod(`${API}.takeover.check_taken_over`, { student_id: c.matricule, outstanding_seen: Number(c.lu) }),
  },
  annoncer: {
    exige: ['lu'],
    faire: (c) => writeMethod(`${API}.takeover.announce_to_campus`, { students_seen: Number(c.lu) }),
  },
  annoncer_un: {
    exige: ['matricule'],
    faire: (c) => writeMethod(`${API}.takeover.announce_to_campus`, { student_id: c.matricule }),
  },
  retirer_repris: {
    exige: ['matricule', 'motif'],
    faire: (c) => retrait(c, 'ask'),
  },
  confirmer_retrait: { exige: ['matricule'], faire: (c) => retrait(c, 'confirm') },
  garder_repris: { exige: ['matricule'], faire: (c) => retrait(c, 'drop') },
  finir_reprise: {
    exige: ['issue'],
    faire: (c) => writeMethod(`${API}.takeover_exit.end_takeover`, { step: c.issue }),
  },
  facturer_inscrit: {
    exige: ['matricule', 'programme', 'annee'],
    faire: (c) =>
      writeMethod(`${API}.takeover.bill_enrolled`, {
        student_id: c.matricule,
        program: c.programme,
        academic_year: c.annee,
        academic_level: c.niveau,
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
    exige: ['liste', 'annee', 'motif'],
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

const rempli = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : v && typeof v === 'object' ? Object.keys(v).length > 0 : Boolean(v);
export const gesteScolariteComplet = (geste: unknown, corps: CorpsScolarite): geste is string =>
  typeof geste === 'string' &&
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste].exige.every((cle) => rempli(corps[cle])) &&
  (!corps.cause || Object.hasOwn(CAUSES, corps.cause));
export const faireGesteScolarite = (geste: string, corps: CorpsScolarite): Promise<Reponse> =>
  GESTES[geste].faire(corps);

const versementDe = async (c: CorpsScolarite): Promise<Versement | undefined> =>
  (await lireCompte(c.matricule!)).fees.flatMap((f) => f.payments).find((v) => v.name === c.versement);

/** Ce que la page montrait n'est plus vrai : la phrase à dire, ou rien. Un versement renvoyé, lui, passe : le serveur rend le premier. */
export async function pageDepassee(geste: string, c: CorpsScolarite): Promise<string> {
  // Annuler ce qui l'est déjà ne fait rien, et ferait rendre l'argent une seconde fois.
  if (geste === 'annuler_versement' || geste === 'detacher' || geste === 'confirmer') {
    const v = await versementDe(c);
    if (!v) return COMPTE_CHANGE;
    if (v.payment_status === 'Cancelled') return dejaAnnule(v);
    return geste === 'confirmer' && v.payment_status !== 'Pending' ? DEJA_CONFIRME : '';
  }
  if (geste === 'refacturer') {
    const { rows } = await relireMauvaisPrix(c.annee!, c.liste!);
    c.qui = Object.fromEntries(
      rows.map((f) => [f.fee_name, { nom: f.student_name ?? f.student_id, matricule: f.student_id }]),
    );
    const change = c.liste!.some((nom) => String(rows.find((f) => f.fee_name === nom)?.grid_price) !== c.prix?.[nom]);
    return change ? PRIX_CHANGE : '';
  }
  if (geste === 'encaisser' && c.matricule) {
    const { fees, cashier } = await lireCompte(c.matricule);
    // Un autre s'est connecté dans un autre onglet : l'argent entrerait dans sa caisse à lui.
    if (c.caissier && cashier !== c.caissier) return CAISSIER_CHANGE;
    const frais = fees.find((f) => f.name === c.frais);
    if (!frais || frais.payments.some((p) => p.reference === c.reference && p.payment_status !== 'Cancelled'))
      return frais ? '' : COMPTE_CHANGE;
    return String(frais.outstanding_amount) === c.lu ? '' : COMPTE_CHANGE;
  }
  if (geste === 'compter' && c.caissier && c.jour) {
    const { cashier } = await lireCaisse(c.jour);
    return cashier === c.caissier ? '' : CAISSIER_CHANGE;
  }
  if (geste === 'clore' && c.caissier && c.jour) {
    const { modes } = await lireCaisse(c.jour, c.caissier);
    const mode = modes.find((m) => m.closing?.name === c.arrete);
    return mode && repereCaisse(mode) === c.lu ? '' : CAISSE_CHANGEE;
  }
  return '';
}
/** Deux collègues au même instant : le serveur n'en a écouté qu'un. L'autre ne doit pas lire que son geste est passé. */
export async function faitParUnAutre(geste: string, c: CorpsScolarite): Promise<string> {
  if (geste !== 'annuler_versement' && geste !== 'detacher') return '';
  const v = await versementDe(c);
  return v && !v.cancelled_by_me ? dejaAnnule(v) : '';
}
/** Ce que la personne a lu avant de clore : le total des reçus, et ce qui a été compté. */
export const repereCaisse = (m: ModeCaisse): string => `${m.expected}|${m.closing?.counted_amount ?? ''}`;
