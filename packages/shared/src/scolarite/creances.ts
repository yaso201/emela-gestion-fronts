/* Ce que les étudiants doivent, au grand livre (MANDAT-G25). Aucun montant n'est refait ici. */
import { method, writeMethod } from '../rh/client/frappe';

const API = 'university_finance.api.fee_receivable';
type Sommes = { product: number; receivable: number; credit: number };
export type FicheJour = Sommes & { name: string; kind: string; posting_date: string; journal_entry: string | null };
export type EcartCreance = {
  student_fee: string;
  student_id: string;
  owed: number;
  ledger: number;
  gap: number;
  cause: string;
};
export type PreuveCreances = {
  owed: number;
  ledger: number;
  waiting: number;
  waiting_count: number;
  gap: number;
  gaps: EcartCreance[];
  gaps_count: number;
  foreign: { voucher: string; date: string; amount: number }[];
  credits: number;
  credits_gap: number;
};
export type Creances = {
  on: boolean;
  start: string | null;
  proposed: string | null;
  owed: number;
  can_write: boolean;
  proof: PreuveCreances | null;
  sheets: FicheJour[];
};
export type LigneCreance = Sommes & {
  student_fee: string;
  student_id: string;
  student_name: string | null;
  fee_category: string;
  payer: string | null;
  outstanding: number;
  past_year: number;
};
export type FicheCreances = FicheJour & { past_year: number; lines: LigneCreance[] };

export const lireCreances = (): Promise<Creances> => method(`${API}.get_receivables`);
export const lireFicheCreances = (name: string): Promise<FicheCreances> => method(`${API}.get_sheet`, { name });
export const ecrireCreances = (): Promise<{ sheet: string | null }> => writeMethod(`${API}.write_receivables`, {});
