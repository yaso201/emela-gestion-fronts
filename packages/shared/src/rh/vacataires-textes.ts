/* ============================================================
   @emela/shared — Ce que les écrans des vacataires disent.
   ============================================================ */
import { FICHE_CHANGEE } from '../erreurs';
import type { RefusServeur } from '../erreurs';
import { COMPTE_FERME } from './client/vacataires';
import type {
  Avis,
  DossierVacataire,
  ReponseVacataire,
  Seance,
  SeanceCampus,
  SortePiece,
  StatutCampus,
  StatutHeures,
  StatutNote,
  StatutPiece,
} from './client/vacataires';
import type { RefusDit } from './paie-textes';

type Etat = { variant: string; label: string };

export const ETAT_HEURES: Record<StatutHeures, Etat> = {
  'A certifier': { variant: 'info', label: 'À certifier' },
  'A corriger': { variant: 'warning', label: 'À corriger' },
  Certifie: { variant: 'success', label: 'Certifié' },
  'Note emise': { variant: 'success', label: 'Note émise' },
  Annule: { variant: 'neutral', label: 'Annulé' },
};
/** Ce que chaque séance du campus est devenue ici. */
export const ETAT_CAMPUS: Record<StatutCampus, Etat> = {
  Attend: { variant: 'warning', label: 'Attend un geste' },
  "Sur l'etat": { variant: 'info', label: 'Dans les heures du mois' },
  'Rien a payer': { variant: 'neutral', label: 'Rien à payer' },
  Titulaire: { variant: 'neutral', label: 'Payée par le salaire' },
  Certifiee: { variant: 'success', label: 'Certifiée' },
  Ecart: { variant: 'error', label: 'Changée après la signature' },
  'Ecart clos': { variant: 'neutral', label: 'Certifiée, écart accepté' },
};
const DIT_CAMPUS: Record<SeanceCampus['campus_status'], string> = {
  Planifie: 'prévue',
  Confirme: 'confirmée',
  Realise: 'faite',
  Annule: 'annulée',
};
export const ETAT_NOTE: Record<StatutNote, Etat> = {
  'A transmettre': { variant: 'warning', label: 'À transmettre' },
  Transmise: { variant: 'info', label: 'En comptabilité' },
  Payee: { variant: 'success', label: 'Payée' },
  Annulee: { variant: 'neutral', label: 'Annulée' },
  Soumise: { variant: 'warning', label: 'Soumise' },
  Rejetee: { variant: 'error', label: 'Rejetée' },
};
export const ETAT_PIECE: Record<StatutPiece, Etat> = {
  Deposee: { variant: 'warning', label: 'À contrôler' },
  Acceptee: { variant: 'success', label: 'Acceptée' },
  Refusee: { variant: 'error', label: 'Refusée' },
  Remplacee: { variant: 'neutral', label: 'Remplacée' },
  Annulee: { variant: 'neutral', label: 'Annulée' },
};
export const PIECES: Record<SortePiece, string> = {
  'Facture normalisee': 'Facture normalisée',
  'Recu AIB': 'Reçu de l’AIB',
};

/** « 3 h 30 », depuis les minutes du serveur. */
export const duree = (minutes: number): string => {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h ? `${h} h` : '', m ? (h ? String(m).padStart(2, '0') : `${m} min`) : ''].filter(Boolean).join(' ') || '0 h';
};
const enHeures = (heures: number): string => duree(Math.round(heures * 60));
/** « Le campus la dit faite : 2 h prévues, 1 h 30 faites. » */
export const direCampus = (s: SeanceCampus): string =>
  `Le campus la dit ${DIT_CAMPUS[s.campus_status]} : ${enHeures(s.planned_hours)} prévues${
    s.campus_status === 'Realise' ? `, ${enHeures(s.delivered_hours)} faites` : ''
  }`;
/** D'où vient une ligne d'heures. `null` : la RH l'a tapée, et le campus n'envoie rien pour ce mois. */
export const origine = (l: Seance): string | null =>
  l.from_campus
    ? `Envoyée par le campus : ${enHeures(l.campus?.planned_hours ?? 0)} prévues, ${duree(l.minutes)} faites`
    : !l.campus
      ? null
      : ['Realisee', 'Prevue'].includes(l.campus.state)
        ? `Tapée par la RH : ${duree(l.minutes)}. Campus : ${enHeures(l.campus.planned_hours)} prévues, ${enHeures(l.campus.delivered_hours)} faites`
        : `Tapée par la RH : ${duree(l.minutes)}`;
/** Une filière porte le sigle de l'établissement dans le nom de sa fiche : la personne lit son nom. */
export const nomFiliere = (fiche: string | null): string => (fiche ?? '').replace(/ - [^-]{1,8}$/, '');
export const jourFr = (jour: string | null): string => (jour ?? '').slice(0, 10).split('-').reverse().join('/');
export const seances = (n: number): string => `${n} séance${n > 1 ? 's' : ''}`;

/** Où en est le contrat, au jour donné. Le serveur coupe l'accès la nuit qui suit le dernier jour. */
export function etatContrat(d: DossierVacataire, jour: string): Etat & { cle: 'cours' | 'fini' } {
  if (d.status !== 'Active') return { variant: 'neutral', label: 'Fini', cle: 'fini' };
  if (!d.contract_end_date) return { variant: 'warning', label: 'Fin à fixer', cle: 'cours' };
  if (d.contract_end_date < jour) return { variant: 'warning', label: 'Accès coupé cette nuit', cle: 'cours' };
  return (d.date_of_joining ?? '') > jour
    ? { variant: 'info', label: 'À venir', cle: 'cours' }
    : { variant: 'success', label: 'En cours', cle: 'cours' };
}
export const periodeContrat = (d: DossierVacataire): string =>
  d.contract_end_date
    ? `Du ${jourFr(d.date_of_joining)} au ${jourFr(d.contract_end_date)}`
    : `Depuis le ${jourFr(d.date_of_joining)}, sans date de fin`;

/** Ce que le campus a répondu à l'engagement : dit tel quel, jamais plus. */
export function direIdentite(statut: string): { dit: string; reste?: string } {
  if (statut === 'provisioned' || statut === 'already_provisioned')
    return { dit: 'Vacataire engagé. Le campus a donné son identité' };
  if (statut === 'review_queued')
    return {
      dit: 'Vacataire engagé',
      reste:
        'Le campus doit vérifier son identité : une personne lui ressemble déjà. Ne l’engagez pas une seconde fois.',
    };
  return {
    dit: 'Vacataire engagé',
    reste:
      statut === 'deferred_configuration'
        ? 'Son identité attend : la liaison avec le campus n’est pas réglée. Rien à refaire : ce nom reste dans « À régler » jusque-là.'
        : `Son identité n’est pas encore reçue du campus${statut ? ` (${statut})` : ''}. Rien à refaire : ce nom reste dans « À régler ».`,
  };
}

/** Réengagé : le dossier est rouvert ici dans tous les cas. Seul `provisioned` dit que le badge du campus l'est aussi. */
export function direRetour(statut: string): { suite?: string; refus?: string } {
  if (statut.startsWith(COMPTE_FERME)) {
    const { suite, refus } = direRetour(statut.slice(COMPTE_FERME.length));
    const ferme =
      'Son compte reste fermé : un administrateur l’avait fermé, et un nouveau contrat ne le rouvre pas. Voyez l’administrateur du système.';
    return refus ? { refus: `${refus} ${ferme}` } : { suite: suite ? `${suite} ${ferme}` : ferme };
  }
  if (statut === 'provisioned' || statut === 'already_provisioned') return {};
  if (statut === 'review_queued')
    return {
      suite: 'Son contrat est rouvert ici. Le campus doit d’abord vérifier son identité avant de rouvrir son accès.',
    };
  if (statut === 'deferred_configuration')
    return {
      suite:
        'Son contrat est rouvert ici. Son accès au campus attend : la liaison n’est pas réglée. Prévenez l’administrateur.',
    };
  return {
    refus:
      'Son contrat est rouvert ici, mais son accès au campus ne l’est pas : le campus a refusé, ou n’a pas répondu. Réessayez avec la même date de fin : seul l’avis au campus repartira.',
  };
}

const FAIT: Record<string, string> = {
  rouvrir: 'Heures rouvertes : corrigez-les, puis elles se certifient de nouveau',
  annuler_heures: 'Heures annulées. Ce que le campus dit fait, s’il y en a, revient à certifier',
  relire_campus: 'Séances relues. Ce qui manque encore est resté dans « Ce qui attend »',
  choisir_filiere: 'Filière choisie : elle vaut pour toutes les séances de ce code, et pour les suivantes',
  garder_signe: 'Ce qui est signé reste. Votre motif est gardé avec la séance',
  completer: 'État complémentaire ouvert : le responsable de la filière le certifie',
  emettre: 'Note émise. Transmettez-la à la comptabilité',
  transmettre: 'Note transmise à la comptabilité',
  deposer: 'Pièce déposée : la finance la contrôle',
  accepter: 'Pièce acceptée',
  refuser: 'Pièce refusée : la personne peut la déposer de nouveau',
  valider: 'Facture validée : la note passe à la personne qui paie, dès que ses deux pièces sont acceptées',
  renvoyer: 'Note renvoyée à la RH',
  confirmer_compte: 'Coordonnées confirmées',
  poser_tarif: 'Tarif enregistré',
  retirer_tarif: 'Tarif retiré',
  regler_type: 'Type de séance enregistré',
  nommer: 'Responsable de filière enregistré',
  finir_mandat: 'Fin enregistrée',
};
export const direFaitVacataire = (geste: string): string => FAIT[geste];
/** Les avis rendus après un dépôt : ils restent en tête de la page. */
export const direAvis = (r: ReponseVacataire): string | undefined =>
  r?.notices?.length ? `À savoir, ce n’est pas un refus. ${r.notices.map((a: Avis) => a.text).join(' ')}` : undefined;

/** À qui revient un geste que le serveur refuse sans dire pourquoi. */
const REVIENT: Record<string, string> = {
  rouvrir: 'à la RH',
  annuler_heures: 'à la RH',
  saisir: 'à la RH',
  engager: 'à la RH',
  fixer_fin: 'à la RH',
  reengager: 'à la RH',
  renvoyer_avis: 'à la RH',
  fiche: 'à la RH',
  relire_campus: 'à la RH',
  choisir_filiere: 'à la RH',
  garder_signe: 'à la RH',
  completer: 'à la RH',
  emettre: 'à la RH',
  transmettre: 'à la RH',
  deposer: 'à la RH, ou au vacataire dans son espace',
  accepter: 'à la finance',
  refuser: 'à la finance',
  valider: 'à la finance',
  renvoyer: 'à la finance ; facture validée, à son responsable',
  confirmer_compte: 'à la RH, à la direction RH ou à la personne qui paie',
  poser_tarif: 'à la direction RH',
  retirer_tarif: 'à la direction RH',
  regler_type: 'à la direction RH',
  nommer: 'à la direction RH',
  finir_mandat: 'à la direction RH',
  certifier: 'au responsable de la filière',
  rendre: 'au responsable de la filière',
};
/** Qui ouvre une page : un profil de cette application couvre plusieurs rôles, et le serveur n'admet pas les mêmes partout. */
const LISENT: Record<string, string> = {
  lire: 'à la RH, à la finance, à la personne qui paie et à la direction',
  lire_paiement: 'à la personne qui paie, à la finance et à la direction',
  lire_comptes: 'à la RH, à la personne qui paie et à la direction',
};
export function direRefusVacataire(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  if (type === 'PermissionError') {
    const deRole = !raison || /^Votre (rôle|compte)/.test(raison);
    if (deRole && LISENT[geste])
      return { type, error: `Votre compte n’ouvre pas cette page. Elle s’ouvre ${LISENT[geste]}.` };
    return { type, error: deRole ? `Ce geste revient ${REVIENT[geste] ?? 'à une autre personne'}.` : raison };
  }
  if (type === 'TimestampMismatchError')
    return {
      type,
      recharger: true,
      // Celle du modèle parle de « document » : la nôtre dit que rien n'est perdu ni écrasé.
      error: ['retirer_tarif', 'regler_type', 'finir_mandat'].includes(geste)
        ? 'Ce réglage a changé depuis que vous avez ouvert la page. Rien n’a été écrit. Rechargez, puis relisez.'
        : ['fiche', 'fixer_fin'].includes(geste) || !raison
          ? FICHE_CHANGEE
          : raison,
    };
  if (geste === 'renvoyer_avis' && /court encore/.test(raison))
    return { type, error: 'Rien à renvoyer : ce contrat n’a pas été rouvert, ou le campus a déjà reçu son avis.' };
  if (type === 'DuplicateEntryError' && geste === 'poser_tarif')
    return { type, error: 'Ce tarif existe déjà pour ce type, ce grade et cette date.' };
  return { type, error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.` };
}
/** Le champ ou la séance que nomme un refus, pour y conduire : « Séance 3 : la matière manque ». */
export const seanceEnCause = (texte: string): number | null => {
  const n = /^Séance (\d+)/.exec(texte)?.[1];
  return n ? Number(n) : null;
};
