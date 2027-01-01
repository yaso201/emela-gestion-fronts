/* ============================================================
   @emela/shared — Les retenues sur salaire : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G18/CONTRAT-API-RETENUES.md. Une pension, une
   saisie ou un prêt se retient chaque mois. Le serveur calcule, plafonne,
   reporte, et dit qui peut faire quoi ; rien n'est calculé ici.
   ============================================================ */
import { method, writeMethod } from './frappe';
import type { ModePaiement } from './paiement';

const RETENUES = 'benin_hr.api.retenues';

export type SorteRetenue = 'Pension' | 'Saisie' | 'Pret' | 'Autre';
/** `A rendre`, `Rendue` : un prêt abandonné après l'annulation de son versement. Ce qui en était retenu revient à la personne. */
export type EtatRetenue =
  | 'Demande'
  | 'Rejete'
  | 'A verser'
  | 'En cours'
  | 'Suspendue'
  | 'Arretee'
  | 'Soldee'
  | 'A rendre'
  | 'Rendue';
export type ChangementRetenue = 'Montant' | 'Suspendre' | 'Arreter' | 'Beneficiaire' | 'Renoncer';
type Decision = 'approve' | 'reject';
type Traite = {
  name: string;
  employee: string;
  reason: string;
  document: string | null;
  status: 'Demande' | 'Approuve' | 'Rejete';
  requested_by: string | null;
  approved_by: string | null;
  /** Ce que la personne a lu : une décision le renvoie, et le serveur refuse si la fiche a changé. */
  modified: string;
};
export type EtapeRetenue = Traite & {
  withholding: string;
  action: ChangementRetenue;
  /** « 2027-02 ». `null` quand c'est le compte qui change : il vaut pour tout ce qui n'est pas encore versé. */
  from_month: string | null;
  monthly_amount: number;
  payee_mode: ModePaiement | null;
  payee_bank: string | null;
  payee_account: string | null;
  /** Le compte remplacé, « Bank, sa banque, son numéro ». */
  previous_payee: string | null;
  allowed_actions: Decision[];
};
export type Retenue = Traite & {
  employee_name: string | null;
  kind: SorteRetenue;
  state: EtatRetenue;
  monthly_amount: number;
  total_amount: number;
  first_month: string;
  last_month: string | null;
  /** Le premier mois où elle se retient. Vide pour un prêt pas encore versé. */
  starts_on: string | null;
  payee_name: string | null;
  payee_mode: ModePaiement | null;
  payee_bank: string | null;
  payee_account: string | null;
  /** Un prêt versé avant ce logiciel. */
  takeover_paid_on: string | null;
  payment_journal_entry: string | null;
  withheld: number;
  /** `null` : elle n'a pas de total. */
  remaining: number | null;
  /** Dû, pas encore pris : le minimum à laisser était atteint. */
  carried: number;
  months: { month: string; amount: number }[];
  steps: EtapeRetenue[];
  allowed_actions: (Decision | 'change' | 'change_payee' | 'renounce')[];
  renounced: boolean;
  /** Elle concerne la personne connectée : aucun geste. */
  mine: boolean;
  first_open_month: string;
};
export type MaRetenue = Pick<
  Retenue,
  | 'name'
  | 'kind'
  | 'payee_name'
  | 'state'
  | 'monthly_amount'
  | 'total_amount'
  | 'first_month'
  | 'starts_on'
  | 'withheld'
  | 'remaining'
  | 'months'
>;
export type TypeVersement = 'Retenue Mensuelle' | 'Retenue Salariale';
export type LigneAVerser = {
  piece_type: TypeVersement;
  piece: string;
  retenue: string;
  kind: SorteRetenue;
  employee: string;
  employee_name: string;
  month: string;
  amount: number;
  /** Depuis quand le bénéficiaire attend, « 2027-02-28 ». */
  since: string;
  payee_name: string | null;
  payment_mode: ModePaiement | null;
  bank_name: string | null;
  account: string | null;
  missing: boolean;
  /** Un prêt : la fiche porte un IBAN et un autre numéro. L'IBAN l'emporte. */
  two_accounts: boolean;
  /** Le compte du bénéficiaire a changé : quand, et ce qu'il était. */
  payee_changed: { on: string; before: string } | null;
  /** Un prêt abandonné : c'est ce qui en était retenu qu'on rend. */
  returned: boolean;
  /** Un prêt arrêté, versé de nouveau : l'arrêt tombe, il se retiendra de nouveau. */
  stopped?: boolean;
  mine: boolean;
  /** Pourquoi la personne connectée ne peut pas la payer. */
  blocked: string | null;
  seen: string;
};
export type AVerser = {
  to_pay: LigneAVerser[];
  total_due: number;
  paid: (LigneAVerser & { journal_entry: string })[];
  can_pay: boolean;
};

export const getRetenues = (): Promise<{ retenues: Retenue[]; operators: string[]; can_request: boolean }> =>
  method(`${RETENUES}.list_retenues`);
/** Les miennes, pour l'espace personnel. */
export const getMesRetenues = (): Promise<MaRetenue[]> => method(`${RETENUES}.get_my_retenues`);
/** Ce qu'on doit aux bénéficiaires, et les prêts à verser. En POST : la liste nomme des personnes, le serveur l'inscrit. */
export const getAVerser = (): Promise<AVerser> => writeMethod(`${RETENUES}.get_withheld_to_pay`, {});
/** Comment et quand un bulletin a été payé, dans les mots du PDF. */
export const getPaiementBulletin = (bulletin: string): Promise<{ mode: string; date_paiement: string }> =>
  method('benin_hr.api.payroll_payment.get_slip_payment', { payroll_slip: bulletin });

export type NouvelleRetenue = {
  employee: string;
  kind: string;
  monthly_amount: number;
  total_amount?: number;
  first_month: string;
  last_month?: string;
  reason: string;
  document?: string;
  payee_name?: string;
  payee_mode?: string;
  payee_bank?: string;
  payee_account?: string;
  takeover_paid_on?: string;
};
export const saisirRetenue = (r: NouvelleRetenue): Promise<Retenue> =>
  writeMethod(`${RETENUES}.request_retenue`, { ...r });
export const deciderRetenue = (retenue: string, decision: Decision, seen: string, reason?: string): Promise<Retenue> =>
  writeMethod(`${RETENUES}.decide_retenue`, { retenue, decision, seen, reason });
export const changerRetenue = (c: {
  retenue: string;
  action: string;
  from_month?: string;
  reason: string;
  monthly_amount?: number;
  document?: string;
  payee_mode?: string;
  payee_bank?: string;
  payee_account?: string;
}): Promise<Retenue> => writeMethod(`${RETENUES}.request_etape`, { ...c });
export const deciderEtape = (etape: string, decision: Decision, seen: string, reason?: string): Promise<Retenue> =>
  writeMethod(`${RETENUES}.decide_etape`, { etape, decision, seen, reason });

export type Versement = { type: string; piece: string; vu: string; date?: string };
export type FaitVersement = {
  status: 'paid' | 'already_paid' | 'cancelled';
  journal_entry?: string;
  journal_entries?: string[];
  /** Un prêt versé : le mois où sa retenue commence. */
  starts_on?: string | null;
};
export const verserRetenue = (
  v: Versement & { reference?: string; frais?: string; tiroir?: string; memeVirement?: boolean },
): Promise<FaitVersement> =>
  writeMethod(`${RETENUES}.record_withheld_payment`, {
    piece_type: v.type,
    piece: v.piece,
    seen: v.vu,
    payment_date: v.date,
    reference: v.reference,
    fees: v.frais || 0,
    cash_drawer: v.tiroir,
    same_transfer: v.memeVirement ? 1 : 0,
  });
type Motive = { number: string; reason: string };
/** Un chèque a son numéro, dans le carnet de la paie. */
export const verserParCheque = (
  v: Versement & { numero: string; sautes: Motive[]; carnets: Motive[] },
): Promise<FaitVersement> =>
  writeMethod('benin_hr.api.payment_documents.record_cheques', {
    cheque_list: [{ piece: v.piece, number: v.numero }],
    fingerprint: { [v.piece]: v.vu },
    piece_type: v.type,
    payment_date: v.date,
    skipped: v.sautes,
    new_books: v.carnets,
  });
export const annulerVersement = (v: {
  type: string;
  piece: string;
  ecriture: string;
  motif: string;
  date?: string;
  /** La personne sait que la banque l'a débité, et confirme. */
  releve?: boolean;
  /** La caisse où des espèces reviennent. */
  tiroir?: string;
}): Promise<FaitVersement> =>
  writeMethod(`${RETENUES}.cancel_withheld_payment`, {
    piece_type: v.type,
    piece: v.piece,
    expected_entry: v.ecriture,
    reason: v.motif,
    cancel_date: v.date,
    on_statement: v.releve ? 1 : 0,
    cash_drawer: v.tiroir,
  });
/** Le numéro que le carnet attend, ou `null`. Une aide : le serveur vérifie celui qu'on écrit. */
export const prochainCheque = (type: TypeVersement): Promise<string | null> =>
  writeMethod<{ first_number: string | null }>('benin_hr.api.payment_documents.propose_cheques', {
    piece_type: type,
  }).then(
    (p) => p.first_number,
    () => null,
  );
