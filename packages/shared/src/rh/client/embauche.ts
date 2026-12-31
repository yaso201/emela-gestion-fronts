/* ============================================================
   @emela/shared — Embaucher : les appels au serveur.
   ------------------------------------------------------------
   Une demande acceptée devient une fiche et un contrat au brouillon ; une
   autre personne approuve le contrat. Le numéro du campus arrive ensuite,
   et la paie ne l'attend pas. Contrat : corpus, gestion/G18.
   ============================================================ */
import { method, writeMethod } from './frappe';
import type { OnboardingContext, OnboardingRequest } from './frappe';

const EMBAUCHE = 'benin_hr.api.onboarding';

export type Manque = 'payment' | 'cnss' | 'ifu' | 'account';
export type FicheACompleter = Record<
  | 'company_email'
  | 'cell_number'
  | 'custom_cnss_number'
  | 'custom_ifu'
  | 'salary_mode'
  | 'bank_name'
  | 'bank_ac_no'
  | 'custom_mobile_money_operator'
  | 'custom_mobile_money_number'
  | 'modified',
  string | null
>;
export type ContratEmbauche = {
  name: string;
  status: string;
  contract_type: string;
  start_date: string;
  end_date: string | null;
  base_salary: number;
  work_permit_number: string | null;
  /** Ce que la personne a lu : un geste le renvoie, et le serveur refuse si le contrat a changé. */
  modified: string;
};
export type Embauche = OnboardingRequest & {
  hire?: {
    person_id: string | null;
    identity_pending: boolean;
    /** Son numéro est arrivé, pas son badge. */
    badge_pending: boolean;
    missing: Manque[];
    salary_category: string | null;
    contract: ContratEmbauche | null;
    /** Vide pour qui ne complète pas la fiche. */
    file: FicheACompleter | null;
    can_activate: boolean;
    can_correct: boolean;
    can_reopen: boolean;
  };
};
export type ContexteEmbauche = Omit<OnboardingContext, 'requests'> & {
  requests: Embauche[];
  /** La fonction de la personne, pour son badge : code et libellé. */
  affiliation_types: Record<string, string>;
};

export const getEmbauches = (): Promise<ContexteEmbauche> => method(`${EMBAUCHE}.get_onboarding_requests`);

export type TermesContrat = {
  contract_type?: string;
  start_date?: string;
  end_date?: string;
  base_salary?: number;
  work_permit_number?: string;
};
export const embaucher = (e: {
  name: string;
  gender: string;
  date_of_birth: string;
  person: Record<string, string>;
  contract: TermesContrat;
  /** Le matricule du vacataire que cette personne était : elle garde sa fiche et son numéro. */
  former?: string;
  /** Une autre personne de mêmes nom et date de naissance. */
  homonym?: 1;
}): Promise<{ employee: string; contract: string | null; identity_pending: boolean }> =>
  writeMethod(`${EMBAUCHE}.create_employee_from_request`, { ...e });

type Lu = { name: string; base_salary: number; modified: string };
/** `salary_category` : celle que la page a montrée, car elle ouvre des primes. */
export const activerContrat = (c: Lu & { salary_category: string }): Promise<unknown> =>
  writeMethod(`${EMBAUCHE}.activate_contract`, { ...c });
export const rouvrirContrat = (c: Lu): Promise<unknown> => writeMethod(`${EMBAUCHE}.reopen_contract`, { ...c });
export const corrigerContrat = (c: Lu & { terms: TermesContrat }): Promise<unknown> =>
  writeMethod(`${EMBAUCHE}.correct_contract`, { ...c });
export const completerFiche = (c: {
  name: string;
  person: Record<string, string>;
  modified: string;
}): Promise<unknown> => writeMethod(`${EMBAUCHE}.complete_file`, { ...c });
export const demanderNumero = (employee: string): Promise<unknown> =>
  writeMethod(`${EMBAUCHE}.request_identity`, { employee });
