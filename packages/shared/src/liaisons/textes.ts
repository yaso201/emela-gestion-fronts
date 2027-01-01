import { direCause } from '../scolarite/textes';
import type { AnneeManquante, Arrive, Cote, Liaisons, Refuse, Venue } from './client';

export const COTE: Record<Cote, string> = { campus: 'Le campus', admission: 'L’admission' };

/** Ce que chacun apporte, ou reçoit de nous. */
export const APPORT: Record<string, string> = {
  inscriptions: 'Inscriptions',
  abandons: 'Abandons',
  heures: 'Heures des vacataires',
  paiements: 'Paiements des candidats',
  droits: 'Droits à payer',
  dossiers: 'Dossiers admis',
  renoncements: 'Refusés et désistés',
  soldes: 'Soldes des étudiants',
  personnel: 'Fiches du personnel',
  numeros: 'Numéros et badges',
};
const UN: Record<string, string> = {
  inscriptions: 'Inscription refusée',
  abandons: 'Abandon refusé',
  heures: 'Heures des vacataires refusées',
  paiements: 'Paiement d’un candidat refusé',
  droits: 'Droits à payer refusés',
  dossiers: 'Dossier admis refusé',
  renoncements: 'Désistement refusé',
  soldes: 'Solde que le campus n’a pas pris',
  personnel: 'Fiche que le campus n’a pas prise',
  numeros: 'Numéro ou badge que le campus n’a pas rendu',
};
export const direRefusLiaison = (r: Refuse): string => UN[r.what] ?? 'Envoi refusé';

/** Les mots de la machine, dits en français. */
const MOTS: Record<string, string> = {
  amount_paid: 'le montant',
  applicant_id: 'le numéro du dossier',
  person_id: 'le numéro de la personne',
  student_id: 'le matricule',
  payment_mode: 'le moyen de paiement',
  terminal_status_date: 'la date de l’abandon',
  academic_year: 'l’année académique',
  etre: 'être',
};
export function direRaison(r: Refuse): string {
  const dit = direCause(r.cause).replace(/[a-z_]+/g, (mot) => MOTS[mot] ?? mot);
  return dit ? dit[0].toUpperCase() + dit.slice(1) : 'Aucune raison donnée.';
}

/** Que faire, en une phrase. */
export function direQueFaire(r: Refuse): string {
  if (r.what === 'inscriptions' && r.can_replay)
    return 'Corrigez ce qui est dit ci-dessus (la grille, le niveau), puis rejouez la demande. Elle repart telle que le campus l’a envoyée.';
  if (r.way === 'envoye')
    return r.can_replay
      ? 'Renvoyez-le. Sinon, la nuit le refait.'
      : 'La nuit le renvoie. S’il reste là deux jours, prévenez l’administrateur.';
  if (r.what === 'inscriptions') return 'La finance corrige, puis rejoue la demande.';
  const renvoi = `Rien de cet envoi n’est gardé ici : ${COTE[r.side].toLowerCase()} doit le corriger et le renvoyer.`;
  return r.is_watched && r.subject
    ? `${renvoi} La ligne partira toute seule quand il passera.`
    : `${renvoi} Quand c’est fait, classez cette ligne.`;
}

const ETAT: Record<Arrive['state'], { texte: string; ton: 'success' | 'warning' | 'neutral' }> = {
  facture: { texte: 'Facturé', ton: 'success' },
  deja: { texte: 'Déjà facturé', ton: 'neutral' },
  pose: { texte: 'Sur son compte', ton: 'success' },
  recu: { texte: 'Reçu, pas encore sur un compte', ton: 'warning' },
  annule: { texte: 'Annulé', ton: 'neutral' },
};
export const etatArrive = (a: Arrive) => ETAT[a.state];

/** « Rien depuis 5 jours », « aujourd'hui », « jamais ». */
export const direSilence = (v: Venue): string =>
  v.silent_days === null
    ? 'Jamais venu'
    : v.silent_days <= 0
      ? 'Aujourd’hui'
      : v.silent_days === 1
        ? 'Hier'
        : `Rien depuis ${v.silent_days} jours`;
export const estMuet = (v: Venue, apres: number): boolean => v.silent_days === null || v.silent_days > apres;

/** Ce qu'une année incomplète empêche, avant qu'on bute dessus. */
export function direAnnee(a: AnneeManquante): { titre: string; suite: string } {
  const combien =
    a.students > 0 ? ` ${a.students} étudiant${a.students > 1 ? 's y sont facturés' : ' y est facturé'}.` : '';
  return a.missing === 'dates'
    ? {
        titre: `Le campus n’a pas envoyé les dates de l’année ${a.year}.`,
        suite: `Aucun départ d’étudiant ne peut s’y noter.${combien}`,
      }
    : {
        titre: `Le campus n’a pas envoyé les deux semestres de l’année ${a.year}.`,
        suite: `Après la rentrée, aucun départ d’étudiant ne peut s’y noter.${combien}`,
      };
}
/** Qui agit, et où. Ici, personne n'invente une date. */
export const direQuiEnvoieLAnnee = (annees: NonNullable<Liaisons['years']>): string =>
  annees.is_set
    ? 'La scolarité crée l’année et ses deux semestres au campus, avec leurs dates. Ils arrivent ici dans la nuit.'
    : 'Les années du campus n’arrivent pas encore ici : c’est à l’administrateur de poser l’adresse du campus et sa clé.';
