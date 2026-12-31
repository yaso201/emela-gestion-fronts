/* ============================================================
   @emela/shared — Réduire, arrêter, rendre : les appels au serveur.
   ------------------------------------------------------------
   Contrat : corpus, gestion/G10/CONTRAT-API-AJUSTEMENTS.md. Aucun montant ne se calcule ici : ce que vaudra un frais
   après un geste ne se dit qu'une fois le geste fait.
   ============================================================ */
import { fiche, getAccessReview, method, resource, writeMethod } from '../rh/client/frappe';
import { getMesRoles } from '../rh/client/paie';
import { francs } from '../rh/paiement-textes';
import { RefusServeur } from '../erreurs';

const API = 'university_finance.api';
const AJUSTER = `${API}.fee_adjustments`;
const RENDRE = `${API}.refund_processing`;

// ------------------------------------------------------------------ qui regarde

/** Le compte connecté : ses boutons dépendent de ses rôles, et de ce qu'il a déjà signé. */
export type Moi = { compte: string; roles: string[]; finance: boolean; direction: boolean };
export async function lireMoi(): Promise<Moi> {
  const [compte, roles] = await Promise.all([method<string>('frappe.auth.get_logged_user'), getMesRoles()]);
  return {
    compte,
    roles,
    finance: roles.some((r) => ['Accounts User', 'Accounts Manager'].includes(r)),
    direction: roles.includes('Director'),
  };
}

// ------------------------------------------------------------------ les ajustements

export type SorteAjustement = 'Remise' | 'Exonération' | 'Bourse' | 'Pénalité' | 'Arrêt' | "Usage d'un avoir";
export type StatutAjustement = 'À approuver' | 'Appliqué' | 'Refusé' | 'Retrait à approuver' | 'Défait';
export type Demande = {
  name: string;
  student_fee: string;
  student_id: string;
  /** Vide : la personne n'est pas encore identifiée. */
  student_name: string | null;
  academic_year: string;
  kind: SorteAjustement;
  amount: number;
  status: StatutAjustement;
  reason: string;
  document: string | null;
  scholarship: string | null;
  credit_note: string | null;
  due_date: string | null;
  stop_date: string | null;
  stop_period: string | null;
  /** La part du frais qui reste due, en pour cent. */
  keep_rate: number;
  requested_by: string | null;
  requested_on: string | null;
  approved_by: string | null;
  applied_on: string | null;
  undo_requested_by: string | null;
  undone_by: string | null;
  undone_on: string | null;
  undo_reason: string | null;
  due_before: number;
  due_after: number;
  /** L'arrêt est à la date que le campus a annoncée. */
  announced?: 0 | 1;
  // Seulement quand la demande attend quelqu'un.
  threshold?: number;
  student_total?: number;
  requester_total?: number;
  approver_roles?: string[];
};
const params = (p: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(Object.entries(p).flatMap(([cle, v]) => (v ? [[cle, v]] : [])));
/** Sans étudiant ni statut : ce qui attend quelqu'un. */
export const lireDemandes = (f: { matricule?: string; statut?: StatutAjustement } = {}): Promise<Demande[]> =>
  method(`${AJUSTER}.list_adjustments`, params({ student_id: f.matricule, status: f.statut }));

/** Un frais, tel que le guichet le lit. */
export type FraisAjuste = {
  name: string;
  fee_category: string;
  program: string;
  academic_level: string | null;
  academic_year: string;
  grand_total: number;
  outstanding_amount: number;
  financial_status: 'NFA' | 'DU' | 'PPY' | 'PYD' | 'RET' | 'ANN' | 'SOL';
  credit_notes: { name: string; credit_amount: number; available: number; credit_type: 'avoir' | 'refund' }[];
  adjustments: { name: string; status: string }[];
};
export type CompteAjuste = { student_id: string; student_name: string | null; fees: FraisAjuste[] };
export const lireCompteAjuste = (matricule: string): Promise<CompteAjuste> =>
  method(`${API}.cash_desk.get_student_account`, { student_id: matricule });
/** Ce que la page montrait de ce frais. Une remise posée ailleurs entre-temps, même en attente, le change. */
export const vuDuFrais = (f: Pick<FraisAjuste, 'outstanding_amount' | 'adjustments'>): string =>
  [f.outstanding_amount, f.adjustments.length, ...f.adjustments.slice(-1).map((a) => a.status)].join('/');
/** Le geste de cette clé est déjà écrit : c'est un renvoi, il ne se compare plus à la page. */
export const cleConnue = async (doctype: 'Fee Adjustment' | 'Fee Refund', cle: string): Promise<boolean> =>
  (await resource<unknown[]>(doctype, ['name'], { request_key: cle })).length > 0;
/** Le matricule d'un frais. `null` : ce compte ne lit pas la fiche, ou elle n'existe pas. */
export const matriculeDuFrais = async (frais: string): Promise<string | null> => {
  try {
    return (await fiche<{ student_id: string }>('Student Fee', frais)).student_id;
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) return null;
    throw e;
  }
};
/** Le seuil de la direction. `null` : illisible, ou plusieurs à la fois ; la page le dit alors sans chiffre. */
export async function lireSeuil(): Promise<number | null> {
  try {
    const lus = await resource<{ parameter_value: string }[]>('Finance Parameter', ['parameter_value'], {
      parameter_key: 'FINANCE.ADJUSTMENT_THRESHOLD',
      is_active: 1,
    });
    const seuil = lus.length === 1 ? Number(lus[0].parameter_value) : NaN;
    return seuil > 0 ? seuil : null;
  } catch {
    return null;
  }
}

export type Bourse = {
  name: string;
  scholarship_name: string;
  rate: number;
  program: string | null;
  academic_year: string | null;
};
/** Les bourses que la finance a validées. Le serveur dit si l'une d'elles vaut pour ce frais. */
export const lireBourses = (): Promise<Bourse[]> =>
  resource(
    'Scholarship Rate',
    ['name', 'scholarship_name', 'rate', 'program', 'academic_year'],
    { is_active: 1, validation_status: 'Validee' },
    'scholarship_name asc',
  );
export const boursesPour = (toutes: Bourse[], f: { program: string; academic_year: string }): Bourse[] =>
  toutes.filter(
    (b) => (!b.program || b.program === f.program) && (!b.academic_year || b.academic_year === f.academic_year),
  );

// ------------------------------------------------------------------ les remboursements

export type StatutRemboursement = 'Draft' | 'Pending Approval' | 'Approved' | 'Paid' | 'Cancelled';
export type Remboursement = {
  name: string;
  credit_note: string;
  student_fee: string;
  student_id: string | null;
  person_id: string;
  student_name?: string | null;
  refund_amount: number;
  payment_mode: string;
  status: StatutRemboursement;
  created_by_user: string;
  created_at: string;
  threshold?: number;
  approver_roles?: string[];
  student_total?: number;
  requester_total?: number;
  return_authorized_by?: string | null;
  return_authorized_on?: string | null;
};
export type Paye = Remboursement & {
  approved_by: string | null;
  /** Le numéro du reçu signé, du chèque ou du virement. Vide : personne n'a dit avoir fait signer. */
  refund_reference: string | null;
  paid_at: string | null;
  paid_by: string | null;
  cashier: string | null;
  owner: string;
};
export type ARendre = {
  name: string;
  student_fee: string;
  student_id: string | null;
  student_name: string | null;
  /** Ce qu'il en reste à rendre. */
  free: number;
  reason: string | null;
  creation: string;
};
export type Remboursements = { refunds: Remboursement[]; returns: Remboursement[]; to_request: ARendre[] };
export const lireRemboursements = (): Promise<Remboursements> => method(`${RENDRE}.list_pending_refunds`);

/** Les remboursements payés, les plus récents d'abord. Le serveur n'a pas de liste pour eux : ils se lisent à la fiche. */
export async function lirePayes(f: { matricule?: string; depuis?: string }): Promise<Paye[]> {
  const lus = await resource<Paye[]>(
    'Fee Refund',
    [
      'name',
      'credit_note',
      'student_fee',
      'student_id',
      'person_id',
      'refund_amount',
      'payment_mode',
      'status',
      'created_by_user',
      'created_at',
      'owner',
      'paid_at',
      'paid_by',
      'cashier',
      'return_authorized_by',
      'approved_by',
      'refund_reference',
    ],
    {
      status: 'Paid',
      ...(f.matricule ? { student_id: f.matricule } : {}),
      ...(f.depuis ? { paid_at: ['>=', f.depuis] } : {}),
    },
    'paid_at desc',
  );
  const noms = await nomsDes(lus.map((r) => r.person_id));
  return lus.map((r) => ({ ...r, student_name: noms.get(r.person_id) ?? null }));
}
/** Les noms, si ce compte lit les personnes. Sinon la ligne montre le matricule. */
async function nomsDes(personnes: string[]): Promise<Map<string, string>> {
  const uniques = [...new Set(personnes.filter(Boolean))];
  // Par lots : la liste voyage dans l'adresse, dont le serveur borne la longueur.
  const lots = Array.from({ length: Math.ceil(uniques.length / 80) }, (_, i) => uniques.slice(i * 80, i * 80 + 80));
  try {
    const lus = await Promise.all(
      lots.map((lot) =>
        resource<{ person_id: string; first_name: string | null; last_name: string | null }[]>(
          'UF Person',
          ['person_id', 'first_name', 'last_name'],
          { person_id: ['in', lot] },
        ),
      ),
    );
    return new Map(lus.flat().map((p) => [p.person_id, [p.first_name, p.last_name].filter(Boolean).join(' ')]));
  } catch {
    return new Map();
  }
}
/** L'état d'un remboursement, relu juste avant d'y toucher. */
export const relireRemboursement = (
  nom: string,
): Promise<{
  status: StatutRemboursement;
  payment_mode: string;
  credit_note: string;
  paid_by: string | null;
  cancelled_by: string | null;
}> => fiche('Fee Refund', nom);
/** Le paiement d'un candidat, relu de même : annulé par un autre, son argent est peut-être déjà rendu. */
export type PaiementRelu = {
  payment_status: string;
  payment_mode: string;
  cancelled_by: string | null;
  cancellation_reason: string | null;
};
export const relirePaiementCandidat = (nom: string): Promise<PaiementRelu> => fiche('Applicant Fee Payment', nom);

// ------------------------------------------------------------------ les candidats

export type PaiementCandidat = {
  name: string;
  applicant_fee: string;
  amount_paid: number;
  payment_mode: string;
  payment_reference: string | null;
  payment_status: string;
  paid_at: string | null;
  receipt_number: string | null;
  owner: string;
  validated_by: string | null;
  candidat: { applicant_id: string; applicant_name: string | null; fee_type: string } | null;
};
const CONFIRMES = ['Confirmé', 'Validé manuellement'];
/** Les paiements confirmés des candidats : depuis un jour, ou ceux qu'on cherche. */
export async function lirePaiementsCandidats(f: { depuis?: string; cherche?: string }): Promise<PaiementCandidat[]> {
  const CHAMPS = ['name', 'applicant_id', 'applicant_name', 'fee_type'];
  type Frais = { name: string; applicant_id: string; applicant_name: string | null; fee_type: string };
  let frais: Frais[] | null = null;
  if (f.cherche) {
    // Par numéro seulement : un nom ne voyage pas dans une adresse.
    frais = await resource<Frais[]>('Applicant Fee', CHAMPS, { applicant_id: ['like', `%${f.cherche}%`] });
    if (!frais.length) return [];
  }
  const paiements: Omit<PaiementCandidat, 'candidat'>[] = [];
  const lire = (filtres: Record<string, unknown>) =>
    resource<Omit<PaiementCandidat, 'candidat'>[]>(
      'Applicant Fee Payment',
      [
        'name',
        'applicant_fee',
        'amount_paid',
        'payment_mode',
        'payment_reference',
        'payment_status',
        'paid_at',
        'receipt_number',
        'owner',
        'validated_by',
      ],
      { payment_status: ['in', CONFIRMES], ...filtres },
      'creation desc',
    );
  if (frais) {
    const noms = [...new Set(frais.map((x) => x.name))];
    for (let i = 0; i < noms.length; i += 60)
      paiements.push(...(await lire({ applicant_fee: ['in', noms.slice(i, i + 60)] })));
  } else {
    paiements.push(...(await lire(f.depuis ? { creation: ['>=', f.depuis] } : {})));
    const noms = [...new Set(paiements.map((p) => p.applicant_fee))];
    frais = [];
    for (let i = 0; i < noms.length; i += 60)
      frais.push(...(await resource<Frais[]>('Applicant Fee', CHAMPS, { name: ['in', noms.slice(i, i + 60)] })));
  }
  const par = new Map(frais.map((x) => [x.name, x]));
  return paiements.map((p) => ({ ...p, candidat: par.get(p.applicant_fee) ?? null }));
}

// ------------------------------------------------------------------ fait sans la direction

export type FaitSeul = {
  /** Ce que c'est : « Remise », « Arrêt défait », « Remboursement ». */
  quoi: string;
  montant: number;
  qui: string;
  second: string | null;
  jour: string;
  etudiant: string;
  motif: string | null;
  /** Ce que la ligne défait, et qui l'avait accordé. */
  precision?: string | null;
};
/** Qui compte comme « la direction » : la personne connectée, et les autres qui portent ce métier. */
async function lireDirection(moi: string): Promise<Set<string>> {
  const { holders } = await getAccessReview();
  return new Set([moi, ...holders.filter((h) => h.roles.includes('Director')).map((h) => h.user)]);
}
/** Les fiches de frais nommées, par lots : la liste voyage dans l'adresse. */
async function lireFrais(noms: string[]): Promise<Map<string, FraisNomme>> {
  const uniques = [...new Set(noms.filter(Boolean))];
  const lus: Omit<FraisNomme, 'etudiant'>[] = [];
  for (let i = 0; i < uniques.length; i += 60)
    lus.push(
      ...(await resource<Omit<FraisNomme, 'etudiant'>[]>(
        'Student Fee',
        ['name', 'student_id', 'person_id', 'grand_total'],
        { name: ['in', uniques.slice(i, i + 60)] },
      )),
    );
  const personnes = await nomsDes(lus.map((f) => f.person_id));
  return new Map(lus.map((f) => [f.name, { ...f, etudiant: personnes.get(f.person_id) || f.student_id }]));
}
type FraisNomme = { name: string; student_id: string; person_id: string; grand_total: number; etudiant: string };
/** Tout ce qui s'est fait depuis ce jour sans l'accord de la direction, le plus récent d'abord. Ni ce qu'un de ses membres a
 *  approuvé, ni ce que `moi` a fait, ni ce que la reprise a écrit sans auteur. */
export async function lireFaitSansMoi(depuis: string, moi: string): Promise<FaitSeul[]> {
  type Annule = {
    amount_paid: number;
    cancelled_by: string;
    cancelled_on: string;
    cancellation_reason: string | null;
    applicant_fee: string;
  };
  type VersementAnnule = Omit<Annule, 'amount_paid' | 'applicant_fee'> & {
    student_fee: string;
    amount: number;
    is_unpaid: 0 | 1;
  };
  type Trace = { source_name: string; pivot_ids: string; creation: string; owner: string };
  const [direction, appliques, defaits, payes, annules, versements, traces] = await Promise.all([
    lireDirection(moi),
    lireDemandes({ statut: 'Appliqué' }),
    lireDemandes({ statut: 'Défait' }),
    lirePayes({ depuis }),
    resource<Annule[]>(
      'Applicant Fee Payment',
      ['amount_paid', 'cancelled_by', 'cancelled_on', 'cancellation_reason', 'applicant_fee'],
      { payment_status: 'Annulé', cancelled_on: ['>=', depuis] },
    ),
    resource<VersementAnnule[]>(
      'Student Fee Payment',
      ['student_fee', 'amount', 'is_unpaid', 'cancelled_by', 'cancelled_on', 'cancellation_reason'],
      { payment_status: 'Cancelled', cancelled_on: ['>=', depuis] },
    ),
    resource<Trace[]>('Integration Log', ['source_name', 'pivot_ids', 'creation', 'owner'], {
      object_type: 'fee_cancellation',
      creation: ['>=', depuis],
    }),
  ]);
  const frais = await lireFrais([...versements.map((v) => v.student_fee), ...traces.map((t) => t.source_name)]);
  const nom = (d: Demande) => d.student_name || d.student_id;
  const accordePar = (d: Demande) => {
    const qui = d.approved_by ?? d.requested_by;
    return qui ? `${d.kind === 'Pénalité' ? 'posée' : 'accordée'} par ${qui}` : null;
  };
  const faits: FaitSeul[] = [
    ...appliques
      .filter((d) => (d.applied_on ?? '') >= depuis)
      .map((d) => ({
        quoi: d.kind as string,
        montant: d.amount,
        // Un départ annoncé par le campus n'a pas de demandeur ; une ligne de la reprise n'a personne.
        qui: d.requested_by ?? d.approved_by ?? '',
        second: d.requested_by ? d.approved_by : null,
        jour: d.applied_on!,
        etudiant: nom(d),
        motif: d.reason,
      })),
    ...defaits
      .filter((d) => (d.undone_on ?? '') >= depuis)
      .map((d) => ({
        quoi: `${d.kind}, défait`,
        montant: d.amount,
        qui: d.undo_requested_by ?? d.undone_by ?? '',
        second: d.undo_requested_by ? d.undone_by : null,
        jour: d.undone_on!,
        etudiant: nom(d),
        motif: d.undo_reason,
        precision: ['Remise', 'Exonération', 'Bourse', 'Pénalité'].includes(d.kind) ? accordePar(d) : null,
      })),
    ...payes.map((r) => ({
      quoi: 'Remboursement',
      montant: r.refund_amount,
      qui: r.created_by_user,
      second: r.approved_by ?? r.paid_by,
      jour: r.paid_at!,
      etudiant: r.student_name || r.student_id || r.person_id,
      motif: null,
    })),
    ...annules.map((p) => ({
      quoi: 'Paiement de candidat, annulé',
      montant: p.amount_paid,
      qui: p.cancelled_by,
      second: null,
      jour: p.cancelled_on,
      etudiant: p.applicant_fee,
      motif: p.cancellation_reason,
    })),
    ...versements.map((v) => ({
      quoi: v.is_unpaid ? 'Versement revenu impayé' : 'Versement annulé',
      montant: v.amount,
      qui: v.cancelled_by,
      second: null,
      jour: v.cancelled_on,
      etudiant: frais.get(v.student_fee)?.etudiant ?? v.student_fee,
      motif: v.cancellation_reason,
    })),
    ...traces.map((t) => {
      const perdues = appliques.filter((d) => d.student_fee === t.source_name);
      const lu = lireTrace(t.pivot_ids);
      return {
        quoi: 'Frais refait',
        montant: frais.get(t.source_name)?.grand_total ?? 0,
        qui: lu.actor || t.owner,
        second: null,
        jour: t.creation,
        etudiant: frais.get(t.source_name)?.etudiant ?? t.source_name,
        motif: lu.reason || null,
        precision: perdues.length
          ? `perdu avec l’ancien frais : ${perdues.map((d) => [`${d.kind} de ${francs(d.amount)}`, accordePar(d)].filter(Boolean).join(', ')).join(' ; ')}`
          : null,
      };
    }),
  ];
  return faits
    .filter((f) => f.qui && f.qui !== moi && !direction.has(f.second ?? ''))
    .sort((a, b) => b.jour.localeCompare(a.jour));
}
function lireTrace(texte: string): { reason?: string; actor?: string } {
  try {
    return JSON.parse(texte) ?? {};
  } catch {
    return {};
  }
}

// ------------------------------------------------------------------ les gestes

export type CorpsAjustement = {
  frais?: string;
  genre?: string;
  montant?: string;
  motif?: string;
  piece?: string;
  /** La clé du geste : née à l'ouverture du tiroir, la même jusqu'à la réponse. */
  cle?: string;
  date?: string;
  bourse?: string;
  demande?: string;
  /** Le montant que la page montrait à qui approuve. */
  lu?: string;
  /** Le reste, ou la date de départ, que la page montrait. */
  vu?: string;
  avoir?: string;
  mode?: string;
  remboursement?: string;
  reference?: string;
  preuve?: string;
  paiement?: string;
  cause?: string;
  matricule?: string;
};
export type ReponseAjustement = {
  name?: string;
  kind?: SorteAjustement;
  status?: string;
  amount?: number;
  outstanding_amount?: number;
  requires_approval?: 0 | 1;
  refund_amount?: number;
  payment_mode?: string;
  paid_by?: string | null;
  [cle: string]: unknown;
};
/** Pourquoi un paiement de candidat s'annule : d'elle dépend si de l'argent se rend. */
export const CAUSES_CANDIDAT: Record<string, string> = {
  jamais: 'L’argent n’est jamais entré',
  rendu: 'Le candidat reprend son argent',
};

type Geste = [(keyof CorpsAjustement)[], (c: CorpsAjustement) => Promise<ReponseAjustement>];
const signe = (c: CorpsAjustement) => ({ reason: c.motif, document: c.piece, request_key: c.cle });
const annulerRendu = (c: CorpsAjustement): Promise<ReponseAjustement> =>
  writeMethod(`${RENDRE}.cancel_refund`, { refund_name: c.remboursement, reason: c.motif });
const GESTES: Record<string, Geste> = {
  ajuster: [
    ['frais', 'genre', 'montant', 'motif', 'piece', 'cle', 'vu', 'matricule'],
    (c) =>
      writeMethod(`${AJUSTER}.request_adjustment`, {
        fee_name: c.frais,
        kind: c.genre,
        amount: c.montant,
        due_date: c.date || null,
        ...signe(c),
      }),
  ],
  bourse: [
    ['frais', 'bourse', 'motif', 'piece', 'cle', 'vu', 'matricule'],
    (c) => writeMethod(`${AJUSTER}.request_scholarship`, { fee_name: c.frais, scholarship: c.bourse, ...signe(c) }),
  ],
  arreter: [
    ['frais', 'date', 'motif', 'piece', 'cle', 'vu', 'matricule'],
    (c) => writeMethod(`${AJUSTER}.request_stop`, { fee_name: c.frais, stop_date: c.date, ...signe(c) }),
  ],
  utiliser: [
    ['avoir', 'frais', 'montant', 'motif', 'cle', 'vu', 'matricule'],
    (c) =>
      writeMethod(`${AJUSTER}.use_credit`, {
        credit_note: c.avoir,
        fee_name: c.frais,
        amount: c.montant,
        reason: c.motif,
        request_key: c.cle,
      }),
  ],
  approuver: [
    ['demande', 'lu', 'matricule'],
    (c) => writeMethod(`${AJUSTER}.approve_adjustment`, { name: c.demande, amount: c.lu }),
  ],
  refuser: [
    ['demande', 'motif'],
    (c) => writeMethod(`${AJUSTER}.refuse_adjustment`, { name: c.demande, reason: c.motif }),
  ],
  defaire: [
    ['demande', 'motif'],
    (c) => writeMethod(`${AJUSTER}.undo_adjustment`, { name: c.demande, reason: c.motif }),
  ],
  demander_rendu: [
    ['avoir', 'montant', 'mode', 'cle', 'vu'],
    (c) =>
      writeMethod(`${RENDRE}.request_refund`, {
        credit_note: c.avoir,
        amount: c.montant,
        payment_mode: c.mode,
        request_key: c.cle,
      }),
  ],
  approuver_rendu: [
    ['remboursement'],
    (c) => writeMethod(`${RENDRE}.approve_refund`, { refund_name: c.remboursement }),
  ],
  payer_rendu: [
    ['remboursement', 'reference'],
    (c) => writeMethod(`${RENDRE}.pay_refund`, { refund_name: c.remboursement, refund_reference: c.reference }),
  ],
  annuler_rendu: [['remboursement', 'motif'], annulerRendu],
  autoriser_retour: [['remboursement', 'motif'], annulerRendu],
  recevoir_retour: [
    ['remboursement', 'preuve'],
    (c) => writeMethod(`${RENDRE}.receive_refund_return`, { refund_name: c.remboursement, proof: c.preuve }),
  ],
  annuler_candidat: [
    ['paiement', 'cause', 'motif'],
    (c) =>
      writeMethod(`${API}.applicant_fees.cancel_applicant_payment`, {
        payment_name: c.paiement,
        reason: `${CAUSES_CANDIDAT[c.cause!]} : ${c.motif}`,
      }),
  ],
};
export const gesteAjustementComplet = (geste: unknown, c: CorpsAjustement): geste is string =>
  typeof geste === 'string' &&
  Object.hasOwn(GESTES, geste) &&
  GESTES[geste][0].every((cle) => Boolean(c[cle])) &&
  (geste !== 'annuler_candidat' || Object.hasOwn(CAUSES_CANDIDAT, c.cause!));
export const faireGesteAjustement = (geste: string, c: CorpsAjustement): Promise<ReponseAjustement> =>
  GESTES[geste][1](c);
