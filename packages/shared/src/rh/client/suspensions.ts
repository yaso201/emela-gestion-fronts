/* ============================================================
   @emela/shared — Suspendre un contrat, puis le reprendre.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G14/CONTRAT-API-RAPPELS.md, §5. Les périodes
   vivent dans la fiche du contrat, et s'écrivent avec elle. La version lue
   (`modified`) repart avec l'écriture : le serveur refuse si quelqu'un a
   touché le contrat entre-temps.
   ============================================================ */
import { fiche, resource, resourceUpdate } from './frappe';
import type { ContractStatus } from '../types';
import type { Mois } from '../mois';

export type Suspension = {
  name: string;
  start_date: string;
  end_date: string | null;
  paid_percent: number;
  reason: string;
  decision: string | null;
};
export type ContratSuspendable = {
  name: string;
  modified: string;
  status: ContractStatus;
  suspensions: Suspension[];
};
const CONTRAT = 'Localized Contract';

export const getContratSuspendable = async (contrat: string): Promise<ContratSuspendable> => {
  const { name, modified, status, suspensions = [] } = await fiche<ContratSuspendable>(CONTRAT, contrat);
  return {
    name,
    modified,
    status,
    suspensions: [...suspensions].sort((a, b) => a.start_date.localeCompare(b.start_date)),
  };
};
/** Écrit toutes les périodes du contrat : une ligne absente de la liste est retirée. */
export const ecrireSuspensions = (
  c: Pick<ContratSuspendable, 'name' | 'modified' | 'status'>,
  suspensions: Partial<Suspension>[],
): Promise<unknown> => resourceUpdate(CONTRAT, c.name, { modified: c.modified, status: c.status, suspensions });

/** Les mois déjà validés que ces jours touchent, le plus ancien d'abord. `au` vide : tous ceux qui suivent. */
export async function moisDejaValides(du: string, au: string | null): Promise<Mois[]> {
  const runs = await resource<{ period_year: string; period_month: string }[]>(
    'Payroll Run',
    ['period_year', 'period_month'],
    { status: ['not in', ['', 'Preparation', 'Annulee']] },
    'period_year, period_month',
  );
  const mois = runs.map((r) => `${r.period_year}-${r.period_month}`);
  return [...new Set(mois)]
    .filter((m) => m >= du.slice(0, 7) && (!au || m <= au.slice(0, 7)))
    .map((m) => ({ annee: m.slice(0, 4), mois: m.slice(5) }));
}
/** Les adresses des pièces jointes à ce contrat. Une décision qui n'y est pas n'est lisible que de qui l'a déposée. */
export const piecesDuContrat = async (contrat: string): Promise<string[]> =>
  (
    await resource<{ file_url: string }[]>('File', ['file_url'], {
      attached_to_doctype: CONTRAT,
      attached_to_name: contrat,
    })
  ).map((f) => f.file_url);
