/* ============================================================
   @emela/shared — Ce que les écrans de la scolarité disent.
   Un message d'argent se relit avec cette question : s'il est déjà dans le tiroir, que se passe-t-il quand on obéit ?
   ============================================================ */
import { FICHE_CHANGEE } from '../erreurs';
import type { RefusServeur } from '../erreurs';
import { FAIT_ANNEE } from './annee-textes';
import { francs } from '../rh/paiement-textes';
import type { RefusDit } from '../rh/paie-textes';
import type {
  CorpsScolarite,
  Echeance,
  FraisMalPrice,
  SorteTache,
  StatutFrais,
  Tache,
  Tarif,
  Versement,
} from './client';

type Etat = { variant: string; label: string };

export const ETAT_FRAIS: Record<StatutFrais, Etat> = {
  NFA: { variant: 'neutral', label: 'Pas facturé' },
  DU: { variant: 'info', label: 'À payer' },
  PPY: { variant: 'info', label: 'Payé en partie' },
  PYD: { variant: 'success', label: 'Payé' },
  RET: { variant: 'error', label: 'En retard' },
  ANN: { variant: 'neutral', label: 'Annulé' },
  SOL: { variant: 'success', label: 'Soldé par remise' },
};
export const ETAT_ECHEANCE: Record<Echeance['status'], Etat> = {
  'A payer': { variant: 'info', label: 'À payer' },
  Payee: { variant: 'success', label: 'Payée' },
  'En retard': { variant: 'error', label: 'En retard' },
  Annulee: { variant: 'neutral', label: 'Annulée' },
};
export const FRAIS: Record<string, string> = {
  Scolarite: 'Scolarité',
  "Droits d'inscription": 'Droits d’inscription',
  'Frais de materiel': 'Frais de matériel',
};
export const nomFrais = (categorie: string): string => FRAIS[categorie] ?? categorie;
/** « 100 000 F en espèces, de …, pour sa scolarité ». */
export const POUR: Record<string, string> = {
  Scolarite: 'pour sa scolarité',
  "Droits d'inscription": 'pour ses droits d’inscription',
};
export const MODE: Record<string, { nom: string; en: string; piece: string }> = {
  Especes: { nom: 'Espèces', en: 'en espèces', piece: '' },
  Cheque: { nom: 'Chèque', en: 'par chèque', piece: 'Numéro du chèque' },
  'Mobile Money MTN': { nom: 'Mobile Money MTN', en: 'par Mobile Money MTN', piece: 'Numéro de la transaction' },
  'Mobile Money Moov': { nom: 'Mobile Money Moov', en: 'par Mobile Money Moov', piece: 'Numéro de la transaction' },
  Virement: { nom: 'Virement', en: 'par virement', piece: 'Référence du virement' },
  Acompte: { nom: 'Acompte d’inscription', en: 'par acompte', piece: '' },
};
export const nomMode = (mode: string): string => MODE[mode]?.nom ?? mode;

export function etatVersement(v: Versement): Etat {
  if (v.payment_status === 'Pending') return { variant: 'warning', label: 'Pas encore confirmé' };
  if (v.payment_status === 'Cancelled') return { variant: 'neutral', label: v.is_unpaid ? 'Revenu impayé' : 'Annulé' };
  if (v.proof_status === 'Déclaré, sans preuve') return { variant: 'warning', label: 'Sans preuve' };
  if (v.accounting_status === 'En échec') return { variant: 'warning', label: 'Pas en comptabilité' };
  return { variant: 'success', label: 'Encaissé' };
}

export const jour = (iso?: string | null): string =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '';
export const heure = (at?: string | null): string => (at ? String(at).slice(11, 16) : '');
export const nommer = (nom: string | null, matricule?: string | null): string =>
  nom ?? (matricule ? `Étudiant ${matricule}, nom inconnu` : 'Nom inconnu');
export const cursus = (e: { program: string; academic_level: string | null; academic_year: string }): string =>
  [e.program, e.academic_level, e.academic_year].filter(Boolean).join(', ');

const pluriel = (n: number, mot: string): string => `${n} ${mot}${n > 1 ? 's' : ''}`;

// ------------------------------------------------------------------ à traiter

/** La cause écrite au journal, sans le code que son message porte pour les développeurs. */
export const direCause = (cause?: string | null): string => (cause ?? '').replace(/^[A-Z]\d+ \([^)]*\)\s*:\s*/, '');
const cause = (t: Tache): string => (t.cause ? ` La cause : ${direCause(t.cause)}` : '');

/** Les écritures qui manquent et qui ne sont pas d'un versement : comment la pièce s'appelle. */
const SANS_ECRITURE: Record<string, string> = {
  'Fee Refund': 'Ce remboursement',
  'Fee Adjustment': 'Cet avoir utilisé',
  'Fee Credit Note': 'Cet avoir',
  'Applicant Fee Payment': 'Ce paiement d’un candidat',
  'Cash Closing': 'Cet écart de caisse',
  'Remise Banque': 'Cette remise à la banque',
};

/** Ce qui s'est passé, ce qu'on risque, le geste. */
export const TACHE: Record<
  SorteTache,
  { titre: string; passe: (t: Tache) => string; risque: string; geste: (t: Tache) => string }
> = {
  invalide: {
    titre: 'Paiement d’admission retiré',
    passe: () => 'L’admission a retiré ce paiement après l’avoir annoncé. Le compte de l’étudiant le porte encore.',
    risque: 'L’étudiant paraît avoir payé ce qu’on n’a pas reçu.',
    geste: () => 'Ouvrez son compte, et annulez ce versement.',
  },
  ecriture: {
    titre: 'Écriture manquante',
    passe: (t) =>
      t.doctype === 'Student Fee Payment'
        ? `L’argent est compté à l’étudiant, pas en comptabilité.${cause(t)}`
        : `${SANS_ECRITURE[t.doctype ?? ''] ?? 'Cette pièce'}, ${t.name}, manque en comptabilité.${cause(t)}`,
    risque: 'Les comptes ne disent pas l’argent qu’on a vraiment.',
    geste: (t) =>
      t.is_undone
        ? 'Quelqu’un l’a défaite en comptabilité : elle ne se repasse pas. Un collègue annule le versement, sans rendre l’argent ; puis la personne qui l’a en caisse l’encaisse de nouveau.'
        : 'Corrigez la cause, puis repassez l’écriture, ou toutes d’un coup en haut de page. La nuit les essaie aussi.',
  },
  non_impute: {
    titre: 'Paiement d’inscription à rattacher',
    passe: (t) =>
      t.needs_manager
        ? 'Ce paiement a été saisi à la main. L’admission ne l’a jamais annoncé.'
        : 'L’admission a encaissé ces droits d’inscription. Aucun compte ne les a reçus.',
    risque: 'L’étudiant a payé, et son compte dit qu’il doit encore.',
    geste: () => 'Retrouvez l’étudiant, vérifiez son nom, puis rattachez le paiement à ses droits d’inscription.',
  },
  inscription: {
    titre: 'Inscription refusée',
    passe: (t) => `Le campus a inscrit cet étudiant, et rien n’a pu être facturé.${cause(t)}`,
    risque: 'Il n’a pas de compte : il ne peut pas payer, et personne ne lui demande rien.',
    geste: () => 'Complétez la grille, puis rejouez la demande.',
  },
  acompte: {
    titre: 'Acompte sans preuve',
    passe: () => 'Cet acompte est compté sur la seule parole de l’admission.',
    risque: 'S’il n’est jamais arrivé, l’étudiant doit plus que ce que dit son compte.',
    geste: () => 'Retrouvez-le au relevé ou à la caisse, et notez la pièce. Introuvable : annulez-le depuis le compte.',
  },
  remise: {
    titre: 'Argent de caisse, pas à la banque',
    passe: (t) =>
      ({
        porter: `La caisse de ${t.written_by} est close depuis ${pluriel(t.days ?? 0, 'jour')}. Personne n’en a porté l’argent à la banque.`,
        voir: `${t.written_by} dit l’avoir porté, bordereau ${t.reference}. Cet argent est sorti des caisses depuis ${pluriel(t.days ?? 0, 'jour')}, et personne ne l’a encore vu à la banque.`,
        ecart: `La banque n’a pas crédité le montant du bordereau ${t.reference}, porté par ${t.written_by}. Personne n’a dit pourquoi.`,
        relu: `Le bordereau ${t.reference}, porté par ${t.written_by}, est à la banque. Mais son montant a été lu deux fois, et la première fois il n’était pas juste.`,
      })[t.step ?? 'porter'],
    risque: 'De l’argent qui n’est ni au coffre ni à la banque ne se retrouve plus après quelques semaines.',
    geste: (t) =>
      ({
        porter: 'Portez-le, et notez le numéro du bordereau.',
        voir: 'Une autre personne lit le relevé, et tape le montant qu’elle y voit.',
        ecart: 'Demandez à la banque, puis dites ce que l’écart est devenu.',
        relu: 'Une autre personne ouvre le relevé, et dit si le montant confirmé est le bon.',
      })[t.step ?? 'porter'],
  },
  banque: {
    titre: 'Jamais vu à la banque',
    passe: (t) =>
      t.transfer
        ? `${t.written_by} l’a réparti sur les étudiants de ce payeur il y a ${pluriel(t.days ?? 0, 'jour')}, n° ${t.reference}. Aucun relevé ne l’a encore montré.`
        : `${t.written_by} l’a écrit au guichet il y a ${pluriel(t.days ?? 0, 'jour')}, n° ${t.reference}. Aucun relevé ne l’a encore montré.`,
    risque:
      'Aucune caisse ne l’attend. Si l’étudiant a payé en espèces, ou si le numéro est faux, personne d’autre ne le verra.',
    geste: () =>
      'Une autre personne que celle qui l’a écrit cherche le numéro sur le relevé, et dit qu’elle l’a vu. Introuvable après quelques jours : demandez son reçu à l’étudiant, et prévenez le responsable.',
  },
  prix: {
    titre: 'Droits payés à un autre prix',
    passe: (t) =>
      `L’étudiant a payé ${francs(t.amount ?? 0)} à l’admission. Ses droits d’inscription sont de ${francs(t.grid_price ?? 0)}.`,
    risque: 'Il lui reste une somme à payer, ou à récupérer.',
    geste: () => 'Rien si la grille est juste : le reste ou l’avoir est sur son compte. Sinon, corrigez la grille.',
  },
};
export const ORDRE_TACHES: SorteTache[] = [
  'invalide',
  'ecriture',
  'non_impute',
  'inscription',
  'acompte',
  'remise',
  'banque',
  'prix',
];

// ------------------------------------------------------------------ la grille

export const ETAT_TARIF: Record<Tarif['state'], Etat> = {
  in_force: { variant: 'success', label: 'En vigueur' },
  coming: { variant: 'info', label: 'À venir' },
  ended: { variant: 'neutral', label: 'Fini' },
  inactive: { variant: 'warning', label: 'À activer' },
};
export const BLOQUE: Record<Exclude<FraisMalPrice['blocked'], null>, string> = {
  changed:
    'Il a changé de filière à un prix confirmé par deux personnes : il ne se refait pas ici. Défaites le changement, puis redemandez-le.',
  payment:
    'Un versement est déjà confirmé. Un autre que celui qui l’a reçu l’annule au guichet, sans rendre l’argent ; le frais se refait ; puis l’argent s’encaisse de nouveau, sur le nouveau frais.',
  paid: 'Il est entièrement payé : il ne se refacture pas. La différence se règle avec l’étudiant.',
  no_price: 'La grille n’a plus de prix pour lui : complétez-la d’abord.',
  no_fee:
    'La grille dit que ce programme n’a plus de droits d’inscription. Celui-ci ne se refait pas : s’il ne les doit plus, il lui faut une exonération.',
};

// ------------------------------------------------------------------ les réponses

/** « Afi Essai, SFEE-2026-00012 : … », et le lien vers son compte. */
const versCompte = (c: CorpsScolarite, frais: string, texte: string): Ligne => {
  const qui = c.qui?.[frais];
  return {
    texte: `${qui ? `${qui.nom}, ` : ''}${frais} : ${texte}`,
    vers: `/scolarite/etudiant?matricule=${encodeURIComponent(qui?.matricule ?? '')}`,
  };
};
type Ligne = { texte: string; vers: string };
type Fait = { dit: string; suite?: string | { texte: string; lignes: Ligne[] } };
const FAIT: Record<string, (r: Record<string, any>, c: CorpsScolarite) => Fait> = {
  ...FAIT_ANNEE,
  encaisser: (r) => ({
    dit:
      r.status === 'already_processed' ? 'Ce versement était déjà enregistré' : `Encaissé : reçu ${r.receipt_number}`,
  }),
  confirmer: (r) => ({ dit: `Versement confirmé : reçu ${r.receipt_number}` }),
  annuler_versement: (r, c) => ({
    dit: 'Versement annulé',
    suite: {
      erreur:
        'Le versement est annulé. S’il était saisi deux fois, aucun argent n’est à rendre. S’il était au mauvais étudiant ou au mauvais montant, l’argent est toujours dans la caisse de qui l’a reçu : que cette personne l’encaisse maintenant au bon endroit, avec le bon montant. Sa caisse du jour est close ? Demain, et par elle seule.',
      rendu:
        c.mode === 'Cheque'
          ? 'Le versement est annulé. Rendez maintenant son chèque à l’étudiant.'
          : 'Le versement est annulé. L’argent sort de la caisse de la personne qui l’a encaissé : c’est elle qui le rend. Si sa caisse du jour est déjà close, rendez-le demain : il comptera demain.',
      impaye:
        'Le versement est annulé : il est revenu impayé. Rien n’est à rendre. L’étudiant doit de nouveau cette somme.',
      retire:
        'Le versement est annulé. Ne rendez rien ici : cet argent n’est jamais entré dans une caisse du guichet. L’étudiant doit de nouveau cette somme.',
      repris:
        'Le versement est annulé. Ne rendez rien : il venait de l’ancien suivi, aucune caisse d’ici ne l’a reçu. L’étudiant doit de nouveau cette somme.',
    }[c.cause!],
  }),
  detacher: () => ({
    dit: 'Paiement détaché',
    suite: {
      texte: 'Ne rendez rien : l’argent est toujours à l’admission. Le paiement attend son vrai étudiant.',
      lignes: [{ texte: 'Le rattacher maintenant, dans « À traiter »', vers: '/scolarite/a-traiter' }],
    },
  }),
  nommer: (r) => ({ dit: `Nom enregistré : ${r.first_name} ${r.last_name}` }),
  porter: (r) => ({
    dit: `${francs(r.amount)} portés à la banque`,
    suite: `Bordereau ${r.reference}. Une autre personne dira quand elle le voit au relevé.`,
  }),
  voir_remise: (r) => ({
    dit: `${francs(r.credited_amount)} vus à la banque`,
    suite: r.gap
      ? `L’écart de ${francs(Math.abs(r.gap))} reste à expliquer, plus bas.`
      : r.first_read_by && r.first_reading !== r.credited_amount
        ? `Vous aviez d’abord lu ${francs(r.first_reading)} : un responsable le lira, plus bas.`
        : undefined,
  }),
  expliquer_ecart: () => ({ dit: 'Écart expliqué' }),
  retirer_remise: () => ({ dit: 'Bordereau retiré : les caisses attendent de nouveau' }),
  vu_au_releve: () => ({ dit: 'Vu au relevé' }),
  relire_repris: (r) => ({
    dit: `Compte conforme : ${r.checked} ${r.checked > 1 ? 'étudiants relus' : 'étudiant relu'}`,
  }),
  annoncer: (r) => ({ dit: `${pluriel(r.announced, 'étudiant')} annoncé${r.announced > 1 ? 's' : ''} au campus` }),
  annoncer_un: () => ({ dit: 'Étudiant annoncé au campus' }),
  retirer_repris: () => ({
    dit: 'Retrait demandé',
    suite: 'Un autre responsable de la finance le confirme sur cette page. D’ici là, son compte ne change pas.',
  }),
  confirmer_retrait: (r) => ({
    dit: 'Étudiant retiré de la reprise',
    suite: r.campus_knows
      ? 'Corrigez sa ligne dans le classeur, puis réimportez-la. Le campus connaît déjà son ancien solde : annoncez-le de nouveau après sa relecture.'
      : 'Corrigez sa ligne dans le classeur, puis réimportez-la.',
  }),
  garder_repris: () => ({ dit: 'Il reste dans la reprise' }),
  finir_reprise: (r) =>
    ({
      ending: { dit: 'Fin demandée', suite: 'Un autre responsable de la finance la confirme sur cette page.' },
      reopening: {
        dit: 'Réouverture demandée',
        suite: 'Un autre responsable de la finance la confirme sur cette page.',
      },
      ended: { dit: 'Reprise terminée : plus rien ne s’importe' },
      open: { dit: 'La reprise est ouverte' },
    })[r.state as string]!,
  facturer_inscrit: (r) => ({
    dit:
      r.billed?.length === 1
        ? `Facturé : ${nomFrais(r.billed[0]).toLowerCase()}`
        : 'Étudiant facturé : son compte est ouvert',
  }),
  compter: (r, c) => ({
    dit: 'Caisse comptée',
    suite: !r.difference
      ? `Le compte est juste : ${francs(r.expected_amount)}. Un collègue clôt la caisse.`
      : `Écart de ${francs(r.difference)} : ${francs(r.expected_amount)} attendus, ${francs(r.counted_amount)} comptés. ${
          c.motif
            ? 'Son motif est noté. Un collègue clôt la caisse.'
            : 'Recomptez. S’il reste un écart, écrivez-en le motif : sans lui, la caisse ne se clôt pas.'
        }`,
  }),
  clore: () => ({ dit: 'Caisse close' }),
  rejouer_ecriture: () => ({ dit: 'Écriture passée' }),
  rejouer_ecritures: (r) => ({
    dit: `${pluriel(r.replayed.length, 'écriture')} passée${r.replayed.length > 1 ? 's' : ''}`,
    suite: r.still_failed.length
      ? `${pluriel(r.still_failed.length, 'écriture')} ne passe${r.still_failed.length > 1 ? 'nt' : ''} toujours pas. Chaque ligne dit pourquoi.`
      : undefined,
  }),
  pointer: () => ({ dit: 'Acompte pointé' }),
  rejouer_inscription: () => ({ dit: 'Étudiant facturé : son compte est ouvert' }),
  imputer: () => ({ dit: 'Paiement rattaché à ses droits d’inscription' }),
  preremplir: (r) => ({
    dit: `${pluriel(r.created.length, 'ligne')} ajoutée${r.created.length > 1 ? 's' : ''}, à activer`,
    suite:
      r.skipped.map((l: any) => `${l.program} : ${l.reason}.`).join(' ') ||
      (r.created.length ? undefined : 'Aucun montant à reprendre dans les paramètres.'),
  }),
  ajouter_tarif: () => ({ dit: 'Ligne ajoutée', suite: 'Relisez-la, puis activez-la : elle ne sert pas encore.' }),
  corriger_tarif: () => ({
    dit: 'Prix corrigé',
    suite: 'Les frais déjà facturés n’ont pas bougé. Voyez « Frais à un autre prix » pour les refaire.',
  }),
  activer_tarif: () => ({ dit: 'Ligne active : elle sert aux prochaines inscriptions' }),
  retirer_tarif: () => ({ dit: 'Ligne retirée : elle ne sert plus' }),
  refacturer: (r, c) => ({
    dit: `${r.rebilled.length} frais refait${r.rebilled.length > 1 ? 's' : ''}`,
    suite: {
      texte: `${
        r.refused.length ? `${r.refused.length} frais n’${r.refused.length > 1 ? 'ont' : 'a'} pas bougé. ` : ''
      }Si un versement avait été annulé pour cela, l’argent est encore chez qui l’a reçu : que cette personne l’encaisse maintenant sur le nouveau frais. Sa caisse est close ? Demain, et par elle seule.`,
      lignes: [
        ...r.refused.map((l: any) => versCompte(c, l.fee_name, `pas refait. ${l.cause}`)),
        ...r.rebilled
          .filter((l: any) => l.lost_adjustments?.length)
          .map((l: any) =>
            versCompte(
              c,
              l.fee_name,
              `à accorder de nouveau, si c’est voulu : ${l.lost_adjustments.map((a: any) => `« ${a.kind} » de ${francs(a.amount)}`).join(', ')}.`,
            ),
          ),
      ],
    },
  }),
};
export const direFaitScolarite = (geste: string, r: Record<string, any>, c: CorpsScolarite): Fait => FAIT[geste](r, c);

/** Le geste a répondu sans rien faire : le dire comme un refus, jamais comme un succès. */
export function sansEffet(geste: string, r: Record<string, any>, c: CorpsScolarite): string {
  if (geste === 'rejouer_ecriture' && r.still_failed?.length)
    return 'L’écriture ne passe toujours pas. Corrigez la cause, écrite sur la ligne, puis recommencez.';
  if (geste === 'rejouer_ecriture' && !r.replayed?.length)
    return 'Il n’y avait rien à repasser : cette écriture n’est plus en échec. Rechargez la page.';
  if (geste === 'rejouer_inscription' && r.status === 'rejected') return r.error ?? 'La demande est encore refusée.';
  if (geste === 'facturer_inscrit' && r.billed && !r.billed.length)
    return 'Rien n’est facturé : cet étudiant l’était déjà. Comparez la liste de nouveau.';
  if (geste === 'refacturer' && !r.rebilled?.length)
    return (
      r.refused?.map((l: any) => versCompte(c, l.fee_name, l.cause).texte).join(' ') || 'Aucun frais n’a été refait.'
    );
  return '';
}

/** Rien n'est écrit : la personne relit, coche, et renvoie. */
export function aVerifier(geste: string, r: Record<string, any>): RefusDit | null {
  // La somme attendue ne se dit pas ici : qui lit le relevé la retaperait.
  if (geste === 'voir_remise' && r.to_reread)
    return {
      error: `Ce n’est pas la somme des caisses de ce bordereau. Votre première lecture, ${francs(r.first_reading)}, est gardée avec votre nom. Relisez le relevé. C’est bien le montant que vous venez de taper ? Cochez, puis confirmez. Sinon, corrigez-le.`,
      type: 'EcartARelire',
    };
  if (geste !== 'nommer' || r.is_written !== false) return null;
  const autres = r.same_person
    .map((p: any) => [p.student_id ?? 'candidat sans matricule', p.program].filter(Boolean).join(', '))
    .join(' ; ');
  return {
    error: `Même nom, même jour de naissance : ${autres}. Si c’est la même personne, elle a deux matricules : prévenez la scolarité, et n’écrivez rien ici. Sinon, cochez, puis enregistrez.`,
    type: 'MemePersonne',
  };
}

export const COMPTE_CHANGE =
  'Ce compte a changé pendant que vous le lisiez. Rien n’est parti. Rechargez la page, relisez le reste dû, puis recommencez.';
/** De l'argent déjà rendu une fois ne se rend pas deux. */
export const dejaAnnule = (v: Versement): string =>
  v.cancelled_by_me
    ? `Vous l’avez déjà annulé : « ${v.cancellation_reason} ». Ne rendez rien une seconde fois.`
    : `Déjà annulé par ${v.cancelled_by ?? 'un collègue'} : « ${v.cancellation_reason} ». Ne rendez rien sans lui parler.`;
export const DEJA_CONFIRME = 'Ce versement est déjà confirmé. Rien de plus n’a été fait : rechargez la page.';
export const PRIX_CHANGE =
  'La grille, ou un de ces frais, a changé pendant que vous lisiez la page. Rien n’est refait. Rechargez-la, relisez les prix, puis recommencez.';
/** Ce que devient un prix qui sert déjà ; rien si les montants ne bougent pas. */
export function direNouveauPrix(t: Tarif, c: CorpsScolarite): string {
  const lignes = (
    [
      ['Droits d’inscription', t.registration_fee, c.droits],
      ['Scolarité', t.tuition_fee, c.scolarite],
    ] as const
  )
    .filter(([, avant, apres]) => avant !== Number(apres ?? 0))
    .map(([nom, avant, apres]) => `${nom} : ${francs(avant)} devient ${francs(Number(apres ?? 0))}.`);
  if (!t.is_active || !lignes.length) return '';
  return `${lignes.join(' ')} Tout de suite, pour chaque inscription qui arrive. Relisez, cochez, puis corrigez.`;
}
export const CAISSE_CHANGEE =
  'Cette caisse a changé pendant que vous la lisiez. Elle n’est pas close. Rechargez la page et relisez-la.';
export const CAISSIER_CHANGE =
  'Un autre compte s’est connecté sur ce poste depuis que cette page est ouverte. Rien n’est parti : l’argent serait allé dans sa caisse. Rechargez la page, et voyez qui est connecté.';
export const VERSEMENT_INCERTAIN =
  'Le versement est peut-être déjà enregistré. Gardez l’argent, et rechargez la page : elle vous le dira.';
export const ARGENT_INCERTAIN =
  'Le serveur n’a pas confirmé : le geste est peut-être fait. Rechargez la page avant de recommencer.';

const REVIENT: Record<string, string> = {
  detacher: 'au responsable de la finance',
  expliquer_ecart: 'au responsable de la finance',
  annoncer: 'au responsable de la finance',
  annoncer_un: 'au responsable de la finance',
  confirmer_retrait: 'au responsable de la finance',
  finir_reprise: 'au responsable de la finance',
  facturer_inscrit: 'au responsable de la finance',
  preremplir: 'au responsable de la finance',
  ajouter_tarif: 'au responsable de la finance',
  corriger_tarif: 'au responsable de la finance',
  activer_tarif: 'au responsable de la finance',
  retirer_tarif: 'au responsable de la finance',
  compter_absent: 'au responsable de la finance',
  preparer_annee: 'au responsable de la finance',
  corriger_dates: 'au responsable de la finance',
  poser_dates: 'au responsable de la finance',
  ajouter_programme: 'au responsable de la finance',
  retirer_programme: 'au responsable de la finance',
  rapprocher_programme: 'au responsable de la finance',
  retirer_rapprochement: 'au responsable de la finance',
  activer_annee: 'à un autre responsable de la finance que celui qui l’a proposée',
  refacturer: 'au responsable de la finance',
};

/** Un refus du serveur → la phrase de l'écran : la sienne, et la suite quand elle manque. */
export function direRefusScolarite(e: RefusServeur, geste: string): RefusDit {
  const { type, raison, status } = e;
  const dit = (error: string, plus: Partial<RefusDit> = {}): RefusDit => ({ error, type, ...plus });
  if (type === 'TimestampMismatchError') return dit(FICHE_CHANGEE, { recharger: true });
  if (status === 403)
    return dit(
      raison && !/^Votre (rôle|compte)/.test(raison) ? raison : `Ce geste revient ${REVIENT[geste] ?? 'à la finance'}.`,
    );
  if (geste === 'facturer_inscrit') {
    if (/niveau inconnu|aucun tarif pour le niveau/.test(raison))
      return dit(
        'La grille a un prix par niveau. Écrivez le sien, comme dans la grille : L1, L2, M1. Rien n’est facturé.',
      );
    return dit(raison.replace(/[A-Z]\d+ \([^)]*\)\s*:\s*/g, '') || 'Rien n’est facturé.');
  }
  if (geste === 'encaisser') {
    if (type === 'DuplicateEntryError')
      return dit(
        `${raison} Vérifiez le numéro. Si ce versement a été annulé par erreur, ressaisissez-le en ajoutant « bis » au numéro.`,
      );
    if (/est close/.test(raison))
      return dit(
        `${raison} Rien n’est enregistré. Rendez l’argent, ou remettez-le à un collègue contre son reçu. Ne le gardez pas sans reçu.`,
      );
    if (/a déjà servi/.test(raison)) return dit(`${raison} Vérifiez le numéro. Rien n’est enregistré.`);
  }
  return dit(raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a été fait.');
}
