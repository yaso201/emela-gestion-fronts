/* ============================================================
   @emela/shared — Payer la paie : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G05/CONTRAT-API-PAIEMENT.md, §3 à §4 sexies.
   Les lectures qui portent des noms partent en POST : le serveur les
   inscrit au journal des accès. Aucun total n'est refait ici.
   ============================================================ */
import { method, writeMethod } from './frappe';

const PAIEMENT = 'benin_hr.api.payroll_payment';
const PIECES = 'benin_hr.api.payment_documents';
const VACATAIRES = 'benin_hr.api.vacation_payment';

export type ModePaiement = 'Bank' | 'Cheque' | 'Cash' | 'Mobile Money';
type Coordonnees = {
  employee: string;
  employee_name: string;
  payment_mode: ModePaiement | null;
  bank_name: string | null;
  account: string | null;
  missing: string[];
};
export type LignePaiement = Coordonnees & {
  payroll_slip: string;
  amount: number;
  payment_journal_entry: string | null;
  /** Le numéro du chèque qui l'a payée. */
  cheque: string | null;
  /** L'ordre préparé qui la couvre : elle ne se paie plus autrement. */
  transfer_order: string | null;
};
export type GroupePaiement = {
  payment_mode: ModePaiement | null;
  payment_mode_label: string | null;
  /** En mobile money, l'opérateur. */
  bank_name: string | null;
  count: number;
  due_count: number;
  due_total: number;
  ordered_count: number;
  ordered_total: number;
  fingerprint: string | null;
  lines: LignePaiement[];
};
type Totaux = { count: number; total_net: number; total_paid: number; total_due: number; nothing_due: number };
export type Nets = Totaux & {
  groups: GroupePaiement[];
  incomplete: LignePaiement[];
  with_centimes: string[];
  two_accounts: string[];
  shared_accounts: string[];
  touched_payments: string[];
};
/** Ce que lisent la comptabilité : des totaux et des nombres, aucun nom. */
export type ResumePaiement = Totaux & {
  people_by_mode: { payment_mode: ModePaiement | null; payment_mode_label: string | null; count: number }[];
  incomplete: number;
  with_centimes: number;
  two_accounts: number;
  shared_accounts: number;
  touched_payments: number;
};
export type Ordre = {
  transfer_order: string;
  order_date: string;
  status: 'Prepare' | 'Execute' | 'Annule';
  operator: string | null;
  count: number;
  total: number;
  bank_name: string;
  journal_entry: string | null;
  reason: string | null;
};
export type AcompteAVerser = Coordonnees & {
  name: string;
  amount: number;
  request_date: string;
  repayment_month: string;
  repayment_year: string;
};
export type PropositionCheques = {
  /** Une chaîne pour la paie ; pour des notes, une empreinte par note. */
  fingerprint: string | Record<string, string> | null;
  count: number;
  total: number;
  /** Vide : aucun chèque n'est connu sur ce compte, la personne donne le premier numéro. */
  first_number: string | null;
  gap: { first: string | number | null; last: string | number } | null;
  under_order: string[];
  with_centimes: string[];
  lines: { piece: string; employee: string; employee_name: string; amount: number; number: string | null }[];
};
export type StatutCheque = 'Servi' | 'Gache' | 'Annule' | 'Rendu' | 'Hors paie';
export type NumeroCheque = {
  /** Vide pour un chèque servi hors de la paie : rien à y faire d'ici. */
  cheque: string | null;
  number: string;
  status: StatutCheque;
  journal_entry: string | null;
  reason: string | null;
  at: string | null;
  by: string | null;
  corrections: { journal_entry: string | null; reason: string; at: string; by: string }[];
};
export type Carnet = {
  bank_account: string;
  next_number: string | null;
  books: {
    first: string;
    last: string;
    opened_because: string | null;
    counts: Record<StatutCheque, number>;
    holes: [string, string][];
    numbers: NumeroCheque[];
  }[];
};
/** Ce que le chèque paie : les bulletins d'une campagne, ou des acomptes. */
/** Les notes des vacataires passent par le même carnet que la paie : le serveur les reconnaît à ce mot. */
const NOTE = 'Facture Externe';
export type CibleCheques = { campagne: string } | { acomptes: string[] } | { vacataires: true };
const cible = (c: CibleCheques) =>
  'campagne' in c ? { payroll_run: c.campagne } : 'acomptes' in c ? { acomptes: c.acomptes } : { piece_type: NOTE };

export const getNets = (campagne: string): Promise<Nets> =>
  writeMethod(`${PAIEMENT}.get_net_payment_list`, { payroll_run: campagne });
export const getResumePaiement = (campagne: string): Promise<ResumePaiement> =>
  method(`${PAIEMENT}.get_payment_summary`, { payroll_run: campagne });
export const getOrdres = (campagne: string): Promise<Ordre[]> =>
  method(`${PIECES}.list_transfer_orders`, { payroll_run: campagne });
export const getAcomptesAVerser = (): Promise<{ count: number; total: number; lines: AcompteAVerser[] }> =>
  writeMethod(`${PAIEMENT}.get_acompte_payment_list`, {});
export const proposerCheques = (c: CibleCheques, premier?: string): Promise<PropositionCheques> =>
  writeMethod(`${PIECES}.propose_cheques`, { ...cible(c), first_number: premier || null });
export const getCarnet = (): Promise<Carnet> => writeMethod(`${PIECES}.get_cheque_book`, {});

// ----------------------------------------------------------------- les documents

/** `pdf` et `xlsx` arrivent en base64. Aucun fichier ne reste sur le serveur. */
export type Document = { format: 'pdf' | 'xlsx'; filename: string; content: string };
export type EtatOrdre = Document & { changed: string[]; blocked: string[] };

export const getFeuilleRemise = (c: CibleCheques): Promise<Document> =>
  writeMethod(`${PIECES}.get_cheque_sheet`, cible(c));
export const getDocumentOrdre = (ordre: string): Promise<EtatOrdre> =>
  writeMethod(`${PIECES}.get_transfer_order`, { order: ordre });
export const getTableurNets = (campagne: string): Promise<Document> =>
  writeMethod(`${PAIEMENT}.get_net_payment_list`, { payroll_run: campagne, output_format: 'xlsx' });

// ------------------------------------------------------------------- les gestes

export type Motive = { number: string; reason: string };
/** Ce que l'écran envoie. Chaque geste n'en prend que sa part. */
export type CorpsPaiement = {
  geste?: string;
  /** En espèces : la caisse dont l'argent sort, ou dans laquelle il revient. */
  tiroir?: string;
  campagne?: string;
  acomptes?: string[];
  mode?: string;
  banque?: string;
  empreinte?: string;
  date?: string;
  reference?: string;
  frais?: string;
  motif?: string;
  ordre?: string;
  operateur?: string;
  ecriture?: string;
  statut?: string;
  bulletin?: string;
  cheque?: string;
  numero?: string;
  carnet?: string;
  /** Pourquoi un chèque s'annule : `perdu`, `numero` (mal noté) ou `rendu` (par la banque). */
  cas?: string;
  rendu?: boolean;
  malgre?: boolean;
  /** La référence est au relevé de la banque, et la personne confirme qu'elle le sait (G14). */
  releve?: boolean;
  cheques?: { piece: string; number: string }[];
  sautes?: Motive[];
  carnets?: Motive[];
  /** `vacataires` : ces paiements sont des notes, pas des salaires. */
  pour?: string;
  notes?: string[];
  note?: string;
};
export type ReponsePaiement = {
  status: string;
  journal_entry?: string;
  journal_entries?: string[];
  transfer_order?: string;
  number?: string;
  count?: number;
  payroll_slips?: number;
  acomptes?: number;
  /** Le bulletin, l'acompte ou la note que le chèque annulé payait. */
  piece?: string;
};

/** Un geste de l'écran → la fonction du serveur, et ce qu'il doit porter pour partir. */
const GESTES: Record<string, [string, (keyof CorpsPaiement)[], (c: CorpsPaiement) => Record<string, unknown>]> = {
  payer: [
    `${PAIEMENT}.record_payroll_payment`,
    ['campagne', 'mode', 'empreinte'],
    (c) => ({
      payroll_run: c.campagne,
      payment_mode: c.mode,
      bank_name: c.banque,
      fingerprint: c.empreinte,
      payment_date: c.date,
      reference: c.reference,
      fees: c.frais,
    }),
  ],
  verser: [
    `${PAIEMENT}.record_acompte_payment`,
    ['acomptes', 'mode'],
    (c) => ({
      acomptes: c.acomptes,
      payment_mode: c.mode,
      payment_date: c.date,
      reference: c.reference,
      fees: c.frais,
    }),
  ],
  enregistrer_cheques: [
    `${PIECES}.record_cheques`,
    ['cheques'],
    (c) => ({
      cheque_list: c.cheques,
      payroll_run: c.campagne,
      fingerprint: c.empreinte,
      payment_date: c.date,
      skipped: c.sautes,
      new_books: c.carnets,
      piece_type: c.pour === 'vacataires' ? NOTE : undefined,
    }),
  ],
  gacher: [
    `${PIECES}.spoil_cheque`,
    ['numero', 'motif'],
    (c) => ({ number: c.numero, reason: c.motif, new_book_reason: c.carnet }),
  ],
  annuler_cheque: [
    `${PIECES}.cancel_cheque`,
    ['cheque', 'motif', 'cas'],
    (c) => ({
      cheque: c.cheque,
      reason: c.motif,
      cancel_date: c.date,
      wrong_number: c.cas === 'numero' ? 1 : 0,
      returned: c.cas === 'rendu' ? 1 : 0,
      expected_entry: c.ecriture ?? '',
      expected_status: c.statut,
    }),
  ],
  preparer_ordre: [
    `${PIECES}.prepare_transfer_order`,
    ['campagne'],
    (c) => ({ payroll_run: c.campagne, order_date: c.date, operator: c.operateur }),
  ],
  payer_ordre: [
    `${PIECES}.record_transfer_order`,
    ['ordre'],
    (c) => ({
      order: c.ordre,
      payment_date: c.date,
      reference: c.reference,
      fees: c.frais,
      paid_anyway: c.malgre ? 1 : 0,
    }),
  ],
  annuler_ordre: [
    `${PIECES}.cancel_transfer_order`,
    ['ordre', 'motif'],
    (c) => ({ order: c.ordre, reason: c.motif, returned: c.rendu ? 1 : 0 }),
  ],
  annuler_paiement: [
    `${PAIEMENT}.cancel_payment`,
    ['ecriture', 'motif'],
    (c) => ({ journal_entry: c.ecriture, reason: c.motif, on_statement: c.releve ? 1 : 0 }),
  ],
  noter_rejet: [
    `${PAIEMENT}.release_slip_payment`,
    ['campagne', 'bulletin', 'ecriture', 'motif'],
    (c) => ({ payroll_slip: c.bulletin, reason: c.motif, rejection_date: c.date, expected_entry: c.ecriture ?? '' }),
  ],
  // Les vacataires : une note, une personne, une facture.
  remettre_note: [
    `${VACATAIRES}.record_note_cash`,
    ['note', 'empreinte'],
    (c) => ({ note: c.note, fingerprint: c.empreinte, payment_date: c.date }),
  ],
  preparer_notes: [
    `${VACATAIRES}.prepare_note_order`,
    ['notes', 'empreinte'],
    (c) => ({ notes: c.notes, fingerprint: c.empreinte, order_date: c.date, operator: c.operateur }),
  ],
  annuler_note: [
    `${VACATAIRES}.cancel_note_payment`,
    ['ecriture', 'motif'],
    (c) => ({ journal_entry: c.ecriture, reason: c.motif, on_statement: c.releve ? 1 : 0 }),
  ],
  rejeter_note: [
    `${VACATAIRES}.release_note_payment`,
    ['note', 'ecriture', 'motif'],
    (c) => ({ note: c.note, expected_entry: c.ecriture ?? '', reason: c.motif, rejection_date: c.date }),
  ],
};
/** Un bulletin ou un chèque se défait par son nom, et ce nom survit au paiement : rejeté puis repayé, ou rendu puis resservi,
 *  il porte un autre paiement. Vrai si celui que la page montrait n'est plus le sien. */
export async function paiementRemplace(geste: string, c: CorpsPaiement): Promise<boolean> {
  let actuelle: string | null | undefined;
  if (geste === 'noter_rejet') {
    const { groups, incomplete } = await getNets(c.campagne!);
    const lignes = [...groups.flatMap((g) => g.lines), ...incomplete];
    actuelle = lignes.find((l) => l.payroll_slip === c.bulletin)?.payment_journal_entry;
  } else if (geste === 'annuler_cheque') {
    const numeros = (await getCarnet()).books.flatMap((b) => b.numbers);
    actuelle = numeros.find((n) => n.cheque === c.cheque)?.journal_entry;
  } else return false;
  return (actuelle ?? '') !== (c.ecriture ?? '');
}
/** Le geste existe, et porte ce qu'il lui faut. */
export const gestePaiementComplet = (geste: unknown, corps: CorpsPaiement): geste is string =>
  typeof geste === 'string' &&
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste][1].every((cle) => {
    const v = corps[cle];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  });

export const faireGestePaiement = (geste: string, corps: CorpsPaiement): Promise<ReponsePaiement> => {
  const [fonction, , arguments_] = GESTES[geste];
  // Un champ laissé vide ne part pas : le serveur garde alors sa valeur par défaut. Sauf l'écriture lue à l'écran
  // (`expected_entry`) : vide, elle dit « je n'en voyais aucune », et le serveur compare aussi cela.
  const envoyes = Object.entries(arguments_(corps)).filter(
    ([cle, v]) => cle === 'expected_entry' || (v !== undefined && v !== ''),
  );
  if (corps.tiroir) envoyes.push(['cash_drawer', corps.tiroir]);
  return writeMethod(fonction, Object.fromEntries(envoyes));
};
