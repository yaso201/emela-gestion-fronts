/* ============================================================
   @emela/shared — Payer la CNSS et les impôts, et garder le mois dix ans (MANDAT-G20, L1 et L5).
   ------------------------------------------------------------
   Le montant vient de la déclaration, relue par le serveur à chaque geste. Aucun total n'est refait ici.
   ============================================================ */
import { method, writeMethod } from './frappe';

const PAYER = 'university_finance.api.organism_payment';
const GARDER = 'benin_hr.api.document_retention';

export type EtatObligation =
  | 'LATE'
  | 'TO_COMPLETE'
  | 'PREPARED'
  | 'TO_PAY'
  | 'BLOCKED'
  | 'TO_CLAIM'
  | 'RECEIPT_MISSING'
  | 'SETTLED';
export type PaiementOrganisme = {
  name: string;
  amount: number;
  payment_date: string;
  reference: string;
  receipt_number: string | null;
  journal_entry: string | null;
  has_receipt: boolean;
  can_cancel: boolean;
  /** Écrit au bureau, puis rattaché ici. */
  outside: boolean;
  /** La quittance est jointe : l'annuler demande deux personnes. */
  can_ask_cancel: boolean;
  cancel_asked: boolean;
  can_replace_receipt: boolean;
  can_detach: boolean;
};
export type Obligation = {
  obligation: string;
  label: string;
  organism: string;
  period: string;
  period_label: string;
  due_date: string;
  days_late: number;
  days_left: number;
  state: EtatObligation;
  /** Ce qui empêche de payer, en mots. */
  blocked: string[];
  declared: number;
  paid: number;
  /** Négatif : l'organisme nous doit cet argent. */
  due: number;
  /** Ce que le virement préparé déduit d'une autre période. */
  carried: number;
  accounts: { number: string; name: string; declared: number; paid: number; due: number }[];
  prepared: {
    name: string;
    amount: number;
    payment_date: string;
    reference: string;
    prepared_by_name: string;
    is_mine: boolean;
    /** La déclaration a changé depuis : ce virement se retire. */
    stale: boolean;
  } | null;
  payments: PaiementOrganisme[];
  can_prepare: boolean;
  can_confirm: boolean;
};
export type Obligations = {
  rows: Obligation[];
  accounts: { name: string; label: string }[];
  can_pay: boolean;
  today: string;
  /** Des écritures qui ont réglé un organisme hors de cette page, que personne n'a encore rattachées. Négatif : il a rendu l'argent. */
  outside: { name: string; date: string; reference: string; amount: number; obligation: string; label: string }[];
};
export const getObligations = (): Promise<Obligations> => method(`${PAYER}.list_obligations`);

/** Deux archives par mois. Le serveur ne rend que celles que la personne peut lire. */
export type SorteArchive = 'paie' | 'comptabilite';
export type Archives = {
  rows: {
    month: string;
    kind: SorteArchive;
    is_running: boolean;
    can_make: boolean;
    /** `asked_by` : qui l'a demandée. Vide pour celles que le serveur fait seul, ou d'avant que ce soit écrit. */
    archives: { name: string; made_on: string; size: number; asked_by: string | null }[];
  }[];
};
export const getArchives = (): Promise<Archives> => method(`${GARDER}.list_archives`);
export type Verification = {
  name: string;
  month: string;
  files: number;
  is_sound: boolean;
} & Record<'damaged' | 'lost' | 'altered' | 'changed' | 'added', string[]>;
export const verifierArchive = (name: string): Promise<Verification> => method(`${GARDER}.verify_archive`, { name });

/** Ce que la page télécharge : la fonction du serveur qui le sert, jamais un chemin venu du navigateur. */
export const FICHIERS: Record<string, string> = {
  quittance: `${PAYER}.open_receipt`,
  archive: `${GARDER}.open_archive`,
};

export type CorpsOrganisme = {
  obligation?: string;
  periode?: string;
  banque?: string;
  reference?: string;
  date?: string;
  paiement?: string;
  numero?: string;
  montant?: string;
  motif?: string;
  mois?: string;
  /** L'archive de la paie, ou celle de la comptabilité. */
  sorte?: string;
  /** La somme que la page montrait. */
  lu?: string;
  piece?: string;
  ecriture?: string;
  /** La référence est au relevé : la personne le sait, et confirme. */
  releve?: boolean;
};
type Reponse = Record<string, any>;
const GESTES: Record<string, [(keyof CorpsOrganisme)[], (c: CorpsOrganisme) => Promise<Reponse>]> = {
  preparer_organisme: [
    ['obligation', 'periode', 'banque', 'reference', 'date', 'lu'],
    (c) =>
      writeMethod(`${PAYER}.prepare_payment`, {
        obligation: c.obligation,
        period: c.periode,
        account: c.banque,
        reference: c.reference,
        payment_date: c.date,
        seen: Number(c.lu),
      }),
  ],
  valider_organisme: [
    ['paiement', 'lu'],
    (c) => writeMethod(`${PAYER}.confirm_payment`, { name: c.paiement, seen: Number(c.lu) }),
  ],
  retirer_organisme: [
    ['paiement', 'motif'],
    (c) => writeMethod(`${PAYER}.withdraw_payment`, { name: c.paiement, reason: c.motif }),
  ],
  annuler_organisme: [
    ['paiement', 'motif'],
    (c) =>
      writeMethod(`${PAYER}.cancel_payment`, { name: c.paiement, reason: c.motif, on_statement: c.releve ? 1 : 0 }),
  ],
  demander_annulation: [
    ['paiement', 'motif'],
    (c) => writeMethod(`${PAYER}.ask_cancel`, { name: c.paiement, reason: c.motif }),
  ],
  rattacher_ecriture: [
    ['obligation', 'periode', 'ecriture'],
    (c) => writeMethod(`${PAYER}.link_entry`, { obligation: c.obligation, period: c.periode, entry: c.ecriture }),
  ],
  detacher_ecriture: [
    ['paiement', 'motif'],
    (c) => writeMethod(`${PAYER}.withdraw_payment`, { name: c.paiement, reason: c.motif }),
  ],
  remplacer_quittance: [
    ['paiement', 'numero', 'montant', 'piece', 'motif'],
    (c) =>
      writeMethod(`${PAYER}.attach_receipt`, {
        name: c.paiement,
        receipt_number: c.numero,
        amount: Number(c.montant),
        content: c.piece,
        reason: c.motif,
      }),
  ],
  joindre_quittance: [
    ['paiement', 'numero', 'montant', 'piece'],
    (c) =>
      writeMethod(`${PAYER}.attach_receipt`, {
        name: c.paiement,
        receipt_number: c.numero,
        amount: Number(c.montant),
        content: c.piece,
      }),
  ],
  archiver_mois: [['mois', 'sorte'], (c) => writeMethod(`${GARDER}.make_archive`, { month: c.mois, kind: c.sorte })],
};
export const gesteOrganismeComplet = (geste: unknown, c: CorpsOrganisme): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste) && GESTES[geste][0].every((cle) => Boolean(c[cle]));
export const faireGesteOrganisme = (geste: string, c: CorpsOrganisme): Promise<Reponse> => GESTES[geste][1](c);
