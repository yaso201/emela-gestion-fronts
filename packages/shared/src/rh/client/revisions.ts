/* ============================================================
   @emela/shared — Les augmentations et les promotions : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. La RH lit la liste
   avant d'écrire, la direction l'approuve en entier, chaque ligne devient
   un avenant. Un mois déjà émis se règle par un rappel.
   ============================================================ */
import { method, writeMethod } from './frappe';

const REVISIONS = 'benin_hr.api.revisions';

export type SorteHausse = 'Pourcentage' | 'Montant';
export type StatutRevision = 'Demande' | 'Accordee' | 'Refusee';
export type Termes = {
  effective_date: string;
  raise_kind?: string | null;
  raise_value?: number | string | null;
  new_salary_category?: string | null;
  new_designation?: string | null;
};
export type LigneRevision = {
  employee: string;
  employee_name: string;
  contract: string;
  old_salary?: number | null;
  new_salary?: number | null;
  old_category?: string | null;
  new_category?: string | null;
  old_designation?: string | null;
  new_designation?: string | null;
  annual_cost: number;
};
export type Revision = Termes & {
  name: string;
  scope: string;
  reason: string;
  document: string | null;
  status: StatutRevision;
  monthly_raise: number;
  annual_cost: number;
  requested_by: string;
  decided_by: string | null;
  decision_reason: string | null;
  modified: string;
};
export type RevisionLue = Revision & {
  old_total: number;
  new_total: number;
  /** Lignes que personne n'a encore accordées : la sienne, quand on décide. */
  waiting: number;
  lines: (LigneRevision & {
    own: boolean;
    granted_on: string | null;
    amendments: { name: string; status: string; amendment_type: string }[];
  })[];
  months: string[];
  allowed_actions: 'decide'[];
};
export type AvantRevision = Termes & {
  scope: string;
  lines: LigneRevision[];
  left_out: { employee: string; employee_name: string; reason: string }[];
  seen: string;
  old_total: number;
  new_total: number;
  monthly_raise: number;
  annual_cost: number;
  months: string[];
};
export type RappelRevision = {
  employee: string;
  employee_name: string;
  month: string;
  code: string;
  amount: number | null;
  already_requested: number;
  reason: string;
  own: boolean;
};
export type Groupe = 'Tous' | 'Departement' | 'Categorie' | 'Poste' | 'Choix';

export const getRevisions = (): Promise<{
  revisions: (Revision & { people: number; waiting: number })[];
  can_request: boolean;
  choices: { departments: string[]; categories: string[]; designations: string[] } | null;
}> => method(`${REVISIONS}.list_revisions`);
export const getRevision = (revision: string): Promise<RevisionLue> =>
  method(`${REVISIONS}.get_revision`, { revision });
const remplis = (t: object) => Object.fromEntries(Object.entries(t).filter(([, v]) => v));
/** La liste avant et après. N'écrit rien. */
export const preparerRevision = (
  t: Termes & { group: Groupe; group_value?: string; employees?: string[] },
): Promise<AvantRevision> =>
  method(`${REVISIONS}.preview_revision`, {
    ...remplis(t),
    ...(t.employees && { employees: JSON.stringify(t.employees) }),
  });
export const getRappelsRevision = (
  revision: string,
): Promise<{ rows: RappelRevision[]; total: number; can_request: boolean }> =>
  method(`${REVISIONS}.list_arrears`, { revision });

export const demanderRevision = (
  r: Termes & { employees: string[]; reason: string; document: string; seen: string },
): Promise<RevisionLue> => writeMethod(`${REVISIONS}.request_revision`, remplis(r));
export const deciderRevision = (r: {
  revision: string;
  seen: string;
  decision: 'approve' | 'reject';
  reason?: string;
}): Promise<RevisionLue> => writeMethod(`${REVISIONS}.decide_revision`, { ...r });
export const demanderRappelsRevision = (
  revision: string,
  rows: { employee: string; month: string }[],
): Promise<{ requested: string[] }> => writeMethod(`${REVISIONS}.request_arrears`, { revision, rows });
