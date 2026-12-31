/* ============================================================
   @emela/shared — Les augmentations et les promotions : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. La RH lit la liste
   avant d'écrire, la direction l'approuve en entier, chaque ligne devient
   un avenant. Un mois déjà émis se règle par un rappel.
   ============================================================ */
import { method, writeMethod } from './frappe';

/** Le serveur prend 60 rappels par appel. */
const PAR_APPEL = 60;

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
    /** `stopped` : signé pour un contrat qui a fini depuis. `moved` : le salaire, la catégorie ou le poste a changé depuis l'accord. Aucun des deux ne s'appliquera. */
    amendments: { name: string; status: string; amendment_type: string; stopped: boolean; moved: boolean }[];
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
/** La liste avant et après. N'écrit rien. Une liste de personnes part dans le corps : tout le personnel ne tient pas dans une adresse. */
export const preparerRevision = (
  t: Termes & { group: Groupe; group_value?: string; employees?: string[] },
): Promise<AvantRevision> =>
  t.employees
    ? writeMethod(`${REVISIONS}.preview_revision`, remplis(t))
    : method(`${REVISIONS}.preview_revision`, remplis(t));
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
/** Par paquets, l'un après l'autre. Un paquet refusé laisse les précédents demandés : la page relit et le montre. */
export async function demanderRappelsRevision(
  revision: string,
  rows: { employee: string; month: string }[],
): Promise<{ requested: string[] }> {
  const requested: string[] = [];
  for (let i = 0; i < rows.length; i += PAR_APPEL)
    requested.push(
      ...(
        await writeMethod<{ requested: string[] }>(`${REVISIONS}.request_arrears`, {
          revision,
          rows: rows.slice(i, i + PAR_APPEL),
        })
      ).requested,
    );
  return { requested };
}
