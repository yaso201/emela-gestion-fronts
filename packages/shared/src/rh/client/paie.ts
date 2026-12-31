/* ============================================================
   @emela/shared — Le mois de paie : les appels au serveur.
   ------------------------------------------------------------
   Contrats : corpus, gestion/G03/CONTRAT-API-CYCLE.md et
   gestion/G05/CONTRAT-API-PAIEMENT.md. Rien n'est calculé ici : ni total,
   ni part, ni différence. Le serveur dit aussi qui peut faire quoi.
   ============================================================ */
import { method, resource, resourceCreate, resourceUpdate, writeMethod } from './frappe';
import type { PayrollRunStatus } from '../types';

const CYCLE = 'benin_hr.api.payroll_cycle';
const JOURNAL = 'benin_hr.api.payroll_journal';

/** Une personne citée par un compte rendu, avec le code du serveur et sa raison. */
export type Signalement = {
  employee: string;
  employee_name: string;
  code?: string;
  reason?: string;
  [cle: string]: unknown;
};
export type Ecart = Signalement & { code: string; accepted?: string | null };

export type CompteRendu = {
  at: string;
  by: string;
  created: number;
  updated: number;
  removed: number;
  skipped: Signalement[];
  warnings: Signalement[];
  vacataires: Signalement[];
  deferred_acomptes: Signalement[];
  carried_acomptes: Signalement[];
  unpaid_overtime: Signalement[];
  pay_changes: Signalement[];
  /** Depuis G14. */
  arrears?: Signalement[];
  duplicate_primes?: { prime_type: string; target: string; effective_from: string; primes: string[] }[];
  /** Versées sans compter les jours. `partial` : la personne n'a pas fait tout le mois. */
  whole_primes?: { employee: string; employee_name: string; label: string; partial: boolean }[];
  previous_month: { payroll_run: string; status: string; gaps: Ecart[] } | null;
};

export type Campagne = {
  exists: true;
  payroll_run: string;
  period_month: string;
  period_year: string;
  status: PayrollRunStatus;
  slips_count: number;
  totals: { gross: number; net: number; employer_cost: number };
  validated_by_finance: string | null;
  validated_by_direction: string | null;
  allowed_actions: string[];
  /** Tous les noms que le serveur sait dire (G14). Absent : il ne connaît ni `transmit` ni `cancel_transmitted`. */
  known_actions?: string[];
  returns: { at: string; by: string; from_status: PayrollRunStatus; reason: string }[];
  /** Les montants lus avec la page. Un geste le renvoie tel quel ; il change dès qu'un franc bouge (G14). */
  month_fingerprint?: string;
  accepted_gaps: { at: string; by: string; reason: string; gaps: Signalement[] }[];
  last_generation: CompteRendu | null;
};

/** Un mois sans campagne vivante : ce n'est pas une erreur. */
export type MoisVide = Pick<Campagne, 'period_month' | 'period_year' | 'allowed_actions' | 'known_actions'> & {
  exists: false;
};

/** Une campagne par son nom, ou la campagne vivante d'un mois. */
export const getCampagne = (
  cible: { campagne: string } | { annee: string; mois: string },
): Promise<Campagne | MoisVide> =>
  method(
    `${CYCLE}.get_cycle`,
    'campagne' in cible ? { payroll_run: cible.campagne } : { period_year: cible.annee, period_month: cible.mois },
  );

export type LigneBulletin = {
  name: string;
  employee: string;
  employee_name: string;
  /** Absents si le compte n'a pas le droit de voir les montants. */
  gross_salary?: number;
  net_salary?: number;
  paid_days: number;
  month_days: number;
};
/** Les bulletins, à la demande : la page du mois n'en porte aucun montant. */
export const getBulletins = async (campagne: string): Promise<LigneBulletin[]> =>
  (await method<{ slips?: LigneBulletin[] }>(`${CYCLE}.get_cycle`, { payroll_run: campagne, with_slips: '1' })).slips ??
  [];

/** Ce que la personne a sous les yeux : statut, date de la génération, nombre de bulletins. Un geste le porte ; s'il a changé, il ne part pas. */
export const repereDuMois = (c: Campagne): string => [c.status, c.last_generation?.at ?? '', c.slips_count].join('|');

/** Les rôles de la personne connectée. Illisibles, elle n'en a aucun : l'écran ne montre alors aucun bouton. */
export async function getMesRoles(): Promise<string[]> {
  try {
    const uid = await method<string>('frappe.auth.get_logged_user');
    return await method<string[]>('frappe.core.doctype.user.user.get_roles', { uid });
  } catch {
    return [];
  }
}
const aUnRole = async (...roles: string[]): Promise<boolean> => {
  const siens = await getMesRoles();
  return roles.some((r) => siens.includes(r));
};

/** La personne qui paie : elle seule écrit un paiement. Le serveur le vérifie à chaque geste. */
export const estPayeur = (): Promise<boolean> => aUnRole('Payment Manager');
/** Qui demande un rappel. Le profil « paie » ne suffit pas : la personne qui paie le porte aussi, et elle approuve. */
export const demandeDesRappels = (): Promise<boolean> =>
  aUnRole('Payment User', 'Payroll User', 'HR Manager', 'System Manager');

/** Le gestionnaire RH ne voit pas les campagnes de moins de cinq bulletins : l'absence d'un mois n'y prouve rien. */
export const voitTousLesMois = (): Promise<boolean> =>
  aUnRole(
    'HR Manager',
    'Payroll User',
    'Payment User',
    'Payment Manager',
    'Accounts User',
    'Director',
    'System Manager',
  );

/** Qui saisit une prime. La direction les lit, sans plus. */
export const tientLesPrimes = (): Promise<boolean> =>
  aUnRole('HR User', 'Payroll User', 'Payment User', 'System Manager');

/** Les profils qui lisent les montants de chacun, à l'écran comme dans les routes : la paie, et la direction (DEC-386).
 *  Lire n'est pas agir : les gestes ont leurs propres droits. La comptabilité garde des totaux. */
export const VOIENT_LES_MONTANTS = ['paie', 'dir'];

/** Les gestes à montrer. Le serveur les dit ; l'écran ne complète que ce qu'un serveur d'avant G14 ne sait pas dire :
 *  envoyer en comptabilité (les rôles de `cancel` sur un mois émis) et annuler une paie transmise. */
export async function gestesPermis(campagne: Campagne | MoisVide, profils: string[]): Promise<string[]> {
  const permis = campagne.allowed_actions;
  if (campagne.known_actions || !campagne.exists) return permis;
  if (campagne.status === 'Generee' && permis.includes('cancel')) return ['transmit', ...permis];
  // Le profil « paie » réunit trois rôles ; un seul annule une paie transmise.
  if (campagne.status === 'Transmise ERPNext' && profils.includes('paie') && (await estPayeur()))
    return [...permis, 'cancel_transmitted'];
  return permis;
}

/** Comptes → noms des personnes. Un compte illisible n'a pas de nom : la page dit alors « une autre personne ». */
export async function getNomsComptes(comptes: (string | null | undefined)[]): Promise<Record<string, string>> {
  const uniques = [...new Set(comptes.filter(Boolean))];
  if (!uniques.length) return {};
  const lus = await resource<{ name: string; full_name: string }[]>('User', ['name', 'full_name'], {
    name: ['in', uniques],
  }).catch(() => []);
  return Object.fromEntries(lus.map((u) => [u.name, u.full_name]));
}

/** Ce qui n'est plus d'accord avec les fiches, et l'empreinte de cette liste-là. */
export const getEcarts = (campagne: string): Promise<{ gaps: Ecart[]; fingerprint: string }> =>
  method(`${CYCLE}.get_gaps`, { payroll_run: campagne });

export type Corps = {
  campagne?: string;
  annee?: string;
  mois?: string;
  motif?: string;
  empreinte?: string;
  lu?: string;
};

/** Un geste de l'écran → la fonction du serveur. Les noms sont ceux de `allowed_actions`. */
const GESTES: Record<string, [string, (c: Corps) => Record<string, unknown>]> = {
  open: [`${CYCLE}.open_cycle`, (c) => ({ period_month: c.mois, period_year: c.annee })],
  generate: [`${CYCLE}.generate_slips`, () => ({})],
  validate_finance: [`${CYCLE}.validate_cycle`, (c) => ({ step: 'finance', month_fingerprint: c.lu })],
  validate_direction: [
    `${CYCLE}.validate_cycle`,
    (c) => ({ step: 'direction', reason: c.motif, fingerprint: c.empreinte, month_fingerprint: c.lu }),
  ],
  accept_gaps: [`${CYCLE}.accept_gaps`, (c) => ({ reason: c.motif, fingerprint: c.empreinte })],
  issue: [`${CYCLE}.issue_slips`, (c) => ({ month_fingerprint: c.lu })],
  return: [`${CYCLE}.return_cycle`, (c) => ({ reason: c.motif })],
  cancel: [`${CYCLE}.cancel_cycle`, (c) => ({ reason: c.motif, month_fingerprint: c.lu })],
  transmit: [`${JOURNAL}.transmit_run`, (c) => ({ month_fingerprint: c.lu })],
  cancel_transmitted: [`${JOURNAL}.cancel_transmitted_run`, (c) => ({ reason: c.motif, month_fingerprint: c.lu })],
};
export const estUnGeste = (geste: unknown): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste);

export const faireGeste = (geste: string, corps: Corps): Promise<{ status: PayrollRunStatus }> => {
  const [fonction, arguments_] = GESTES[geste];
  return writeMethod(fonction, { ...(geste === 'open' ? {} : { payroll_run: corps.campagne }), ...arguments_(corps) });
};

// ---------------------------------------------------------------- contrôle du mois

export type LigneControle = {
  code: string;
  message: string;
  count: number;
  run?: string;
  pieces?: string[];
  account?: string;
  expected?: number;
  found?: number;
  gap?: number;
  total?: number;
};
export type Controle = {
  period_label: string;
  payroll_runs: string[];
  balanced: boolean;
  complete: boolean;
  slips: Record<string, number>;
  declarations: { cnss: number; its: number; vps: number };
  payments: { total_net: number; total_paid: number; total_due: number };
  gaps: LigneControle[];
  pending: LigneControle[];
  /** À relire par quelqu'un, sans bloquer le mois. Absent d'un serveur d'avant G05-B. */
  to_check?: LigneControle[];
  /** La liste pour la paie, et la direction ; le nombre seul pour la comptabilité. */
  cancelled_payments:
    | number
    | { journal_entry: string; reverse_journal_entry: string; total: number; by: string; at: string; reason: string }[];
};
export const getControle = (annee: string, mois: string): Promise<Controle> =>
  method('benin_hr.api.payroll_payment.get_month_control', { period_year: annee, period_month: mois });

// ------------------------------------------------------------------------- primes

export type Prime = {
  name: string;
  prime_type: string;
  target_type: 'Salarié' | 'Groupe' | 'Catégorie salariale';
  target_employee: string | null;
  target_group: string | null;
  target_category: string | null;
  amount_type: 'Fixe' | 'Pourcentage';
  amount: number;
  percent: number;
  effective_from: string;
  effective_to: string | null;
  is_active: 0 | 1;
  /** Versée entière : les jours d'absence ne la réduisent pas. */
  paid_whole: 0 | 1;
  whole_reason: string | null;
};
export type NouvellePrime = Pick<Prime, 'prime_type' | 'target_type' | 'amount_type' | 'effective_from'> &
  Partial<
    Pick<
      Prime,
      'target_employee' | 'target_group' | 'amount' | 'percent' | 'paid_whole' | 'whole_reason' | 'effective_to'
    >
  >;

/** Le premier mois plein qui la verse, « 2027-06 » : le serveur la compte si elle est en vigueur le premier jour payé. */
export const premierMois = (p: Pick<Prime, 'effective_from'>): string => {
  const [a, m, j] = p.effective_from.split('-').map(Number);
  return new Date(Date.UTC(a, j > 1 ? m : m - 1, 1)).toISOString().slice(0, 7);
};
/** Celles qui seraient versées si celle-ci s'arrêtait : même type, encore en vigueur. */
export const remplacantes = (p: Prime, toutes: Prime[], aujourdhui: string): Prime[] =>
  toutes.filter(
    (q) =>
      q.name !== p.name &&
      q.is_active &&
      q.prime_type === p.prime_type &&
      (!q.effective_to || q.effective_to >= aujourdhui),
  );

const CHAMPS_PRIME = [
  'name',
  'prime_type',
  'target_type',
  'target_employee',
  'target_group',
  'target_category',
  'amount_type',
  'amount',
  'percent',
  'effective_from',
  'effective_to',
  'is_active',
  'paid_whole',
  'whole_reason',
];
const lirePrimes = (filtre: Partial<Prime> | unknown[]): Promise<Prime[]> =>
  resource('Prime Assignment', CHAMPS_PRIME, filtre, 'effective_from desc');

export type CiblePrime = { salarie: string } | { groupe: string };

/** Les primes d'un groupe, ou celles d'un salarié : les siennes, celles de ses groupes, celles de sa catégorie. */
export async function getPrimes(cible: CiblePrime): Promise<Prime[]> {
  if ('groupe' in cible) return lirePrimes({ target_group: cible.groupe });
  const [fiches, membres] = await Promise.all([
    resource<{ custom_salary_category?: string }[]>('Employee', ['custom_salary_category'], { name: cible.salarie }),
    resource<{ name: string }[]>('Prime Group', ['name'], [['Prime Group Member', 'employee', '=', cible.salarie]]),
  ]);
  const categorie = fiches[0]?.custom_salary_category;
  const groupes = [...new Set(membres.map((g) => g.name))];
  const listes = await Promise.all([
    lirePrimes({ target_employee: cible.salarie }),
    ...groupes.map((g) => lirePrimes({ target_group: g })),
    ...(categorie ? [lirePrimes({ target_category: categorie })] : []),
  ]);
  return listes.flat();
}
export const getTypesPrime = (): Promise<{ code: string; prime_name: string; is_active: 0 | 1 }[]> =>
  resource('Prime Type', ['code', 'prime_name', 'is_active'], {}, 'prime_name');
export const getGroupesPrime = async (): Promise<string[]> =>
  (await resource<{ name: string }[]>('Prime Group', ['name'], {}, 'name')).map((g) => g.name);
export const affecterPrime = (prime: NouvellePrime): Promise<{ name: string }> =>
  resourceCreate('Prime Assignment', { ...prime, is_active: 1 });
/** Les personnes qui ont déjà une prime de ce type ce mois-là : la nouvelle la remplace, ou ne leur sera pas versée. */
export type EffetPrime = {
  employee: string;
  employee_name: string;
  replaced: boolean;
  current: Pick<
    Prime,
    'name' | 'target_type' | 'target_group' | 'amount_type' | 'amount' | 'percent' | 'effective_from' | 'effective_to'
  >;
};
export const getEffetPrime = (p: NouvellePrime): Promise<EffetPrime[]> =>
  method('benin_hr.api.primes.preview_prime', {
    prime_type: p.prime_type,
    target_type: p.target_type,
    target: p.target_group ?? p.target_employee ?? '',
    effective_from: p.effective_from,
  });
export const getPrime = async (name: string): Promise<Prime | undefined> => (await lirePrimes({ name }))[0];
/** Dernier jour d'un mois « 2027-06 ». */
export const finDeMois = (mois: string): string => {
  const [a, m] = mois.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
/** Retire une prime saisie par erreur : elle disparaît. Le serveur refuse si un mois validé l'a payée. */
export const retirerPrime = (prime: string): Promise<unknown> =>
  writeMethod('benin_hr.api.primes.withdraw_prime', { prime });
/** Le début repart avec la fin : reçue seule, le serveur la compare à une date et rend une erreur 500. */
export const terminerPrime = (name: string, effective_from: string, effective_to: string): Promise<unknown> =>
  resourceUpdate('Prime Assignment', name, { effective_from, effective_to });

// ---------------------------------------------------------------------- acomptes

export type SoldeAcompte = {
  name: string;
  employee: string;
  employee_name: string | null;
  amount: number;
  status: string;
  repayment_year: string;
  repayment_month: string;
  retained_amount: number;
  remaining_amount: number;
};
/** Les acomptes pas encore soldés : ce qui en est retenu, ce qui reste. Rôles de la préparation seulement. */
export const getSoldesAcomptes = (): Promise<SoldeAcompte[]> => method(`${CYCLE}.acompte_balances`);
