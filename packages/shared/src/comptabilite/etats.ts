/* Lire les comptes : les états du bureau, un compte, le plan comptable, les échéances. Le serveur rend chaque nombre prêt à montrer. */
import { exigerOk } from '../erreurs';
import { method } from '../rh/client/frappe';
import { authHeaders } from '../session';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const LIRE = 'university_finance.api.compta_lecture';

export type NomEtat = 'balance' | 'resultat' | 'bilan' | 'impot';
export type Etat = {
  state: NomEtat;
  title: string;
  company: string;
  from_date: string;
  to_date: string;
  columns: { key: string; label: string; money: boolean }[];
  rows: { kind: 'line' | 'total' | 'title' | 'gap'; cells: (string | number | null)[]; account: string | null }[];
  notes: { label: string; text: string; wrong: boolean }[];
  /** L'état tombe juste. */
  right: boolean;
};
export type GrandLivre = {
  number: string;
  name: string;
  company: string;
  from_date: string;
  to_date: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  /** L'exercice est clos : son écriture de clôture n'est pas comptée, comme à la balance. */
  closed: boolean;
  count: number;
  page: number;
  pages: number;
  rows: {
    day: string;
    kind: string;
    piece: string;
    text: string;
    against: string;
    debit: number;
    credit: number;
    balance: number;
  }[];
};
export type PlanComptable = {
  count: number;
  page: number;
  pages: number;
  rows: {
    number: string;
    name: string;
    parent: string | null;
    nature: string;
    is_group: boolean;
    stopped: boolean;
    used: boolean;
  }[];
};
export type Echeancier = {
  year: number;
  rows: {
    date: string;
    impot: string;
    taux: string | null;
    periodicite: string | null;
    reference: string | null;
    passed: boolean;
  }[];
};
/** Ce que l'export contient, avant de le prendre. */
export type Export = {
  company: string;
  from_date: string;
  to_date: string;
  count: number;
  debit: number;
  credit: number;
  right: boolean;
};

type Periode = { du: string; au: string };
export const lireEtat = (state: NomEtat, { du, au }: Periode): Promise<Etat> =>
  method(`${LIRE}.read_state`, { state, from_date: du, to_date: au });
export const lireGrandLivre = (account: string, { du, au }: Periode, page = 1): Promise<GrandLivre> =>
  method(`${LIRE}.read_ledger`, { account, from_date: du, to_date: au, page: String(page) });
export const lirePlan = (search = '', group = '', page = 1): Promise<PlanComptable> =>
  method(`${LIRE}.read_accounts`, { search, group, page: String(page) });
export const lireEcheancier = (year: string): Promise<Echeancier> => method(`${LIRE}.read_deadlines`, { year });
export const lireExport = ({ du, au }: Periode): Promise<Export> =>
  method(`${LIRE}.read_export`, { from_date: du, to_date: au });

/** L'état, un compte ou les écritures dans un tableur : `content` en base64. */
export const lireClasseur = (
  state: string,
  { du, au }: Periode,
  account = '',
): Promise<{ filename: string; content: string }> =>
  method(`${LIRE}.state_sheet`, { state, from_date: du, to_date: au, ...(account ? { account } : {}) });

/** Le fichier des écritures à dix-huit colonnes, celui qu'un contrôle demande. */
export async function lireFichierEcritures(company: string, { du, au }: Periode): Promise<Response> {
  const appel = 'university_finance.api.fec_export.download_fec';
  const res = await fetch(
    `${ROOT}/api/method/${appel}?${new URLSearchParams({ company, from_date: du, to_date: au })}`,
    { headers: authHeaders() },
  );
  await exigerOk(res, appel);
  return new Response(res.body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="ecritures-${au}.txt"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
