/* La banque à l'écran : ce que le relevé dit, ce que nos comptes disent, et ce qui reste à expliquer. Le serveur calcule tout. */
import { method, writeMethod } from '../rh/client/frappe';
import type { CorpsCompta, Geste } from './client';

const RAPPROCHER = 'university_finance.api.bank_matching';
const RELEVE = 'university_finance.api.bank_statement';

export type EtatBanque = 'open' | 'done' | 'unseen';
export type Sens = 'in' | 'out';
/** Une écriture à nous que la banque n'a pas encore montrée. `left` : ce qui reste à voir, sans signe. */
export type EcritureBanque = {
  doctype: string;
  name: string;
  day: string;
  amount: number;
  left: number;
  way: Sens;
  reference: string;
  text: string;
};
/** `sure` : le même numéro ; `likely` : le même montant, à quelques jours ; `amount` : le même numéro, un autre montant. */
export type Proposition = EcritureBanque & { why: 'sure' | 'likely' | 'amount' };
export type ExplicationEnAttente = {
  entry: string;
  text: string;
  /** Les comptes d'en face, tels qu'ils sont écrits : le libellé peut dire autre chose. */
  against: string;
  /** À renvoyer en validant, ou en reprenant : l'écriture changée depuis se relit d'abord. */
  read: string;
  by: string;
  day: string;
  amount: number;
  /** Elle défait une explication d'un mois fermé, au jour d'aujourd'hui. */
  undoes: boolean;
  is_mine: boolean;
  can_validate: boolean;
  who_can: string;
};
export type PieceRapprochee = {
  name: string;
  kind: string;
  text: string;
  reference: string;
  day: string | null;
  amount: number;
  is_explanation: boolean;
};
export type LigneBanque = {
  name: string;
  day: string;
  label: string;
  reference: string;
  amount: number;
  left: number;
  way: Sens;
  proposals?: Proposition[];
  pending?: ExplicationEnAttente | null;
  /** Les dépenses à payer du même montant : la banque a peut-être payé l'une d'elles. */
  expenses?: { who: string; number: string; day: string }[];
  pieces?: PieceRapprochee[];
  can_undo?: boolean;
  /** Reçu, et l'on ne savait pas de qui. */
  is_unknown?: boolean;
};
export type SoldesBanque = {
  day: string;
  /** Un relevé a déjà été lu. */
  read: boolean;
  books: number;
  unseen_in: number;
  unseen_out: number;
  unseen_count: number;
  unexplained_in: number;
  unexplained_out: number;
  unexplained_count: number;
  /** Déjà vu à la banque, écrit chez nous à une date d'après. Avec son signe. */
  written_later: number;
  /** Ce que le relevé doit porter ce jour-là. */
  statement: number;
};
type Choix = { key: string; label: string };
type Compte = { name: string; label: string };
export type Banque = {
  accounts: Compte[];
  account: string | null;
  balance: SoldesBanque | null;
  rows: (LigneBanque | EcritureBanque)[];
  count: number;
  page: number;
  pages: number;
  /** Les plus proches des lignes de la page ; `entries_left_out` compte les autres. */
  entries: EcritureBanque[];
  entries_left_out: number;
  objects: { in?: Choix[]; out?: Choix[]; others_in?: Compte[]; others_out?: Compte[] };
  can_write: boolean;
};
/** Un libellé cherché peut porter un nom : il va dans le corps, jamais dans une adresse que les serveurs notent. */
export const lireBanque = (state: EtatBanque, bank_account = '', page = 1, search = ''): Promise<Banque> =>
  search
    ? writeMethod(`${RAPPROCHER}.read_bank`, { state, bank_account, page, search })
    : method(`${RAPPROCHER}.read_bank`, { state, bank_account, page: String(page) });

/** Une ligne du fichier, telle qu'elle s'écrira. */
export type LigneReleve = {
  line: number;
  day: string;
  label: string;
  reference: string;
  withdrawal: number;
  deposit: number;
};
export type ApercuReleve = {
  to_write: LigneReleve[];
  to_confirm: LigneReleve[];
  already_there: number;
  left_out: { line: number; label: string; amount: string }[];
  one_way: boolean;
  from_date: string;
  to_date: string;
  total_withdrawal: number;
  total_deposit: number;
  digest: string;
};
export const lireReleve = (bank_account: string, content: string): Promise<ApercuReleve> =>
  writeMethod(`${RELEVE}.preview_statement`, { bank_account, content });

const ligne = (c: CorpsCompta) => ({ line: c.ligne, due: Number(c.reste) });
export const GESTES_BANQUE: Record<string, Geste> = {
  ecrire_releve: {
    exige: ['banque', 'contenu', 'empreinte'],
    faire: (c) =>
      writeMethod(`${RELEVE}.import_statement`, {
        bank_account: c.banque,
        content: c.contenu,
        digest: c.empreinte,
        confirmed: c.confirme ? 1 : 0,
      }),
  },
  rapprocher_ligne: {
    exige: ['ligne', 'reste', 'pieces'],
    faire: (c) =>
      writeMethod(`${RAPPROCHER}.match_line`, { ...ligne(c), pieces: c.pieces, partly: c.confirme ? 1 : 0 }),
  },
  separer_ligne: {
    exige: ['ligne', 'motif'],
    faire: (c) => writeMethod(`${RAPPROCHER}.unmatch_line`, { line: c.ligne, reason: c.motif }),
  },
  expliquer_ligne: {
    exige: ['ligne', 'reste', 'objet'],
    faire: (c) =>
      writeMethod(`${RAPPROCHER}.explain_line`, {
        ...ligne(c),
        object: c.objet,
        account: c.objet === 'autre' ? c.autre : undefined,
        detail: c.precision,
        confirmed: c.confirme ? c.vues : undefined,
      }),
  },
  valider_explication: {
    exige: ['ligne', 'reste', 'lu'],
    faire: (c) =>
      writeMethod(`${RAPPROCHER}.validate_explanation`, {
        ...ligne(c),
        read: c.lu,
        confirmed: c.confirme ? c.vues : undefined,
      }),
  },
  reprendre_explication: {
    exige: ['ligne', 'motif', 'lu'],
    faire: (c) => writeMethod(`${RAPPROCHER}.drop_explanation`, { line: c.ligne, reason: c.motif, read: c.lu }),
  },
};
