/* ============================================================
   @emela/shared — Les vacataires : de l'engagement au paiement.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G07/CONTRAT-API-VACATAIRES.md. Une personne
   a deux fiches : son dossier (`Employee`, son accès) et sa fiche de
   paiement (`Beneficiaire Externe`, son IFU, son argent). Aucun montant
   ne se calcule ici : le serveur les donne tous.
   ============================================================ */
import { fiche, method, resource, resourceCreate, resourceDelete, resourceUpdate, writeMethod } from './frappe';
import type { Document, EtatOrdre, ModePaiement, Ordre } from './paiement';
import { RefusServeur } from '../../erreurs';
import type { Mois } from '../mois';

const ENGAGER = 'benin_hr.api.vacataire';
const HEURES = 'benin_hr.api.vacation_service';
const CAMPUS = 'benin_hr.api.campus_hours_receiver';
const NOTES = 'benin_hr.api.ess_facture';
const PAYER = 'benin_hr.api.vacation_payment';
const PIECES = 'benin_hr.api.payment_documents';
const FICHE = 'Beneficiaire Externe';

/** Un avis n'est pas un refus : il se montre avant le geste, à côté du bouton. */
export type Avis = { code: string; text: string };

// ------------------------------------------------------------------ les personnes

export type DossierVacataire = {
  name: string;
  employee_name: string;
  company_email: string | null;
  date_of_joining: string | null;
  contract_end_date: string | null;
  status: string;
  custom_identity_pending: 0 | 1;
  creation: string;
  /** L'état lu : renvoyé avec chaque écriture, le serveur la refuse si la fiche a changé depuis. */
  modified: string;
};
export type FichePaiement = {
  name: string;
  nom_complet: string;
  contact_email: string | null;
  contact_tel: string | null;
  ifu: string | null;
  composante: string | null;
  grade: string | null;
  payment_mode: ModePaiement | null;
  bank_name: string | null;
  bank_ac_no: string | null;
  iban: string | null;
  mobile_money_operator: string | null;
  mobile_money_number: string | null;
  employee: string | null;
  statut_beneficiaire: string;
  modified: string;
};
export const getVacataires = (): Promise<DossierVacataire[]> =>
  resource(
    'Employee',
    [
      'name',
      'employee_name',
      'company_email',
      'date_of_joining',
      'contract_end_date',
      'status',
      'custom_identity_pending',
      'creation',
      'modified',
    ],
    { custom_affiliation_type: 'instructor_vacataire' },
    'employee_name asc',
  );
export const getFichesPaiement = (): Promise<FichePaiement[]> =>
  resource(
    FICHE,
    [
      'name',
      'nom_complet',
      'contact_email',
      'contact_tel',
      'ifu',
      'composante',
      'grade',
      'payment_mode',
      'bank_name',
      'bank_ac_no',
      'iban',
      'mobile_money_operator',
      'mobile_money_number',
      'employee',
      'statut_beneficiaire',
      'modified',
    ],
    { type_beneficiaire: 'Vacataire', statut_beneficiaire: 'Actif' },
    'nom_complet asc',
  );
/** Le même IFU qu'au serveur : treize chiffres, et pas treize fois le même. */
export const lireIfu = (texte: string): string | null => {
  const chiffres = texte.replace(/\D/g, '');
  return chiffres.length === 13 && new Set(chiffres).size > 1 ? chiffres : null;
};
export type Engagement = {
  prenom: string;
  nom: string;
  adresse: string;
  genre: string;
  naissance: string;
  telephone?: string;
  debut: string;
  fin?: string;
};
export const engagerVacataire = (e: Engagement): Promise<{ status: string; employee: string }> =>
  writeMethod(`${ENGAGER}.create_vacataire`, {
    candidate_name: e.prenom,
    last_name: e.nom,
    email: e.adresse,
    gender: e.genre,
    date_of_birth: e.naissance,
    cell_phone: e.telephone || null,
    date_of_joining: e.debut,
    contract_end_date: e.fin || null,
  });
export const getDossierVacataire = async (dossier: string): Promise<DossierVacataire | null> => {
  const lu = await fiche<DossierVacataire & { custom_affiliation_type?: string }>('Employee', dossier);
  return lu.custom_affiliation_type === 'instructor_vacataire' ? lu : null;
};
export const fixerFin = (dossier: string, fin: string, lu: string): Promise<unknown> =>
  resourceUpdate('Employee', dossier, { contract_end_date: fin, modified: lu });
/** Le même dossier, un nouveau contrat : jamais un second dossier. */
export const reengagerVacataire = async (dossier: string, debut: string, fin: string): Promise<{ status: string }> => {
  const rendu = await writeMethod<{ status: string; account_stays_closed?: boolean }>(`${ENGAGER}.reengage_vacataire`, {
    employee: dossier,
    start_date: debut,
    contract_end_date: fin,
  });
  return { status: rendu.account_stays_closed ? `${COMPTE_FERME}${rendu.status}` : rendu.status };
};
/** Devant le statut du campus : un administrateur avait fermé son compte, et le nouveau contrat ne le rouvre pas. */
export const COMPTE_FERME = 'compte_ferme:';
const COORDONNEES = ['bank_name', 'bank_ac_no', 'iban', 'mobile_money_operator', 'mobile_money_number'];
/** Une fiche se corrige telle qu'on l'a lue : `lu` part avec elle, et seuls les champs changés partent. Sans quoi une page
 *  ouverte ce matin remettrait l'ancien compte bancaire, sans rien dire. */
export async function ecrireFiche(
  nom: string | null,
  champs: Record<string, string | null>,
  lu = '',
): Promise<{ name: string }> {
  if (!nom) return resourceCreate(FICHE, { type_beneficiaire: 'Vacataire', ...champs });
  const avant = await fiche<Record<string, unknown>>(FICHE, nom);
  // Un autre mode : le compte d'avant ne sert plus, il se vide. Le même mode : ce que la page ne montre pas reste.
  const vides =
    'payment_mode' in champs && (avant.payment_mode ?? '') !== (champs.payment_mode ?? '')
      ? Object.fromEntries(COORDONNEES.map((cle) => [cle, null]))
      : {};
  const changes = Object.entries({ ...vides, ...champs }).filter(([cle, v]) => (avant[cle] ?? '') !== (v ?? ''));
  return resourceUpdate(FICHE, nom, { ...Object.fromEntries(changes), modified: lu });
}

// --------------------------------------------------------------------- les heures

export type StatutHeures = 'A certifier' | 'A corriger' | 'Certifie' | 'Note emise' | 'Annule';
export type EtatHeures = {
  name: string;
  beneficiary: string;
  beneficiary_name: string;
  period_year: string;
  period_month: string;
  status: StatutHeures;
  total_minutes: number;
  total_amount: number;
  /** L'état du même mois que celui-ci complète. */
  completes: string | null;
  fee_note: string | null;
};
export type Seance = {
  id: string;
  session_date: string;
  start_time: string;
  end_time: string;
  minutes: number;
  subject: string;
  course_type: string;
  department: string;
  shared: boolean;
  certified: boolean;
  certified_by: string | null;
  certified_on: string | null;
  gap: string | null;
  gap_reason: string | null;
  /** Le campus l'a envoyée, et personne ne l'a changée ici. */
  from_campus: boolean;
  /** Ce que le campus dit de ces heures ; `null`, il n'en dit rien. */
  campus: { state: string; planned_hours: number; delivered_hours: number } | null;
};
export type EtatComplet = EtatHeures & {
  reason: string | null;
  seen: string;
  lines: (Seance & { grade: string | null; hourly_rate: number; amount: number })[];
  notices: Avis[];
};
export type SeanceSaisie = {
  id?: string;
  session_date: string;
  start_time: string;
  end_time: string;
  course_type: string;
  subject: string;
  department: string;
  shared: 0 | 1;
};
export const getHeures = (filtres: Partial<Mois> & { vacataire?: string } = {}): Promise<EtatHeures[]> =>
  method(`${HEURES}.list_service_states`, {
    ...(filtres.annee ? { year: filtres.annee } : {}),
    ...(filtres.mois ? { month: filtres.mois } : {}),
    ...(filtres.vacataire ? { beneficiary: filtres.vacataire } : {}),
  });
export const getEtatHeures = (nom: string): Promise<EtatComplet> =>
  method(`${HEURES}.get_service_state`, { name: nom });
export const getTypesSeance = (): Promise<{ course_type: string; session_kind: string }[]> =>
  method(`${HEURES}.list_course_types`);
export const saisirHeures = (corps: {
  vacataire: string;
  annee: string;
  mois: string;
  seances: SeanceSaisie[];
  etat?: string;
  lu?: string;
}): Promise<EtatComplet> =>
  writeMethod(`${HEURES}.save_service_state`, {
    beneficiary: corps.vacataire,
    year: corps.annee,
    month: corps.mois,
    lines: corps.seances,
    ...(corps.etat ? { name: corps.etat, seen: corps.lu ?? '' } : {}),
  });

// ----------------------------------------------------------------- ce que le campus envoie

export type StatutCampus =
  | 'Attend'
  | "Sur l'etat"
  | 'Rien a payer'
  | 'Titulaire'
  | 'Certifiee'
  | 'Ecart'
  | 'Ecart clos';
export type SeanceCampus = {
  reference: string;
  version: string;
  person_id: string;
  person_name: string | null;
  planned_person_name: string | null;
  replaced: boolean;
  beneficiary: string | null;
  session_date: string;
  start_time: string;
  end_time: string;
  course_type: string;
  subject: string;
  department_code: string | null;
  department: string | null;
  shared: boolean;
  planned_hours: number;
  delivered_hours: number;
  campus_status: 'Planifie' | 'Confirme' | 'Realise' | 'Annule';
  status: StatutCampus;
  waiting_code: string | null;
  /** Ce qui manque, et le geste à faire. */
  missing: string | null;
  service_state: string | null;
  gap: string | null;
  decision_reason: string | null;
  /** Déjà signée au nom d'une autre personne : celle qui a fait cours attend. */
  signed_for: { name: string; amount: number; noted: boolean } | null;
  /** La note est émise, et le campus dit plus d'heures : comment payer la différence. */
  advice: string | null;
};
/** Refusée à l'entrée, et pas encore revenue corrigée. */
export type RefuseeCampus = {
  reference: string | null;
  reason: string;
  times: number;
  since: string;
  last_on: string;
  session_date: string | null;
  person_name: string | null;
};
export const getSeancesCampus = ({ annee, mois }: Mois): Promise<SeanceCampus[]> =>
  method(`${CAMPUS}.list_campus_sessions`, { year: annee, month: mois });
/** Tous mois confondus : une séance qui attend depuis mars ne se perd pas en juin. */
export const getAttenteCampus = (): Promise<{
  last_contact: string | null;
  silence: string | null;
  waiting: SeanceCampus[];
  refused: RefuseeCampus[];
  /** Passés, et toujours « prévus » ou à zéro heure pour le campus. */
  unanswered: SeanceCampus[];
}> => method(`${CAMPUS}.list_campus_waiting`);

// ----------------------------------------------------------------------- les notes

export type StatutNote = 'A transmettre' | 'Transmise' | 'Payee' | 'Annulee' | 'Soumise' | 'Rejetee';
export type Note = {
  name: string;
  beneficiaire: string;
  beneficiaire_nom: string | null;
  statut: StatutNote;
  periode: string;
  date_facture: string;
  montant: number;
  withholding_rate: number;
  withholding_amount: number;
  net_amount: number;
  service_fait: string | null;
  purchase_invoice: string | null;
  transmis_le: string | null;
  paid_on: string | null;
  payment_journal_entry: string | null;
  reason: string | null;
  /** Le montant exact à écrire sur la facture normalisée, et d'où vient la retenue : à lire avant de déposer. */
  explains: string[];
  /** Ce que le reçu de l'AIB devrait porter ; `null` tant que l'expert-comptable n'a pas donné le taux, ou si l'université retient. */
  receipt_expected: number | null;
};
export type SortePiece = 'Facture normalisee' | 'Recu AIB';
export type StatutPiece = 'Deposee' | 'Acceptee' | 'Refusee' | 'Remplacee' | 'Annulee';
export type Piece = {
  name: string;
  fee_note: string;
  kind: SortePiece;
  status: StatutPiece;
  number: string;
  code: string | null;
  document_date: string;
  amount: number;
  file: string | null;
  deposited_by: string;
  deposited_on: string;
  reviewed_by: string | null;
  reason: string | null;
  notices: Avis[];
};
/** Le serveur rend cinq cents notes au plus, les dernières. */
const PLEINE = 500;
/** Les écritures qui paient une note : au carnet, elles seules disent qu'un chèque paie un vacataire. `entiere` : la liste
 *  du serveur l'est ; sinon, une écriture absente ne prouve rien. */
export const getNotesPayees = async (): Promise<{ notes: Map<string, string>; entiere: boolean }> => {
  const lues = await method<Note[]>(`${NOTES}.list_fee_notes`);
  return {
    notes: new Map(lues.filter((n) => n.payment_journal_entry).map((n) => [n.payment_journal_entry!, n.name])),
    entiere: lues.length < PLEINE,
  };
};
/** Les avis d'une note à payer, le motif si elle est déjà revenue, et le compte qu'une autre personne donne aussi. */
export const avisDeNote = (l: NoteAPayer, partages: string[], notes: Note[]): Avis[] => [
  ...notes
    .filter((n) => n.name === l.note && n.reason)
    .map((n) => ({
      code: 'CAME_BACK',
      // Le serveur garde le motif, sans dire lequel des deux gestes l'a écrit.
      text: `Paiement annulé, ou note renvoyée par la finance : « ${n.reason} ». Avant de payer, demandez si l’argent est déjà parti.`,
    })),
  ...l.notices,
  ...(partages.includes(l.note)
    ? [
        {
          code: 'SHARED_ACCOUNT',
          text: `Une autre personne donne le même compte (${l.account}). Vérifiez avant de payer.`,
        },
      ]
    : []),
];
/** Les notes nées d'heures certifiées. Les factures des prestataires ont leur page. */
export const getNotes = async (): Promise<Note[]> =>
  (await method<Note[]>(`${NOTES}.list_fee_notes`)).filter((n) => n.service_fait);
/** Les mêmes, pour une page que lit aussi un rôle sans droit sur elles. `null` : ce compte ne les lit pas. */
export const getNotesSiPermis = (): Promise<Note[] | null> =>
  getNotes().catch((e) => {
    if (e instanceof RefusServeur && e.status === 403) return null;
    throw e;
  });
export const getPieces = (note: string): Promise<Piece[]> => method(`${NOTES}.list_note_pieces`, { note });
/** Celles de toutes les notes en cours, en une demande : chaque pièce dit la sienne. */
export const getPiecesEnCours = (): Promise<Piece[]> => method(`${NOTES}.list_note_pieces`);
/** Les factures que la finance a validées, parmi celles-ci. `null` : ce compte ne lit pas la comptabilité. */
export async function getFacturesValidees(factures: string[]): Promise<Set<string> | null> {
  if (!factures.length) return new Set();
  try {
    const lues = await resource<{ name: string }[]>('Purchase Invoice', ['name'], {
      name: ['in', factures],
      docstatus: 1,
    });
    return new Set(lues.map((f) => f.name));
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------- le paiement

export type NoteAPayer = {
  note: string;
  /** La référence du bénéficiaire, pas un matricule. */
  employee: string;
  employee_name: string;
  amount: number;
  gross: number;
  withholding: number;
  period: string;
  payment_mode: ModePaiement | null;
  bank_name: string | null;
  account: string | null;
  transfer_order: string | null;
  missing: string[];
  notices: Avis[];
};
export type NotesAPayer = {
  fingerprint: Record<string, string>;
  groups: {
    payment_mode: ModePaiement;
    operator: string | null;
    count: number;
    total: number;
    lines: NoteAPayer[];
  }[];
  under_order: NoteAPayer[];
  blocked: NoteAPayer[];
  total_due: number;
  total_blocked: number;
  shared_accounts: string[];
};
export const getNotesAPayer = (): Promise<NotesAPayer> => writeMethod(`${PAYER}.get_notes_to_pay`, {});
export const getOrdresVacataires = (): Promise<Ordre[]> => method(`${PAYER}.list_note_orders`);
export const getFeuilleVacataires = (notes: string[]): Promise<Document> =>
  writeMethod(`${PIECES}.get_cheque_sheet`, { notes });
export const getOrdreVacataires = (ordre: string): Promise<EtatOrdre> =>
  writeMethod(`${PIECES}.get_transfer_order`, { order: ordre });

export type CompteChange = {
  name: string;
  nom_complet: string;
  payment_mode: ModePaiement | null;
  bank_name: string | null;
  bank_ac_no: string | null;
  iban: string | null;
  mobile_money_operator: string | null;
  mobile_money_number: string | null;
  coordinates_changed_by: string;
  first_paid_on: string | null;
  seen: string;
  changed_by_me: boolean;
  /** Déjà payé une fois : il ne l'est plus tant qu'une autre personne ne confirme pas. */
  blocks: boolean;
  /** Les coordonnées d'avant, si le serveur les rend (demandé à G10). */
  previous?: Partial<CompteChange> | null;
};
export const getComptesChanges = (): Promise<CompteChange[]> => writeMethod(`${PAYER}.get_changed_coordinates`, {});

export type LigneRegistre = {
  date: string;
  note: string;
  name: string;
  tax_id: string | null;
  gross: number;
  withheld: number;
  net: number;
  invoice_number: string | null;
  receipt_number: string | null;
  receipt_date: string | null;
  receipt_amount: number | null;
  paid_on: string | null;
  missing: string[];
};
export type Registre = {
  from_date: string;
  to_date: string;
  edited_on: string;
  count: number;
  gross: number;
  receipts: number;
  withheld: number;
  net: number;
  paid: number;
  lines: LigneRegistre[];
  changes: { note: string; date: string; kind: 'paid' | 'cancelled'; amount: number; journal_entry: string }[];
  warnings: string[];
};
export const getRegistre = ({ annee, mois }: Mois): Promise<Registre> =>
  writeMethod(`${PAYER}.get_vacation_register`, { year: annee, month: mois });
export const getFichierRegistre = ({ annee, mois }: Mois, sorte: 'pdf' | 'xlsx'): Promise<Document> =>
  writeMethod(`${PAYER}.get_vacation_register`, { year: annee, month: mois, output_format: sorte });

// -------------------------------------------------------------------- les réglages

export type Tarif = {
  name: string;
  session_kind: 'CM' | 'TD' | 'TP';
  grade: string;
  hourly_rate: number;
  effective_from: string;
  modified: string;
};
export type Mandat = {
  name: string;
  department: string;
  person: string;
  from_date: string;
  to_date: string | null;
  modified: string;
};
export type TypeSeance = { course_type: string; session_kind: string; modified: string };
export const getTarifs = (): Promise<Tarif[]> =>
  resource(
    'Vacation Rate',
    ['name', 'session_kind', 'grade', 'hourly_rate', 'effective_from', 'modified'],
    {},
    'session_kind asc, grade asc, effective_from desc',
  );
export const getMandats = (): Promise<Mandat[]> =>
  resource(
    'Vacation Certifier',
    ['name', 'department', 'person', 'from_date', 'to_date', 'modified'],
    {},
    'department asc',
  );
/** Les types de séance tels que la direction RH les règle : avec l'état lu, que `getTypesSeance` ne donne pas. */
export const getReglagesTypes = async (): Promise<TypeSeance[]> =>
  (
    await resource<{ name: string; session_kind: string | null; modified: string }[]>(
      'Vacation Course Type',
      ['name', 'session_kind', 'modified'],
      {},
      'name asc',
    )
  ).map((t) => ({ course_type: t.name, session_kind: t.session_kind ?? '', modified: t.modified }));
/** Les filières, par leur fiche : c'est elle que portent les heures et les mandats. */
export const getFilieres = (): Promise<{ name: string; department_name: string }[]> =>
  resource('Department', ['name', 'department_name'], { is_group: 0, disabled: 0 }, 'department_name asc');
/** Les personnes qui ont un compte et un dossier actif : sans dossier, l'espace personnel leur reste fermé. */
export const getPersonnesAvecCompte = (): Promise<{ user_id: string; employee_name: string }[]> =>
  resource('Employee', ['user_id', 'employee_name'], { status: 'Active', user_id: ['is', 'set'] }, 'employee_name asc');

// ----------------------------------------------------------------------- les gestes

export type CorpsVacataire = {
  etat?: string;
  lu?: string;
  motif?: string;
  note?: string;
  piece?: string;
  sorte?: string;
  numero?: string;
  code?: string;
  date?: string;
  montant?: string;
  contenu?: string;
  personne?: string;
  nature?: string;
  grade?: string;
  tarif?: string;
  nom?: string;
  type?: string;
  filiere?: string;
  compte?: string;
  debut?: string;
  fin?: string;
  reference?: string;
  annee?: string;
  mois?: string;
};
export type ReponseVacataire = { status?: string; statut?: string; notices?: Avis[] } | null | undefined | void;

/** Un tarif retiré puis reposé garde le même nom, avec un autre prix : supprimer par le nom ôterait celui qu'on n'a pas lu. */
async function retirerTarif(nom: string, lu: string): Promise<void> {
  const { modified } = await fiche<Tarif>('Vacation Rate', nom);
  if (modified !== lu) throw new RefusServeur('Vacation Rate', 417, '', 'TimestampMismatchError');
  await resourceDelete('Vacation Rate', nom);
}
/** Un geste de l'écran → l'appel au serveur, et ce qu'il doit porter pour partir. */
const GESTES: Record<string, [(keyof CorpsVacataire)[], (c: CorpsVacataire) => Promise<any>]> = {
  rouvrir: [
    ['etat', 'motif'],
    (c) => writeMethod(`${HEURES}.reopen_service_state`, { name: c.etat, reason: c.motif, seen: c.lu ?? '' }),
  ],
  annuler_heures: [
    ['etat', 'motif'],
    (c) => writeMethod(`${HEURES}.cancel_service_state`, { name: c.etat, reason: c.motif, seen: c.lu ?? '' }),
  ],
  relire_campus: [[], () => writeMethod(`${CAMPUS}.replay_campus_sessions`, {})],
  choisir_filiere: [
    ['code', 'filiere'],
    (c) => writeMethod(`${CAMPUS}.choose_campus_department`, { code: c.code, department: c.filiere }),
  ],
  garder_signe: [
    ['reference', 'motif', 'lu'],
    (c) => writeMethod(`${CAMPUS}.close_campus_gap`, { reference: c.reference, reason: c.motif, version: c.lu }),
  ],
  completer: [
    ['personne', 'annee', 'mois'],
    (c) => writeMethod(`${CAMPUS}.open_complement`, { beneficiary: c.personne, year: c.annee, month: c.mois }),
  ],
  emettre: [['etat'], (c) => writeMethod(`${NOTES}.issue_fee_note`, { state: c.etat, seen: c.lu ?? '' })],
  transmettre: [['note'], (c) => writeMethod(`${NOTES}.transmettre_facture`, { name: c.note })],
  deposer: [
    ['note', 'sorte', 'numero', 'date', 'montant', 'contenu'],
    (c) =>
      writeMethod(`${NOTES}.deposit_piece`, {
        note: c.note,
        kind: c.sorte,
        number: c.numero,
        document_date: c.date,
        amount: c.montant,
        content: c.contenu,
        code: c.code || null,
      }),
  ],
  accepter: [['piece'], (c) => writeMethod(`${NOTES}.review_piece`, { piece: c.piece, accept: 1 })],
  refuser: [
    ['piece', 'motif'],
    (c) => writeMethod(`${NOTES}.review_piece`, { piece: c.piece, accept: 0, reason: c.motif }),
  ],
  valider: [['note'], (c) => writeMethod(`${NOTES}.validate_note_invoice`, { note: c.note })],
  renvoyer: [['note', 'motif'], (c) => writeMethod(`${NOTES}.return_fee_note`, { name: c.note, reason: c.motif })],
  confirmer_compte: [
    ['personne', 'lu'],
    (c) => writeMethod(`${PAYER}.confirm_coordinates`, { beneficiary: c.personne, seen: c.lu }),
  ],
  poser_tarif: [
    ['nature', 'grade', 'tarif', 'debut'],
    (c) =>
      resourceCreate('Vacation Rate', {
        session_kind: c.nature,
        grade: c.grade,
        hourly_rate: c.tarif,
        effective_from: c.debut,
      }),
  ],
  retirer_tarif: [['nom', 'lu'], (c) => retirerTarif(c.nom!, c.lu!)],
  regler_type: [
    ['type', 'nature', 'lu'],
    (c) =>
      resourceUpdate('Vacation Course Type', c.type!, {
        session_kind: c.nature === 'aucun' ? '' : c.nature,
        modified: c.lu,
      }),
  ],
  nommer: [
    ['filiere', 'compte', 'debut'],
    (c) =>
      resourceCreate('Vacation Certifier', {
        department: c.filiere,
        person: c.compte,
        from_date: c.debut,
        to_date: c.fin || null,
      }),
  ],
  finir_mandat: [
    ['nom', 'fin', 'lu'],
    (c) => resourceUpdate('Vacation Certifier', c.nom!, { to_date: c.fin, modified: c.lu }),
  ],
};
export const gesteVacataireComplet = (geste: unknown, corps: CorpsVacataire): geste is string =>
  typeof geste === 'string' && Object.hasOwn(GESTES, geste) && GESTES[geste][0].every((cle) => Boolean(corps[cle]));
export const faireGesteVacataire = (geste: string, corps: CorpsVacataire): Promise<ReponseVacataire> =>
  GESTES[geste][1](corps);

// ------------------------------------------------------------- l'espace personnel

/** Ce que lit un responsable de filière : ses séances, sans montant. */
export type EtatACertifier = {
  name: string;
  beneficiary_name: string;
  period_year: string;
  period_month: string;
  seen: string;
  grade: string | null;
  minutes: number;
  lines: Seance[];
  /** Pourquoi cette personne ne peut pas signer cet état ; `null`, elle le peut. */
  blocked: string | null;
  notices: Avis[];
};
export type MesHeures = Omit<EtatComplet, 'reason' | 'seen' | 'notices'>;
export type MaNote = Omit<Note, 'beneficiaire' | 'beneficiaire_nom' | 'purchase_invoice' | 'transmis_le'>;

export const getACertifier = (): Promise<EtatACertifier[]> => method(`${HEURES}.get_services_to_certify`);
/** Le compte de cette session : une pièce déposée par quelqu'un d'autre ne s'ouvre pas dans l'espace personnel. */
export const getMonCompte = (): Promise<string> => method('frappe.auth.get_logged_user');
/** `null` : ce compte n'est celui d'aucun vacataire. */
export async function getMesVacations(): Promise<{ heures: MesHeures[]; notes: MaNote[] } | null> {
  try {
    const [heures, notes] = await Promise.all([
      method<MesHeures[]>(`${HEURES}.get_my_service_states`),
      method<MaNote[]>(`${NOTES}.get_my_factures`),
    ]);
    return { heures, notes: notes.filter((n) => n.service_fait) };
  } catch (e) {
    if (e instanceof RefusServeur && e.status === 403) return null;
    throw e;
  }
}
/** Signe toutes les séances de sa filière. La réponse porte l'état : elle ne va pas à l'écran. */
export const certifierHeures = (etat: string, lu: string, motifs: Record<string, string>): Promise<unknown> =>
  writeMethod(`${HEURES}.certify_service_state`, { name: etat, seen: lu, gap_reasons: motifs });
export const rendreHeures = (etat: string, lu: string, motif: string): Promise<unknown> =>
  writeMethod(`${HEURES}.send_back_service_state`, { name: etat, seen: lu, reason: motif });
