/* ============================================================
   @emela/shared — L'argent des tiroirs, hors guichet : le retrait de banque, la boîte des menues dépenses (MANDAT-G20, L5 bis).
   ------------------------------------------------------------
   Deux personnes pour chaque mouvement : l'une prépare, l'autre valide. Rien ne bouge avant.
   Aucun solde n'est refait ici : ce qui s'affiche est ce que le serveur rend.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import { method, writeMethod } from '../rh/client/frappe';
import type { RefusDit } from '../rh/paie-textes';
import { francs } from '../rh/paiement-textes';

const API = 'university_finance.api.cash_moves';
const CAISSE = 'university_finance.api.cash_desk';
export const BOITE = 'Menues dépenses';

export type CompteBanque = { name: string; label: string };
/** Un mouvement préparé, que personne n'a encore validé. */
export type Prepare = {
  name: string;
  kind: 'Retrait de banque' | 'Menues dépenses, recharge' | 'Menue dépense' | 'Annulation';
  amount: number;
  reference: string | null;
  label: string | null;
  /** Le tiroir où l'argent entre, ou dont il sort. */
  drawer_name: string | null;
  by: string;
  is_mine: boolean;
  can_confirm: boolean;
  has_receipt?: boolean;
};
/** Une caisse d'espèces close, ni portée à la banque ni reprise. `asked_by` : on la demande au tiroir, une autre personne valide. */
export type CaisseAReprendre = {
  name: string;
  day: string;
  cashier_name: string;
  amount: number;
  asked_by: string | null;
  drawer_name: string | null;
  can_ask: boolean;
  can_confirm: boolean;
  can_drop: boolean;
};
export type Retraits = {
  rows: Prepare[];
  banks: CompteBanque[];
  can_write: boolean;
  closed: CaisseAReprendre[];
  /** Les retraits validés ces derniers jours, que l'on peut encore défaire. */
  done: { name: string; day: string; amount: number; reference: string | null; drawer_name: string | null }[];
};
export type CompteBoite = {
  name: string;
  closing_date: string;
  status: 'Ouvert' | 'Clos';
  cashier: string;
  cashier_name: string;
  expected_amount: number;
  counted_amount: number;
  difference: number;
  difference_reason: string | null;
  is_counted: 0 | 1;
  can_close: boolean;
};
export type Boite =
  | { is_set: false; can_write: boolean }
  | {
      is_set: true;
      can_write: boolean;
      target: number;
      balance: number;
      rows: {
        name: string;
        day: string;
        kind: string | null;
        label: string | null;
        amount: number;
        by: string;
        has_receipt: boolean;
        can_undo: boolean;
        /** L'argent est passé par une caisse, pas par la banque. */
        through_a_drawer: boolean;
      }[];
      drafts: Prepare[];
      count: CompteBoite | null;
      can_count: boolean;
      can_top_up: boolean;
      /** Elle ne se recharge qu'une fois comptée, et ce compte clos par un autre. */
      needs_count: boolean;
      banks: CompteBanque[];
      natures: { name: string; number: string; label: string }[];
    };
export const lireRetraits = (): Promise<Retraits> => method(`${API}.list_cash_drafts`);
export const lireBoite = (): Promise<Boite> => method(`${API}.read_petty_cash`);

// ------------------------------------------------------------------ les gestes

export type CorpsTiroir = {
  banque?: string;
  montant?: string;
  reference?: string;
  tiroir?: string;
  nature?: string;
  objet?: string;
  motif?: string;
  mouvement?: string;
  arrete?: string;
  /** La somme que la page montrait. */
  lu?: string;
  /** Le reçu, en base64. */
  piece?: string;
};
type Geste = {
  exige: (keyof CorpsTiroir)[];
  faire: (c: CorpsTiroir) => Promise<Record<string, any>>;
  dit: (r: Record<string, any>) => { dit?: string; suite?: string };
};
const SECONDE = 'Rien n’a encore bougé : une autre personne le valide, sur cette page.';
const FAIT: Record<string, string> = {
  'Retrait de banque': 'C’est validé : l’argent est compté dans ce tiroir',
  'Menues dépenses, recharge': 'C’est validé : la boîte est rechargée',
  'Menue dépense': 'C’est validé : la dépense est écrite',
  Annulation: 'C’est annulé : l’écriture inverse est passée',
};
const GESTES: Record<string, Geste> = {
  retirer_banque: {
    exige: ['banque', 'montant', 'reference', 'tiroir'],
    faire: (c) =>
      writeMethod(`${API}.prepare_withdrawal`, {
        account: c.banque,
        amount: Number(c.montant),
        reference: c.reference,
        cash_drawer: c.tiroir,
      }),
    dit: () => ({ dit: 'Retrait préparé', suite: `Retrait préparé. ${SECONDE}` }),
  },
  recharger_boite: {
    exige: [],
    // Un tiroir ou la banque : le tiroir choisi l'emporte, et la banque ne part pas.
    faire: (c) =>
      writeMethod(
        `${API}.prepare_petty_top_up`,
        c.tiroir ? { cash_drawer: c.tiroir } : { account: c.banque, reference: c.reference },
      ),
    dit: (r) => ({ dit: 'Recharge préparée', suite: `Recharge de ${francs(r.amount)} préparée. ${SECONDE}` }),
  },
  depenser_boite: {
    exige: ['nature', 'montant', 'objet', 'piece'],
    faire: (c) =>
      writeMethod(`${API}.prepare_petty_spending`, {
        expense_account: c.nature,
        amount: Number(c.montant),
        label: c.objet,
        content: c.piece,
      }),
    dit: () => ({
      dit: 'Dépense notée',
      suite: 'Dépense notée, avec son reçu. Une autre personne la valide, sur cette page.',
    }),
  },
  valider_mouvement: {
    exige: ['mouvement', 'lu'],
    faire: (c) => writeMethod(`${API}.confirm_cash_move`, { name: c.mouvement, seen: Number(c.lu) }),
    dit: (r) => ({ dit: FAIT[r.kind] ?? 'C’est validé' }),
  },
  oter_mouvement: {
    exige: ['mouvement'],
    faire: (c) => writeMethod(`${API}.drop_cash_move`, { name: c.mouvement }),
    dit: () => ({ dit: 'Retiré : rien n’a bougé' }),
  },
  defaire_mouvement: {
    exige: ['mouvement', 'motif'],
    faire: (c) => writeMethod(`${API}.prepare_undo`, { name: c.mouvement, reason: c.motif, cash_drawer: c.tiroir }),
    dit: () => ({ dit: 'Annulation préparée', suite: `Annulation préparée. ${SECONDE}` }),
  },
  reprendre_caisse: {
    exige: ['arrete', 'tiroir'],
    faire: (c) => writeMethod(`${API}.ask_take_back`, { closing: c.arrete, cash_drawer: c.tiroir }),
    dit: () => ({ dit: 'Demande notée', suite: `Demande notée. ${SECONDE}` }),
  },
  valider_reprise: {
    exige: ['arrete', 'lu'],
    faire: (c) => writeMethod(`${API}.confirm_take_back`, { closing: c.arrete, seen: Number(c.lu) }),
    dit: () => ({ dit: 'C’est validé : l’argent est compté dans le tiroir du jour' }),
  },
  oter_reprise: {
    exige: ['arrete'],
    faire: (c) => writeMethod(`${API}.drop_take_back`, { closing: c.arrete }),
    dit: () => ({ dit: 'Demande retirée : cette caisse se porte à la banque' }),
  },
  compter_boite: {
    exige: ['montant'],
    faire: (c) =>
      writeMethod(`${CAISSE}.count_cash`, {
        payment_mode: BOITE,
        counted_amount: Number(c.montant),
        difference_reason: c.motif,
      }),
    dit: () => ({ dit: 'Boîte comptée', suite: 'Boîte comptée. Une autre personne clôt ce compte, sur cette page.' }),
  },
  clore_boite: {
    exige: ['arrete'],
    faire: (c) => writeMethod(`${CAISSE}.close_cash`, { closing_name: c.arrete }),
    dit: () => ({ dit: 'Compte clos : la boîte peut se recharger' }),
  },
};
export const gesteTiroirComplet = (geste: unknown, c: CorpsTiroir): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste) && GESTES[geste].exige.every((cle) => Boolean(c[cle]));
export const faireGesteTiroir = async (geste: string, c: CorpsTiroir) =>
  GESTES[geste].dit(await GESTES[geste].faire(c));

/** La raison du serveur dit combien contient le tiroir : elle passe entière. */
export const direRefusTiroir = (e: RefusServeur): RefusDit => ({
  type: e.type,
  error:
    e.status === 403 && (!e.raison || /^Votre (rôle|compte)/.test(e.raison))
      ? 'Ce geste revient à la finance.'
      : e.raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a bougé.',
});
