/* ============================================================
   @emela/shared — Les réglages de la paie : qui a changé quoi, quand, et depuis quand cela vaut (MANDAT-G26).
   ------------------------------------------------------------
   Un taux se change seul, tracé. Ceux de la fin d'exercice, les comptes qui paient par téléphone et la boîte des menues
   dépenses se demandent, et une autre personne les accorde.
   ============================================================ */
import { method, writeMethod } from './frappe';

const API = 'benin_hr.api.config';

export type ValeurReglee = {
  value: string;
  /** Le nom du compte, quand la valeur est un numéro de compte. */
  label?: string | null;
  /** Le premier jour où elle vaut. */
  since: string;
  /** Qui l'a enregistrée ou accordée ; `null` : livrée avec le logiciel, personne ne l'a confirmée. */
  by: string | null;
  asked_by: string | null;
  on: string;
  source: string | null;
  /** Le premier mois de paie qui la lit, `2027-01` ; `null` : aucun bulletin ne la lit. */
  first_month: string | null;
};
export type DemandeReglage = {
  name: string;
  value: string;
  label?: string | null;
  since: string;
  by: string;
  on: string;
  source: string;
  mine: boolean;
  seen: string;
};
export type Reglage = {
  key: string;
  current: ValeurReglee | null;
  coming: ValeurReglee | null;
  pending: DemandeReglage | null;
};
export type CompteAuPlan = { number: string; name: string };
/** Un compte à donner avant la paie ; `operator: null` : celui des frais de l'opérateur. */
export type CompteManquant = { operator: 'MTN' | 'Celtiis' | null; people: number };
export type Reglages = {
  rates: Reglage[];
  year_end: Reglage[];
  /** `choices` : vide pour qui ne demande pas. */
  accounts: (Reglage & { choices: CompteAuPlan[] })[];
  petty: Reglage;
  missing: CompteManquant[];
  can_ask: boolean;
  can_ask_petty: boolean;
  can_decide_petty: boolean;
};
export const getReglages = (): Promise<Reglages> => method(`${API}.get_settings`);
export const getComptesManquants = (): Promise<CompteManquant[]> => method(`${API}.get_missing_accounts`);

/** Le nom de chaque réglage à l'écran, et sa clé au serveur : la page ne montre jamais la clé. */
export const CLES_REGLAGE = {
  diviseur: 'PAYROLL.YEAR_END.LEAVE_DIVISOR',
  treizieme: 'PAYROLL.YEAR_END.THIRTEENTH_MONTH',
  mtn: 'PAYROLL.ACCOUNT.PAYMENT_MOBILE_MTN',
  celtiis: 'PAYROLL.ACCOUNT.PAYMENT_MOBILE_CELTIIS',
  frais: 'PAYROLL.ACCOUNT.PAYMENT_FEES',
  boite: 'PAYROLL.PETTY_CASH.AMOUNT',
} as const;
export type NomReglage = keyof typeof CLES_REGLAGE;
export const nomDuReglage = (cle: string): NomReglage =>
  (Object.keys(CLES_REGLAGE) as NomReglage[]).find((nom) => CLES_REGLAGE[nom] === cle)!;

export type CorpsReglage = {
  reglage?: string;
  valeur?: string;
  depuis?: string;
  source?: string;
  demande?: string;
  lu?: string;
};
const decider = (decision: string) => (c: CorpsReglage) =>
  writeMethod(`${API}.decide_setting`, { name: c.demande, decision, seen: c.lu });
const GESTES: Record<string, [(keyof CorpsReglage)[], (c: CorpsReglage) => Promise<unknown>]> = {
  demander_reglage: [
    ['reglage', 'valeur', 'source'],
    (c) =>
      writeMethod(`${API}.request_setting`, {
        parameter_key: CLES_REGLAGE[c.reglage as NomReglage],
        // « 50 000 » se lit 50000 ; le serveur refuse tout autre signe.
        parameter_value: c.reglage === 'boite' ? c.valeur?.replace(/\s/g, '') : c.valeur,
        effective_from: c.depuis ?? '', // la boîte change le jour de l'accord : elle n'a pas de date
        source: c.source,
      }),
  ],
  accorder_reglage: [['demande', 'lu'], decider('approve')],
  refuser_reglage: [['demande', 'lu'], decider('reject')],
  retirer_reglage: [['demande', 'lu'], decider('withdraw')],
};
export const gesteReglageComplet = (geste: unknown, c: CorpsReglage): geste is string =>
  typeof geste === 'string' &&
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste][0].every((cle) => Boolean(c[cle])) &&
  (!c.reglage || Object.hasOwn(CLES_REGLAGE, c.reglage));
export const faireGesteReglage = (geste: string, c: CorpsReglage): Promise<unknown> => GESTES[geste][1](c);
