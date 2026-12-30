/* ============================================================
   @emela/shared — Suspendre un contrat, puis le reprendre.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G14/CONTRAT-API-RAPPELS.md, §5. Les périodes
   vivent dans la fiche du contrat, et s'écrivent avec elle. La version lue
   (`modified`) repart avec l'écriture : le serveur refuse si quelqu'un a
   touché le contrat entre-temps.
   ============================================================ */
import { fiche, resourceUpdate } from './frappe';
import type { ContractStatus } from '../types';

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
