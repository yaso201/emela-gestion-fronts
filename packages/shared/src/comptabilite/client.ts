/* ============================================================
   @emela/shared — La comptabilité à l'écran : les appels au serveur (MANDAT-G24).
   ------------------------------------------------------------
   Aucun montant n'est refait ici : ce qui s'affiche est ce que le serveur rend. Qui peut quoi, c'est le serveur aussi.
   ============================================================ */
import { method, writeMethod } from '../rh/client/frappe';
import { GESTES_BANQUE } from './banque';

const API = 'university_finance.api';
const BUREAU = `${API}.expense_desk`;
const LIRE = `${API}.compta_lecture`;
const MOIS = `${API}.period_closing`;
const NOTES = `${API}.expense_payment`;
const PONT = `${API}.accounting_bridge`;

// ------------------------------------------------------------------ l'accueil

export type Echeance = {
  impot: string;
  date: string;
  dans_jours: number;
  echeance: string | null;
  taux: string | null;
  domaine: string | null;
};
/** Des pièces sans écriture. `received`, `returned` : l'argent reçu des personnes, et celui qu'on leur a rendu ; la caisse n'en lit rien. */
export type SansEcriture = { count: number; since: string | null; received: number; returned: number };
export type Attente = { enabled: boolean } & Pick<SansEcriture, 'count' | 'since'> & Partial<SansEcriture & EnLigne>;
/** Les paiements en ligne que le prestataire dit payés, et que nous n'avons pas encore comptés : dans aucune liste, et dans aucun résultat. */
export type EnLigne = { online: number };
export type Accueil = {
  today: string;
  posting: Attente;
  expenses: { count: number; total: number; mine: number; late: number; oldest: string | null };
  claims: { count: number; total: number };
  /** `waiting` : les lignes expliquées qu'une autre personne doit valider ; `undoing` : celles dont l'explication est à défaire. */
  bank: {
    waiting: number;
    undoing: number;
    undoing_account: string | null;
    count: number;
    received: number;
    spent: number;
    oldest: string | null;
    last_day: string | null;
    /** Le compte de banque de la plus ancienne ligne sans explication. */
    account: string | null;
  };
  month: { month: string; label: string; others: number } | null;
  deadlines: Echeance[];
};
export const lireAccueil = (): Promise<Accueil> => method(`${LIRE}.read_today`);

// ------------------------------------------------------------------ les dépenses

export type Moyen = 'virement' | 'cheque' | 'especes' | 'prelevement';
export type PaiementFait = {
  name: string;
  way: Moyen | 'banque' | 'bureau';
  reference: string | null;
  date: string;
  /** La part de cette dépense ; `total` : ce que le paiement a sorti ; `others` : les autres dépenses qu'il règle. */
  amount: number;
  total: number;
  others: number;
  by: string | null;
  /** Annulé : il ne compte plus, et sa trace reste. */
  undone: { on: string; by: string; reason: string | null } | null;
  /** Le jour où il est rapproché du relevé. */
  on_statement: string | null;
  returned_on: string | null;
  return_reason: string | null;
  can_undo: boolean;
  can_return: boolean;
};
export type Depense = {
  name: string;
  supplier_name: string;
  object: string;
  more: number;
  account: string;
  number: string | null;
  date: string;
  due_date: string;
  amount: number;
  due: number;
  entered_by: string;
  entered_on: string;
  is_mine: boolean;
  is_late: boolean;
  pieces: { name: string; file_name: string }[];
  payments: PaiementFait[];
  reason: { text: string; by: string } | null;
  /** Pourquoi personne ne la paie ici, et où cela se règle. */
  blocked: string | null;
  can_pay: boolean;
  can_drop: boolean;
  who_can_pay: string;
};
export type EtatDepense = 'to_pay' | 'paid' | 'dropped';
export type Depenses = {
  state: EtatDepense;
  count: number;
  total: number;
  page: number;
  pages: number;
  rows: Depense[];
};
/** Un nom cherché va dans le corps, jamais dans une adresse que les serveurs notent. */
export const lireDepenses = (state: EtatDepense, page = 1, search = ''): Promise<Depenses> =>
  search
    ? writeMethod(`${BUREAU}.read_expenses`, { state, page, search })
    : method(`${BUREAU}.read_expenses`, { state, page: String(page) });

export type CompteArgent = { name: string; label: string; kind: 'Bank' | 'Cash' };
export type TiroirCaisse = { cashier: string; name: string; content: number; closed: boolean; is_mine: boolean };
export type Formulaire = {
  suppliers: { name: string; label: string }[];
  objects: { key: string; label: string }[];
  others: { name: string; label: string }[];
  accounts: CompteArgent[];
  /** `null` : ce site ne tient pas ses tiroirs. */
  drawers: TiroirCaisse[] | null;
  can_add_supplier: boolean;
  supplier_makers: string[];
  today: string;
};
export const lireFormulaire = (): Promise<Formulaire> => method(`${BUREAU}.read_form`);

export type NoteAPayer = {
  name: string;
  employee_name: string;
  date: string;
  amount: number;
  pieces: { name: string; file_name: string }[];
  can_pay: boolean;
  /** Après un décès : le nom à écrire sur le chèque. `payee_missing` : personne n'est encore désigné. */
  payee: string | null;
  payee_missing: boolean;
};
export const lireNotes = (): Promise<{ claims: NoteAPayer[]; accounts: CompteArgent[] }> =>
  method(`${NOTES}.list_claims_to_pay`);

// ------------------------------------------------------------------ le mois

export type PieceDuMois = {
  name: string;
  kind: string;
  doctype: string | null;
  text: string;
  day: string | null;
  amount: number | null;
  /** La ligne du relevé que cette pièce explique, tant que l'autre personne ne l'a pas validée. */
  line?: string;
  /** Le compte de banque où cette pièce se voit. */
  bank_account?: string;
  /** Cette explication en défait une autre : elle se lit avec les lignes expliquées. */
  undoes?: number;
};
export type PointDuMois = {
  code: string;
  level: 'bloquant' | 'a_justifier';
  message: string;
  count: number;
  amount?: number | null;
  details: PieceDuMois[];
};
export type EtatMois = {
  month: string;
  label: string;
  closed: boolean;
  by: string | null;
  on: string | null;
  reason: string | null;
};
type DernierGeste = { action: string; by: string; on: string; reason: string | null };
export type MoisLu = {
  month: string;
  label: string;
  closed: boolean;
  is_over: boolean;
  can_close: boolean;
  can_write: boolean;
  can_reopen: boolean;
  fingerprint: string;
  closers: string[];
  reopeners: string[];
  first_open: { month: string; label: string } | null;
  last: DernierGeste | null;
  /** Ce que l'on avait écrit en fermant le mois d'avant, s'il avait déjà tous les points de celui-ci. `more` : ceux qui ont grossi, avant puis maintenant. */
  before: {
    label: string;
    by: string;
    reason: string;
    more: { message: string; count: [number, number]; amount: [number, number] }[];
  } | null;
  lines: PointDuMois[];
};
export type Tableau = { fiscal_year: string; closed: boolean; closing_status: string | null; months: EtatMois[] };
export type Exercice = {
  name: string;
  start: string;
  end: string;
  state: 'past' | 'current' | 'next' | 'closed';
  /** Les mois finis qui restent à fermer, `AAAA-MM`. */
  open_months: string[];
  /** Un exercice clos, ou que plus aucun mois ne retient : son résultat, et ce que l'on peut en faire. `unwritten` : avant de le fermer, ce que ce
   *  résultat ne compte pas. */
  closing: {
    result: number;
    unwritten: (SansEcriture & EnLigne) | null;
    last: DernierGeste | null;
    can_close: boolean;
    can_reopen: boolean;
  } | null;
};
export const lireMois = (month: string): Promise<MoisLu> => method(`${LIRE}.read_month`, { month });
export const lireTableau = (fiscal_year = ''): Promise<Tableau> =>
  method(`${MOIS}.closing_board`, fiscal_year ? { fiscal_year } : {});
export const lireExercices = (): Promise<Exercice[]> => method(`${LIRE}.read_years`);

// ------------------------------------------------------------------ la comptabilité des versements (MANDAT-G27)

export const lireAttente = (): Promise<Attente> => method(`${PONT}.read_posting_notice`);
export type CompteDit = { number: string | null; name: string | null };
export type DemandeEcritures = {
  /** Allumer, éteindre ; ou `null` : changer un compte, dit par `account`. */
  enable: boolean | null;
  account: { for: string; before: CompteDit; after: CompteDit } | null;
  source: string;
  by: string;
  on: string;
  approved_by: string | null;
  approved_on: string | null;
};
export type Ecritures = {
  enabled: boolean;
  current: DemandeEcritures | null;
  pending: (DemandeEcritures & { name: string; mine: boolean; seen: string }) | null;
  /** Ce qui n'a pas de compte : « la caisse ». Rien ne s'allume tant qu'il en manque un. */
  missing: string[];
  /** Les comptes où elle écrit : « la banque », son numéro, et où il se choisirait. */
  accounts: (CompteDit & { field: string; for: string; choices: CompteDit[] })[];
  can_ask: boolean;
  can_decide: boolean;
  waiting: Required<Attente>;
};
export const lireEcritures = (): Promise<Ecritures> => method(`${PONT}.read_posting`);
export type Rattrapage = {
  from_date: string | null;
  to_date: string;
  waiting: SansEcriture;
  /** Le prochain lot. `moved` : les écritures qui prendront la date du jour, leur mois étant fermé ; `stop` : la première pièce qui l'arrêterait, et combien d'autres avec elle. */
  lot: {
    count: number;
    from_date: string;
    to_date: string;
    amount: number;
    kinds: { kind: string; count: number; amount: number }[];
    moved: number;
    stop: { kind: string; name: string; day: string; amount: number; cause: string; others: number } | null;
    seen: string;
  } | null;
  can_write: boolean;
};
export const lireRattrapage = (from_date?: string, to_date?: string): Promise<Rattrapage> =>
  method(`${PONT}.read_catch_up`, { ...(from_date && { from_date }), ...(to_date && { to_date }) });

// ------------------------------------------------------------------ les gestes

export type CorpsCompta = {
  fournisseur?: string;
  objet?: string;
  autre?: string;
  montant?: string;
  jour?: string;
  numero?: string;
  precision?: string;
  avant?: string;
  confirme?: boolean;
  /** Ce que la personne a vu, et écarté : combien de dépenses qui se ressemblent, ou le refus qui nomme les lignes du relevé. */
  vues?: string;
  depense?: string;
  reste?: string;
  moyen?: string;
  banque?: string;
  caisse?: string;
  reference?: string;
  tiroir?: string;
  paiement?: string;
  devenu?: string;
  motif?: string;
  nom?: string;
  telephone?: string;
  ifu?: string;
  note?: string;
  mois?: string;
  lu?: string;
  /** Une ligne du relevé, et les écritures qu'on lui donne : `[{doctype, name}]`, en texte. */
  ligne?: string;
  pieces?: string;
  /** L'empreinte du relevé que la personne a vu. */
  empreinte?: string;
  exercice?: string;
  /** Le compte que l'on demande de changer : `account_bank`. */
  champ?: string;
  /** La demande d'allumer, ou d'éteindre, la comptabilité des versements ; et les deux dates d'un rattrapage. */
  demande?: string;
  du?: string;
  au?: string;
  /** Le fichier, en base64. */
  contenu?: string;
};
export type ReponseCompta = Record<string, any>;
export type Geste = { exige: (keyof CorpsCompta)[]; faire: (c: CorpsCompta) => Promise<ReponseCompta> };
/** Le compte d'où part l'argent : une caisse pour des espèces, une banque sinon. */
const compteDe = (c: CorpsCompta) => (c.moyen === 'especes' ? c.caisse : c.banque);

const trancher = (decision: string): Geste => ({
  exige: ['demande', 'lu'],
  faire: (c) => writeMethod(`${PONT}.decide_posting`, { name: c.demande, decision, seen: c.lu }),
});
const GESTES: Record<string, Geste> = {
  ...GESTES_BANQUE,
  demander_ecritures: {
    exige: ['devenu', 'motif'],
    faire: (c) => writeMethod(`${PONT}.request_posting`, { enable: c.devenu === 'allumer' ? 1 : 0, source: c.motif }),
  },
  demander_compte: {
    exige: ['champ', 'numero', 'motif'],
    faire: (c) => writeMethod(`${PONT}.request_account`, { field: c.champ, number: c.numero, source: c.motif }),
  },
  accorder_ecritures: trancher('approve'),
  accorder_compte: trancher('approve'),
  refuser_ecritures: trancher('reject'),
  retirer_ecritures: trancher('withdraw'),
  rattraper: {
    exige: ['du', 'au', 'lu'],
    faire: (c) => writeMethod(`${PONT}.write_catch_up`, { from_date: c.du, to_date: c.au, seen: c.lu }),
  },
  fermer_exercice: {
    exige: ['exercice', 'lu'],
    faire: (c) =>
      writeMethod(`${MOIS}.close_year`, { fiscal_year: c.exercice, reason: c.motif || undefined, read: Number(c.lu) }),
  },
  rouvrir_exercice: {
    exige: ['exercice', 'motif'],
    faire: (c) => writeMethod(`${MOIS}.reopen_year`, { fiscal_year: c.exercice, reason: c.motif }),
  },
  saisir_depense: {
    exige: ['fournisseur', 'objet', 'montant', 'jour', 'contenu'],
    faire: (c) =>
      writeMethod(`${BUREAU}.enter_expense`, {
        supplier: c.fournisseur,
        object: c.objet,
        account: c.objet === 'autre' ? c.autre : undefined,
        amount: Number(c.montant),
        date: c.jour,
        number: c.numero,
        detail: c.precision,
        due_date: c.avant,
        content: c.contenu,
        confirmed: c.confirme ? Math.max(Number(c.vues) || 0, 1) : 0,
      }),
  },
  payer_depense: {
    exige: ['depense', 'reste', 'montant', 'moyen', 'jour'],
    faire: (c) =>
      writeMethod(`${BUREAU}.pay_expense`, {
        expense_name: c.depense,
        due: Number(c.reste),
        amount: Number(c.montant),
        way: c.moyen,
        account: compteDe(c),
        date: c.jour,
        reference: c.moyen === 'especes' ? undefined : c.reference,
        cash_drawer: c.moyen === 'especes' ? c.tiroir : undefined,
      }),
  },
  reprendre_depense: {
    exige: ['depense', 'motif'],
    faire: (c) => writeMethod(`${BUREAU}.drop_expense`, { expense_name: c.depense, reason: c.motif }),
  },
  defaire_paiement: {
    exige: ['paiement', 'devenu', 'motif'],
    faire: (c) =>
      c.devenu === 'revenu'
        ? writeMethod(`${BUREAU}.return_payment`, {
            payment: c.paiement,
            date: c.jour,
            reference: c.reference,
            reason: c.motif,
            cash_drawer: c.tiroir,
          })
        : writeMethod(`${BUREAU}.undo_payment`, {
            payment: c.paiement,
            reason: c.motif,
            cash_drawer: c.tiroir,
            // Ce que la personne a lu, rendu tel quel : une ligne de plus au relevé depuis, et le serveur redemande.
            confirmed: c.confirme ? c.vues : undefined,
          }),
  },
  ajouter_fournisseur: {
    exige: ['nom'],
    faire: (c) => writeMethod(`${BUREAU}.add_supplier`, { name: c.nom, phone: c.telephone, tax_id: c.ifu }),
  },
  payer_note: {
    exige: ['note', 'montant', 'moyen'],
    faire: (c) =>
      writeMethod(`${NOTES}.pay_claim`, {
        claim: c.note,
        account: compteDe(c),
        amount: Number(c.montant),
        reference: c.moyen === 'especes' ? undefined : c.reference,
        cash_drawer: c.moyen === 'especes' ? c.tiroir : undefined,
      }),
  },
  fermer_mois: {
    exige: ['mois', 'lu'],
    faire: (c) => writeMethod(`${MOIS}.close_month`, { month: c.mois, reason: c.motif, read: c.lu }),
  },
  rouvrir_mois: {
    exige: ['mois', 'motif'],
    faire: (c) => writeMethod(`${MOIS}.reopen_month`, { month: c.mois, reason: c.motif }),
  },
};
export const gesteComptaComplet = (geste: unknown, corps: CorpsCompta): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste) && GESTES[geste].exige.every((cle) => Boolean(corps[cle]));
export const faireGesteCompta = (geste: string, corps: CorpsCompta): Promise<ReponseCompta> =>
  GESTES[geste].faire(corps);
