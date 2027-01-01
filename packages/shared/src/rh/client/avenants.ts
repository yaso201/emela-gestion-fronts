/* ============================================================
   @emela/shared — Corriger un contrat signé, par un avenant.
   ------------------------------------------------------------
   Ce qui est signé ne se réécrit pas. Les dates, le type et une suspension
   se corrigent par un avenant : la RH le propose, la direction l'approuve,
   la RH ou la paie l'applique. Le salaire, lui, garde son propre chemin.
   ============================================================ */
import { resource, resourceCreate, resourceUpdate } from './frappe';

const AVENANT = 'Avenant';
export type StatutAvenant = 'Brouillon' | 'Valide RH' | 'Valide Direction' | 'Signe' | 'Applique' | 'Rejete';
export type Avenant = {
  name: string;
  modified: string;
  contract: string;
  employee: string;
  amendment_type: 'Contrat' | 'Suspension';
  status: StatutAvenant;
  effective_date: string;
  reason: string;
  document: string | null;
  new_contract_type: string | null;
  new_start_date: string | null;
  new_end_date: string | null;
  new_paid_percent: number;
  suspension: string | null;
  suspension_removed: 0 | 1;
  validated_by_hr: string | null;
};
const CHAMPS = [
  'name',
  'modified',
  'contract',
  'employee',
  'amendment_type',
  'status',
  'effective_date',
  'reason',
  'document',
  'new_contract_type',
  'new_start_date',
  'new_end_date',
  'new_paid_percent',
  'suspension',
  'suspension_removed',
  'validated_by_hr',
];
/** Les corrections de contrat pas encore appliquées, la plus ancienne d'abord. */
export const getCorrections = (): Promise<Avenant[]> =>
  resource(
    AVENANT,
    CHAMPS,
    { amendment_type: ['in', ['Contrat', 'Suspension']], status: ['not in', ['Applique', 'Rejete']] },
    'creation',
  );
export type Correction = Partial<Omit<Avenant, 'name' | 'modified' | 'status'>> & { contract: string };
/** Écrit l'avenant, et l'envoie à la direction. */
export async function proposerCorrection(c: Correction): Promise<void> {
  const ne = await resourceCreate<Avenant>(AVENANT, { ...c });
  await avancerCorrection(ne, ['Valide RH']);
}
/** Fait passer l'avenant par ces étapes, dans l'ordre. `modified` : la version que la personne a lue. */
export async function avancerCorrection(a: Pick<Avenant, 'name' | 'modified'>, etapes: StatutAvenant[]): Promise<void> {
  let { modified } = a;
  for (const status of etapes) ({ modified } = await resourceUpdate<Avenant>(AVENANT, a.name, { status, modified }));
}
