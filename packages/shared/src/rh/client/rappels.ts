/* ============================================================
   @emela/shared — Les rappels de paie : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G14/CONTRAT-API-RAPPELS.md. Un rappel règle
   ce qu'un mois validé a payé en moins, ou en trop. Le serveur propose,
   compte et dit qui peut faire quoi ; rien n'est calculé ici.
   ============================================================ */
import { method, writeMethod } from './frappe';

const RAPPELS = 'benin_hr.api.rappels';

export type StatutRappel = 'Demande' | 'Approuve' | 'Solde' | 'Rejete';
export type Rappel = {
  name: string;
  employee: string;
  employee_name: string | null;
  origin_year: string;
  origin_month: string;
  /** Un brut ; négatif pour un trop-perçu. */
  amount: number;
  monthly_cap: number;
  proposed_amount: number;
  proposal_code: string;
  reason: string;
  document: string | null;
  status: StatutRappel;
  requested_by: string | null;
  approved_by: string | null;
  passed_amount: number;
  remaining_amount: number;
  allowed_actions: ('approve' | 'reject')[];
  /** Depuis G15 : le montant n'est pas celui du calcul, l'approbation demande un motif, gardé au dossier. */
  needs_reason?: boolean;
  /** Depuis G15 : les déclarations d'heures que ce rappel paie. */
  overtime?: string[];
};
export type Proposition = {
  /** `null` : le système ne sait pas. L'écran demande le montant, il n'affiche pas 0. */
  amount: number | null;
  code: string;
  reason: string;
  due: number | null;
  paid: number | null;
  already_requested: number;
  rappels: { name: string; amount: number; status: StatutRappel }[];
  /** Depuis G15 : les heures validées de ce mois que rien ne paie. */
  overtime?: string[];
};
export type DemandeRappel = {
  employee: string;
  annee: string;
  mois: string;
  montant: number;
  motif: string;
  piece?: string;
  plafond?: number;
  heures?: string[];
};

/** Tout ce que la liste montre d'une demande : la personne qui approuve l'a lu, et n'approuve rien d'autre. */
export const repereDuRappel = (r: Rappel): string =>
  JSON.stringify([
    r.employee,
    r.origin_year,
    r.origin_month,
    r.amount,
    r.monthly_cap,
    r.reason,
    r.document,
    r.proposal_code,
    r.proposed_amount,
    r.requested_by,
    r.overtime,
  ]);

export const getRappels = (employee?: string): Promise<Rappel[]> =>
  method(`${RAPPELS}.list_rappels`, employee ? { employee } : {});
export const proposerRappel = (employee: string, annee: string, mois: string): Promise<Proposition> =>
  method(`${RAPPELS}.propose_rappel`, { employee, period_year: annee, period_month: mois });
export const demanderRappel = (d: DemandeRappel): Promise<Rappel> =>
  writeMethod(`${RAPPELS}.request_rappel`, {
    employee: d.employee,
    period_year: d.annee,
    period_month: d.mois,
    amount: d.montant,
    reason: d.motif,
    document: d.piece,
    monthly_cap: d.plafond,
    overtime: d.heures?.length ? d.heures : undefined,
  });
/** `expected_amount` : le montant lu par la personne ; le serveur le compare sous son verrou. Avant G15, il ignore les deux. */
export const approuverRappel = (rappel: string, expected_amount: number, reason?: string): Promise<Rappel> =>
  writeMethod(`${RAPPELS}.approve_rappel`, { rappel, expected_amount, reason });
/** Un rappel du même mois que ce rejet rend faux. `proposed_now` : `null`, le calcul ne sait plus. */
export type ARevoir = { name: string; status: StatutRappel; amount: number; proposed_now: number | null };
export const rejeterRappel = (rappel: string, reason: string): Promise<Rappel & { to_review?: ARevoir[] }> =>
  writeMethod(`${RAPPELS}.reject_rappel`, { rappel, reason });

export type PersonneTrouvee = { employee: string; employee_name: string; active: boolean };
/** Vingt personnes au plus, les présentes d'abord. Sans texte : personne. */
export const chercherPersonnes = (text: string): Promise<PersonneTrouvee[]> =>
  method('benin_hr.api.primes.search_employees', { text });
/** Une personne par son matricule. */
export const trouverPersonne = async (employee: string): Promise<PersonneTrouvee | undefined> =>
  (await chercherPersonnes(employee)).find((p) => p.employee === employee);
