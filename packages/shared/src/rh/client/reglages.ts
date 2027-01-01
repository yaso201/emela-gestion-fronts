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
export type CompteManquant = { operator: 'MTN' | 'Celtiis' | 'Banque' | null; people: number };
/** Le compte de banque de l'université, tel que l'ordre de virement l'imprime. Il se demande d'un bloc. */
export type CompteBanque = { bank: string; branch: string; address: string; holder: string; number: string };
export type Reglages = {
  rates: Reglage[];
  year_end: Reglage[];
  leave: Reglage;
  /** Le calendrier des congés est relié à l’université : sans lui, aucun congé ne se demande. */
  leave_ready: boolean;
  /** `choices` : vide pour qui ne demande pas. */
  accounts: (Reglage & { choices: CompteAuPlan[] })[];
  bank: Reglage;
  signatories: Reglage;
  petty: Reglage;
  missing: CompteManquant[];
  can_ask: boolean;
  can_ask_petty: boolean;
  /** La direction seule accorde ce qui dit d’où l’argent sort. */
  can_decide_money: boolean;
};
export const getReglages = (): Promise<Reglages> => method(`${API}.get_settings`);
export type JourFerie = { date: string; name: string };
/** Une année de jours fériés ; `pending.days` : l'année entière, telle que la demande la ferait. */
export type Calendrier = {
  year: number;
  days: JourFerie[];
  last: Pick<ValeurReglee, 'by' | 'asked_by' | 'on' | 'source'> | null;
  pending: (Omit<DemandeReglage, 'value'> & { days: (JourFerie & { change: 'added' | 'removed' | null })[] }) | null;
  can_ask: boolean;
};
export const getCalendrier = (annee: number): Promise<Calendrier> =>
  method('benin_hr.api.holidays.get_calendar', { year: String(annee) });
/** L'employeur, tel que nos papiers l'impriment. Une case vide reste vide au papier. */
export type Employeur = {
  fields: Record<NomEmployeur, string>;
  seen: string;
  by: string | null;
  on: string | null;
  can_write: boolean;
};
export const getEmployeur = (): Promise<Employeur> => method(`${API}.get_employer`);
export const getComptesManquants = (): Promise<CompteManquant[]> => method(`${API}.get_missing_accounts`);

/** Le nom de chaque réglage à l'écran, et sa clé au serveur : la page ne montre jamais la clé. */
export const CLES_REGLAGE = {
  diviseur: 'PAYROLL.YEAR_END.LEAVE_DIVISOR',
  treizieme: 'PAYROLL.YEAR_END.THIRTEENTH_MONTH',
  dimanches: 'PAYROLL.LEAVE.SUNDAYS_OFF',
  compte_banque: 'PAYROLL.ACCOUNT.PAYMENT_BANK',
  mtn: 'PAYROLL.ACCOUNT.PAYMENT_MOBILE_MTN',
  celtiis: 'PAYROLL.ACCOUNT.PAYMENT_MOBILE_CELTIIS',
  frais: 'PAYROLL.ACCOUNT.PAYMENT_FEES',
  boite: 'PAYROLL.PETTY_CASH.AMOUNT',
  banque: 'PAYROLL.BANK.ACCOUNT',
  signataires: 'PAYROLL.BANK.SIGNATORIES',
} as const;
export type NomReglage = keyof typeof CLES_REGLAGE;
export const nomDuReglage = (cle: string): NomReglage =>
  (Object.keys(CLES_REGLAGE) as NomReglage[]).find((nom) => CLES_REGLAGE[nom] === cle)!;

/** Les cases de l'employeur, et leur nom à l'écran. */
export const EMPLOYEUR = {
  raison_sociale: 'Nom complet',
  sigle: 'Sigle',
  forme_juridique: 'Forme juridique',
  ifu: 'IFU',
  cnss_employeur: 'Numéro d’employeur à la CNSS',
  rccm: 'RCCM',
  adresse: 'Adresse',
  boite_postale: 'Boîte postale',
  ville: 'Ville',
  pays: 'Pays',
  telephone: 'Téléphone',
  email: 'Courriel',
  site_web: 'Site web',
  signataire_nom: 'Nom de qui signe',
  signataire_fonction: 'Fonction de qui signe',
  lieu_emission: 'Ville écrite après « Fait à »',
} as const;
export type NomEmployeur = keyof typeof EMPLOYEUR;
const SIGNATURES = ['signe_1', 'signe_2', 'signe_3', 'signe_4'] as const;
const FERIE = ['annee', 'jour', 'nom', 'ancien'] as const;
const BANQUE = ['banque', 'agence', 'adresse_banque', 'titulaire', 'numero'] as const;

export type CorpsReglage = {
  reglage?: string;
  valeur?: string;
  depuis?: string;
  source?: string;
  demande?: string;
  lu?: string;
} & Partial<
  Record<(typeof BANQUE)[number] | (typeof SIGNATURES)[number] | (typeof FERIE)[number] | NomEmployeur, string>
>;
export const CHAMPS_REGLAGE: (keyof CorpsReglage)[] = [
  'reglage',
  'valeur',
  'depuis',
  'source',
  'demande',
  'lu',
  ...BANQUE,
  ...SIGNATURES,
  ...FERIE,
  ...(Object.keys(EMPLOYEUR) as NomEmployeur[]),
];
const decider = (decision: string) => (c: CorpsReglage) =>
  writeMethod(`${API}.decide_setting`, { name: c.demande, decision, seen: c.lu });
const demanderFerie = (c: CorpsReglage) =>
  writeMethod('benin_hr.api.holidays.request_holiday', {
    year: c.annee,
    day: c.jour,
    name: c.nom,
    old_day: c.ancien,
    source: c.source,
  });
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
  demander_banque: [
    [...BANQUE, 'depuis', 'source'],
    (c) =>
      writeMethod(`${API}.request_setting`, {
        parameter_key: CLES_REGLAGE.banque,
        parameter_value: JSON.stringify({
          bank: c.banque,
          branch: c.agence,
          address: c.adresse_banque,
          holder: c.titulaire,
          number: c.numero,
        } satisfies Record<keyof CompteBanque, string | undefined>),
        effective_from: c.depuis,
        source: c.source,
      }),
  ],
  demander_signataires: [
    ['signe_1', 'depuis', 'source'],
    (c) =>
      writeMethod(`${API}.request_setting`, {
        parameter_key: CLES_REGLAGE.signataires,
        parameter_value: JSON.stringify(SIGNATURES.map((cle) => c[cle]).filter(Boolean)),
        effective_from: c.depuis,
        source: c.source,
      }),
  ],
  ajouter_ferie: [['annee', 'jour', 'nom', 'source'], demanderFerie],
  deplacer_ferie: [['annee', 'ancien', 'jour', 'nom', 'source'], demanderFerie],
  retirer_ferie: [['annee', 'ancien', 'source'], demanderFerie],
  // Une case vidée part vide : elle le sera au papier. `lu` manque quand personne n'a encore rien écrit.
  ecrire_employeur: [
    ['raison_sociale'],
    (c) =>
      writeMethod(`${API}.save_employer`, {
        fields: JSON.stringify(
          Object.fromEntries((Object.keys(EMPLOYEUR) as NomEmployeur[]).map((nom) => [nom, c[nom] ?? ''])),
        ),
        seen: c.lu ?? '',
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
