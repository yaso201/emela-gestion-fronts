/* ============================================================
   @emela/shared — Maternité, maladie, accident : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. La RH demande, la
   direction décide, la paie saisit ce que la CNSS verse. Aucune part
   n'est proposée tant que l'expert ne l'a pas confirmée.
   ============================================================ */
import { method, resource, writeMethod } from './frappe';

const ABSENCES = 'benin_hr.api.absences';

export type SorteAbsence = 'Maternite' | 'Maladie' | 'Accident';
export type StatutAbsence = 'Demande' | 'Accordee' | 'Refusee' | 'Annulee';
export type GesteAbsence = 'decide' | 'decide_change' | 'cancel_request' | 'request_change' | 'record_receipt';
export type Parts = { employer_percent: number; cnss_percent: number };
type Creance = {
  /** Ce que l'université a avancé sur des mois émis, ce que la CNSS a versé, ce qu'elle doit encore. */
  advanced?: number;
  received?: number;
  owed?: number;
  /** « 2027-04 » : le plus ancien mois avancé, tant qu'il reste quelque chose dû. */
  since?: string | null;
};
export type Absence = Parts &
  Creance & {
    name: string;
    employee: string;
    employee_name: string | null;
    kind: SorteAbsence;
    kind_label: string;
    first_day: string;
    last_day: string;
    /** `null` pour la paie et la finance : le motif, les pièces et les parts disent la santé de la personne. */
    reason: string | null;
    document: string | null;
    share_document: string | null;
    advance: number;
    advance_taxable: number;
    advance_social: number;
    status: StatutAbsence;
    requested_by: string;
    decided_by: string | null;
    decision_reason: string | null;
    new_first_day: string | null;
    new_last_day: string | null;
    new_cancelled: number;
    new_reason: string | null;
    new_document: string | null;
    change_requested_by: string | null;
    modified: string;
  };
export type MoisAbsence = {
  month: string;
  days: number;
  slip_status: string | null;
  value?: number;
  employer?: number;
  cnss?: number;
  lost?: number;
  advanced?: number;
  advanced_too_much?: number;
  /** `null` : le système ne sait pas chiffrer ce mois, et `arrears_reason` dit pourquoi. */
  arrears?: number | null;
  arrears_reason?: string | null;
  /** Le système ne chiffre pas ce mois et son avance attend. `by_hand` : ce que des rappels ont déjà versé, ou repris. */
  by_hand?: number;
  settled?: 'Demande' | 'Confirme' | null;
  can_settle?: boolean;
  /** Payé avant ce système : son avance ne part pas d'ici. */
  paid_elsewhere?: boolean;
};
export type VersementCnss = {
  name: string;
  /** « Mois regle » : une personne dit ce mois d'avant réglé (`received_on`, son premier jour), une autre le confirme. */
  kind: 'Versement' | 'Ecart' | 'Mois regle';
  amount: number | null;
  received_on: string;
  reference: string | null;
  document: string | null;
  reason: string | null;
  recorded_by: string;
  confirmed_by: string | null;
  confirmed_on: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  can_decide: boolean;
};
export type AbsenceLue = Absence & {
  days: number;
  sees_amounts: boolean;
  allowed_actions: GesteAbsence[];
  months: MoisAbsence[];
  receipts: VersementCnss[];
};

export const getAbsences = (): Promise<{
  absences: Absence[];
  can_request: boolean;
  sees_amounts: boolean;
  owed_total: number | null;
}> => method(`${ABSENCES}.list_absences`);
export const getAbsence = (absence: string): Promise<AbsenceLue> => method(`${ABSENCES}.get_absence`, { absence });
/** Les parts que l'expert a confirmées pour cette sorte, aujourd'hui ; `null` tant qu'il ne l'a pas fait. */
export const getParts = (kind: SorteAbsence): Promise<{ shares: Parts | null }> =>
  method(`${ABSENCES}.prepare_absence`, { kind });
export const adressePieceAbsence = (absence: string, kind: string): `/api/method/${string}` =>
  `/api/method/${ABSENCES}.download_document?${new URLSearchParams({ absence, kind })}`;

export const demanderAbsence = (a: {
  employee: string;
  kind: string;
  first_day: string;
  last_day: string;
  reason: string;
  document?: string;
  employer_percent?: string;
  cnss_percent?: string;
  share_document?: string;
  advance: number;
  advance_taxable: number;
  advance_social: number;
}): Promise<AbsenceLue> => writeMethod(`${ABSENCES}.request_absence`, { ...a });

/** Ce qu'un bulletin dit de jours d'absence : les trois montants, figés avec lui. */
export type JoursDuBulletin = {
  first_day: string;
  last_day: string;
  value: number;
  employer: number;
  cnss: number;
  lost: number;
};
export const getJoursDuBulletin = async (bulletin: string): Promise<JoursDuBulletin[]> => {
  const [lu] = await resource<{ calculation_journal: string | null }[]>('Payroll Slip', ['calculation_journal'], {
    name: bulletin,
  });
  const lus = JSON.parse(lu?.calculation_journal ?? '{}').step_00_prorata?.absences ?? [];
  return lus.filter((j: Partial<JoursDuBulletin>) => j.value !== undefined);
};

type Geste = { absence: string; seen: string; reason?: string };
type Decision = { decision: 'approve' | 'reject' };
export const deciderAbsence = (a: Geste & Decision): Promise<AbsenceLue> =>
  writeMethod(`${ABSENCES}.decide_absence`, { ...a });
export const demanderCorrection = (
  a: Geste & { first_day?: string; last_day?: string; document?: string; cancelled?: number },
): Promise<AbsenceLue> => writeMethod(`${ABSENCES}.request_change`, { ...a });
export const deciderCorrection = (a: Geste & Decision): Promise<AbsenceLue> =>
  writeMethod(`${ABSENCES}.decide_change`, { ...a });
export const saisirVersement = (
  a: Geste & {
    kind: VersementCnss['kind'];
    amount: string;
    received_on?: string;
    reference?: string;
    document?: string;
  },
): Promise<AbsenceLue> => writeMethod(`${ABSENCES}.record_receipt`, { ...a });
export const deciderVersement = (
  a: Geste & { receipt: string; decision: 'approve' | 'reject' | 'cancel'; on_statement?: number },
): Promise<AbsenceLue> => writeMethod(`${ABSENCES}.decide_receipt`, { ...a });
