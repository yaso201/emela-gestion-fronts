/* ============================================================
   @emela/shared — Le compte de congés du salarié connecté : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. Un seul compte,
   celui de HRMS : le bulletin, le solde de tout compte et cette page
   lisent le même. Un congé à cheval sur deux années est une demande.
   ============================================================ */
import type { LeaveRequest } from '../../types';
import { jourFr } from '../vacataires-textes';
import { method } from './frappe';

/** En jours. `total_days` : acquis et reportés ; `remaining_days` : le solde. */
export type CompteConges = {
  leave_type: string;
  total_days: number;
  remaining_days: number;
  acquired: number;
  carried: number;
  taken: number;
  lost: number;
  pending: number;
};
export const getMesComptesConges = async (): Promise<CompteConges[]> =>
  (await method<{ leave_balance: CompteConges[] }>('benin_hr.api.cockpit.get_leave_summary')).leave_balance;

const ETATS: Record<string, LeaveRequest['status']> = {
  Open: 'pending',
  Approved: 'approved',
  Rejected: 'rejected',
  Cancelled: 'cancelled',
};
type CongeLu = {
  name: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  total_leave_days: number;
  status: string;
};
export const getMesConges = async (): Promise<LeaveRequest[]> =>
  (await method<CongeLu[]>('benin_hr.api.self_requests.get_my_leaves')).map((c) => ({
    id: c.name,
    type: c.leave_type,
    period: `${jourFr(c.from_date)} → ${jourFr(c.to_date)}`,
    end: c.to_date,
    days: c.total_leave_days,
    status: ETATS[c.status] ?? 'pending',
  }));

const jours = (n: number): string => `${n.toLocaleString('fr-FR')} j`;
/** « Acquis 22 j, reportés 5 j, pris 7 j » : ce qui est à zéro ne se dit pas. */
export const direCompteConges = (c: CompteConges): string =>
  [
    `Acquis ${jours(c.acquired)}`,
    c.carried && `reportés de l’année d’avant ${jours(c.carried)}`,
    c.taken && `pris ${jours(c.taken)}`,
    c.lost && `perdus ${jours(c.lost)}`,
    c.pending && `demandés, pas encore accordés ${jours(c.pending)}`,
  ]
    .filter(Boolean)
    .join(', ');
