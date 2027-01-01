/* ============================================================
   @emela/shared — La fin de l'exercice, l'AIB du mois et le relevé de l'année (MANDAT-G20, L2 à L4).
   ------------------------------------------------------------
   Le serveur propose, compte et écrit. Un montant corrigé part avec sa raison ; aucun total n'est refait ici.
   ============================================================ */
import { method, writeMethod } from './frappe';

const EXERCICE = 'university_finance.api.year_end';
const AIB = 'university_finance.api.aib_declaration';
const RELEVE = 'benin_hr.api.annual_statement';

export type LigneExercice = {
  key: string;
  label: string;
  detail: string | null;
  debit: string;
  credit: string;
  proposed: number;
  amount: number;
  reason: string | null;
};
export type Exercice = {
  fiscal_year: string;
  closing_date: string;
  opening_date: string;
  /** L'exercice est fini : avant, ces montants sont ceux d'aujourd'hui. */
  over: boolean;
  /** Son dernier mois est fermé : rien n'y entre plus. */
  closed: boolean;
  lines: LigneExercice[];
  notices: { code: string; message: string; blocking: boolean }[];
  /** L'empreinte des propositions : le geste la rend, et le serveur refuse si elle a changé. */
  seen: string;
  charges: number;
  prepaid: number;
  /** Ce que les étudiants ont fait gagner, ou payé d'avance : 0 tant que la méthode des créances est éteinte. */
  revenue: number;
  result: number;
  piece: {
    name: string;
    status: string;
    changed: boolean;
    /** Ce qui serait proposé aujourd'hui, là où c'était autre chose. */
    changes: { label: string; was: number; now: number }[];
    by: string;
    on: string;
    mine: boolean;
    approved_by: string | null;
    approved_on: string | null;
    approved_by_me: boolean;
    closing_entry: string | null;
    opening_entry: string | null;
  } | null;
  history: { name: string; status: string; by: string; on: string; reason: string }[];
  can_prepare: boolean;
  can_approve: boolean;
  accounts: { number: string; label: string }[];
  years: string[];
};
export const getExercice = (annee = ''): Promise<Exercice> =>
  method(`${EXERCICE}.get_year_end`, annee ? { fiscal_year: annee } : {});

export type PersonneExercice = {
  employee: string;
  employee_name: string;
  /** Le dernier jour travaillé dans l'exercice. */
  last_day: string;
  /** `null` : aucun mois de paie connu. */
  monthly: number | null;
  months: number;
  acquired: number;
  carried: number;
  taken: number;
  balance: number;
  leave: number;
  leave_cnss: number;
  leave_vps: number;
  thirteenth: number;
  thirteenth_months: number;
};
export type PersonnesExercice = {
  fiscal_year: string;
  closing_date: string;
  lines: PersonneExercice[];
  divisor: number;
  thirteenth: boolean;
};
export const getPersonnesExercice = (annee: string): Promise<PersonnesExercice> =>
  method('benin_hr.api.year_end_payroll.get_year_end_people', { fiscal_year: annee });

export type LigneAib = {
  invoice: string;
  invoice_number: string | null;
  date: string;
  name: string;
  tax_id: string | null;
  kind: 'withheld' | 'borne';
  base: number;
  amount: number;
  rate: number | null;
  missing: string[];
};
export type EcritureAib = {
  voucher_type: string;
  voucher_no: string;
  day: string;
  amount: number;
  reason: string | null;
  /** La banque ou la caisse a payé : la pièce se rattache à son mois, elle ne s'explique pas. */
  attach: boolean;
};
export type MoisAib = {
  from_date: string;
  to_date: string;
  lines: LigneAib[];
  vacation: { count: number; withheld: number };
  withheld: number;
  borne: number;
  due: number;
  others: EcritureAib[];
  blocked: string[];
};
export const getMoisAib = (premier: string): Promise<MoisAib> =>
  method(`${AIB}.get_aib_month`, { month_start: premier });

export type LigneReleves = {
  employee: string;
  employee_name: string;
  totals: Record<'gross' | 'advance' | 'cnss' | 'its' | 'others' | 'net', number>;
  missing: string[];
  complete: boolean;
  taken_over: number;
  months: number;
  gap: number | null;
};
export type Releves = {
  year: number;
  lines: LigneReleves[];
  twice: { employee: string; employee_name: string }[];
};
export const getReleves = (annee: string): Promise<Releves> =>
  method(`${RELEVE}.list_annual_statements`, { year: annee });
export type FichierReleve = { filename: string; content: string };
export const lireReleve = (personne: string, annee: string): Promise<FichierReleve> =>
  method(`${RELEVE}.get_annual_statement`, { employee: personne, year: annee, output_format: 'pdf' });

export type LigneEnvoyee = {
  key?: string;
  label?: string;
  account?: string;
  side?: string;
  amount: string;
  reason: string;
};
export type CorpsCloture = {
  exercice?: string;
  regularisation?: string;
  lu?: string;
  motif?: string;
  ecriture?: string;
  lignes?: LigneEnvoyee[];
};
const GESTES: Record<string, [(keyof CorpsCloture)[], (c: CorpsCloture) => Promise<unknown>]> = {
  preparer_exercice: [
    ['exercice', 'lu', 'lignes'],
    (c) => writeMethod(`${EXERCICE}.prepare_year_end`, { fiscal_year: c.exercice, lines: c.lignes, seen: c.lu }),
  ],
  valider_exercice: [
    ['regularisation', 'lu'],
    (c) => writeMethod(`${EXERCICE}.approve_year_end`, { name: c.regularisation, seen: c.lu }),
  ],
  retirer_exercice: [
    ['regularisation', 'motif'],
    (c) => writeMethod(`${EXERCICE}.withdraw_year_end`, { name: c.regularisation, reason: c.motif }),
  ],
  annuler_exercice: [
    ['regularisation', 'motif'],
    (c) => writeMethod(`${EXERCICE}.cancel_year_end`, { name: c.regularisation, reason: c.motif }),
  ],
  expliquer_aib: [
    ['ecriture', 'motif'],
    (c) => writeMethod(`${AIB}.explain_aib_entry`, { entry: c.ecriture, reason: c.motif }),
  ],
};
export const gesteClotureComplet = (geste: unknown, c: CorpsCloture): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste) && GESTES[geste][0].every((cle) => Boolean(c[cle]));
export const faireGesteCloture = (geste: string, c: CorpsCloture): Promise<unknown> => GESTES[geste][1](c);
