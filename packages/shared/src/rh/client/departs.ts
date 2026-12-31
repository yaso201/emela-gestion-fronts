/* ============================================================
   @emela/shared — Le départ d'un salarié : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G19/CONTRAT-API-DEPARTS.md. La RH demande, la
   direction décide, la paie solde. Le serveur dit ce que chacun peut
   faire, et ce qu'il ne sait pas : aucun montant n'est proposé.
   ============================================================ */
import { method, writeMethod } from './frappe';

const DEPARTS = 'benin_hr.api.departs';

export type SorteDepart = 'Demission' | 'Fin de contrat' | 'Rupture amiable' | 'Licenciement' | 'Retraite' | 'Deces';
export type SorteSolde = 'Conges' | 'Preavis' | 'Indemnite' | 'Autre';
export type DocumentDepart = 'certificate' | 'receipt' | 'claim';
export type GesteDepart =
  | 'decide'
  | 'cancel_request'
  | 'settle'
  | 'approve_settlement'
  | 'reject_settlement'
  | 'reopen_settlement'
  | 'decide_cancellation'
  | 'request_cancellation'
  | 'reopen_contract'
  | 'issue_certificate'
  | 'issue_receipt'
  | 'issue_claim'
  | 'change_payee'
  | 'approve_payee'
  | 'reject_payee';
type Conge = { name: string; from_date: string; to_date: string };

export type Depart = {
  name: string;
  employee: string;
  employee_name: string | null;
  departure_type: SorteDepart;
  type_label: string;
  last_day: string;
  reason: string;
  document: string | null;
  authorization: string | null;
  status: 'Demande' | 'Approuve' | 'Rejete' | 'Annule';
  requested_by: string;
  decided_by: string | null;
  decision_reason: string | null;
  close_access_now: 0 | 1;
  /** La fiche est close : la personne est partie. */
  closed_on: string | null;
  cancel_requested_by: string | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  settlement_status: 'A saisir' | 'Demande' | 'Approuve';
  settle_loans: 0 | 1;
  settlement_requested_by: string | null;
  settlement_decided_by: string | null;
  settlement_reason: string | null;
  /** Un mois payé au-delà du dernier jour, et la raison de ne pas le reprendre. */
  overpaid_reason: string | null;
  payee_name: string | null;
  payee_document: string | null;
  /** Un autre nom est demandé, et pas encore accordé : rien ne se paie en attendant. */
  new_payee_name: string | null;
  new_payee_document: string | null;
  new_payee_by: string | null;
  certificate_on: string | null;
  receipt_on: string | null;
  claim_on: string | null;
  /** Ce que la personne a lu : un geste le renvoie, et le serveur refuse si la fiche a changé. */
  modified: string;
};
export type DepartListe = Depart & { late: boolean };
export type FinDeContrat = {
  contract: string;
  employee: string;
  employee_name: string;
  contract_type: string;
  end_date: string;
  /** Résilié à la main : la paie s'est arrêtée, et rien d'autre. */
  is_terminated?: 1;
};
export type LigneSolde = {
  name: string;
  kind: SorteSolde;
  label: string;
  days: number;
  /** À qui lit les montants : la source en dit un. */
  source?: string;
  document: string;
  taxable: 0 | 1;
  social: 0 | 1;
  /** Le mois du bulletin qui la verse, « 2027-06 ». */
  passed_in: string | null;
  /** Absents pour qui ne lit pas les montants. */
  amount?: number;
  exempt_amount?: number;
};
export type Attentes = {
  leave_days: { acquired: number; taken: number; left: number };
  leaves: { after: Conge[]; across: Conge[]; asked: Conge[] } | null;
  waiting: { what: string; count: number }[];
  team: { employee: string; employee_name: string }[];
  /** `amount` : négatif, ce qui a été payé en trop. Zéro avec un de ces `code` : le serveur ne sait pas le chiffrer. */
  paid_beyond: { month: string; payroll_run: string; status: string; amount?: number; code?: string }[];
};
export type DepartLu = Depart &
  Attentes & {
    deciders: string[];
    is_director: boolean;
    sees_amounts: boolean;
    account_stays_closed: boolean;
    allowed_actions: GesteDepart[];
    protection: string | null;
    unknown: Partial<Record<SorteSolde, string>>;
    lines: LigneSolde[];
    receipt_done: boolean;
    /** Un reçu a été remis, et ne vaut plus rien : le mois a été refait, ou son paiement annulé. */
    receipt_replaced: boolean;
    claim_done: boolean;
    slips?: {
      payroll_slip: string;
      month: string;
      status: string;
      gross: number;
      net: number;
      date_paiement: string;
    }[];
    /** Les mois payés en trop que personne ne reprend ; `null`, un montant que le serveur ne sait pas établir. */
    unclaimed?: { month: string; amount: number | null }[];
    /** Plus de jours de congés payés qu’il n’en reste au compteur. */
    days_over: { paid: number; left: number } | null;
    owed?: { what: string; piece: string; amount: number }[];
    /** Arrêtés : la personne les rend autrement, et la paie ne sait pas ce qui l'est déjà. */
    stopped_loans?: { piece: string; amount: number }[];
    tax?: {
      last_month: string;
      pays_in: string;
      tax_together: number;
      tax_apart: number;
      net_together: number;
      net_apart: number;
      difference: number;
    } | null;
  };
export type AvantDepart = Attentes & {
  employee: string;
  employee_name: string;
  contracts: {
    name: string;
    contract_type: string;
    status: string;
    start_date: string | null;
    end_date: string | null;
  }[];
  protection: string | null;
};

export const getDeparts = (): Promise<{
  departures: DepartListe[];
  ending_soon: FinDeContrat[];
  ended: FinDeContrat[];
  can_request: boolean;
}> => method(`${DEPARTS}.list_departures`);
export const getDepart = (depart: string): Promise<DepartLu> => method(`${DEPARTS}.get_departure`, { depart });
/** Avant de demander : ce que ce départ rencontrerait. N'écrit rien. */
export const preparerDepart = (employee: string, last_day: string): Promise<AvantDepart> =>
  method(`${DEPARTS}.prepare_departure`, { employee, ...(last_day && { last_day }) });
/** L'adresse d'un document ou d'une pièce, chez le serveur : la route des écrans la lit pour la personne connectée. */
export const adresseDocument = (depart: string, kind: string): string =>
  `/api/method/${DEPARTS}.download_document?${new URLSearchParams({ depart, kind })}`;

export const demanderDepart = (d: {
  employee: string;
  departure_type: string;
  last_day: string;
  reason: string;
  document?: string;
  authorization?: string;
}): Promise<DepartLu> => writeMethod(`${DEPARTS}.request_departure`, { ...d });

type Geste = { depart: string; seen: string; reason?: string };
type Decision = { decision: 'approve' | 'reject' };
export const deciderDepart = (
  d: Geste & Decision & { close_access_now?: number; settle_loans?: number },
): Promise<DepartLu> => writeMethod(`${DEPARTS}.decide_departure`, { ...d });
export type LigneSaisie = {
  kind: SorteSolde;
  label?: string;
  days?: number;
  amount: number;
  taxable: number;
  social: number;
  exempt_amount: number;
  source: string;
  document?: string;
};
export const saisirSolde = (
  d: Geste & { lines: LigneSaisie[]; payee_name?: string; payee_document?: string },
): Promise<DepartLu> => writeMethod(`${DEPARTS}.save_settlement`, { ...d });
export const deciderSolde = (d: Geste & { decision: 'approve' | 'reject' | 'reopen' }): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.decide_settlement`, { ...d });
/** Après un décès : le nom à qui verser se corrige à deux. */
export const demanderBeneficiaire = (d: Geste & { payee_name: string; payee_document?: string }): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.request_payee`, { ...d });
export const deciderBeneficiaire = (d: Geste & Decision): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.decide_payee`, { ...d });
export const demanderAnnulation = (d: Geste): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.request_cancellation`, { ...d });
export const deciderAnnulation = (d: Geste & Decision): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.decide_cancellation`, { ...d });
export const reprendrePersonne = (d: Geste & { start_date: string }): Promise<DepartLu & { new_contract: string }> =>
  writeMethod(`${DEPARTS}.reopen_contract`, { ...d });
export const imprimerDocument = (d: Geste & { kind: DocumentDepart }): Promise<DepartLu> =>
  writeMethod(`${DEPARTS}.issue_document`, { ...d });
