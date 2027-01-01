/* ============================================================
   @emela/shared — Ce que disent les réglages de la paie, de la fin d'exercice et du paiement.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import { nomDuReglage } from './client/reglages';
import type { Calendrier, CompteBanque, CompteManquant, Reglage, ValeurReglee } from './client/reglages';
import { francs } from './paiement-textes';
import type { RefusDit } from './paie-textes';

const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');
const mois = (m: string): string =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export const REGLAGES_DITS = {
  diviseur: {
    titre: 'Le prix d’un jour de congé',
    aide: 'Le salaire du mois, divisé par un nombre de jours. Il sert à compter les congés dus en fin d’exercice.',
  },
  treizieme: {
    titre: 'Le treizième mois',
    aide: 'Compté, il ajoute à la fin de l’exercice ce qui en est couru depuis janvier.',
  },
  dimanches: {
    titre: 'Les dimanches dans un congé',
    aide: 'Comptés, une semaine de congé prend sept jours. Pas comptés, elle en prend six.',
  },
  compte_banque: {
    titre: 'La banque au plan comptable',
    aide: 'Les virements de salaires s’écrivent à ce compte, dans les écritures.',
  },
  mtn: { titre: 'Le compte qui paie par MTN', aide: 'L’argent des salaires versés par MTN sort de ce compte.' },
  celtiis: {
    titre: 'Le compte qui paie par Celtiis',
    aide: 'L’argent des salaires versés par Celtiis sort de ce compte.',
  },
  frais: {
    titre: 'Le compte des frais de l’opérateur',
    aide: 'Ce que l’opérateur prend à l’université pour chaque envoi.',
  },
  boite: {
    titre: 'La boîte des menues dépenses',
    aide: 'Ce qu’elle contient quand elle est pleine. Sans montant, il n’y a pas de boîte.',
  },
  banque: {
    titre: 'Le compte de banque de l’université',
    aide: 'L’ordre de virement demande à la banque de prendre les salaires sur ce compte.',
  },
  signataires: {
    titre: 'Qui signe l’ordre de virement',
    aide: 'Une fonction par signature, telle qu’elle s’imprime au bas de l’ordre.',
  },
} as const;

export function direValeurReglage(cle: string, valeur: string, nomDuCompte?: string | null): string {
  const nom = nomDuReglage(cle);
  if (nom === 'treizieme') return valeur === '1' ? 'Compté' : 'Pas compté';
  // Le serveur garde « les dimanches ne se comptent pas » : oui ou non.
  if (nom === 'dimanches') return valeur === '1' ? 'Pas comptés' : 'Comptés';
  if (nom === 'diviseur') return `Le mois divisé par ${valeur.replace('.', ',')}`;
  if (nom === 'boite') return francs(Number(valeur));
  if (nom === 'banque') {
    const c: CompteBanque = JSON.parse(valeur);
    return `${c.bank}, ${c.branch}, ${c.address}. Compte ${c.number}, au nom de ${c.holder}`;
  }
  if (nom === 'signataires') return (JSON.parse(valeur) as string[]).join(', puis ');
  return nomDuCompte ? `${valeur}, ${nomDuCompte}` : `Compte ${valeur}`;
}

/** Les comptes à donner avant la paie, et pour combien de personnes. Jamais un nom. */
export const direComptesManquants = (manque: CompteManquant[]): string[] =>
  manque.map((m) => {
    const gens = `${m.people} personne${m.people > 1 ? 's' : ''}`;
    const pas = `${gens} ne ${m.people > 1 ? 'pourront' : 'pourra'} pas être payée${m.people > 1 ? 's' : ''}`;
    if (m.operator === 'Banque') return `Le compte de banque de l’université n’est pas donné : ${pas} par virement.`;
    return m.operator
      ? `Le compte qui paie par ${m.operator} n’est pas choisi : ${pas}.`
      : 'Le compte des frais de l’opérateur n’est pas choisi : ces frais ne pourront pas s’écrire.';
  });

/** Qui, quand, et depuis quand : sous chaque réglage. */
export function direQuiEtQuand(v: ValeurReglee): string {
  const depuis = `Vaut depuis le ${jour(v.since)}`;
  if (!v.by) return `${depuis}. Valeur livrée avec le logiciel : personne ne l’a changée.`;
  const qui = v.asked_by
    ? `Demandé par ${v.asked_by} le ${jour(v.on)}, accordé par ${v.by}`
    : `Changé par ${v.by}, le ${jour(v.on)}`;
  return `${qui}. ${depuis}${v.first_month ? ` ; premier mois payé avec : ${mois(v.first_month)}` : ''}.`;
}

/** Une valeur déjà enregistrée, qui ne vaut pas encore. */
export const direAVenir = (r: Reglage, dire: (valeur: string) => string): string | null =>
  r.coming && `À partir du ${jour(r.coming.since)} : ${dire(r.coming.value)}.`;

export const direDemande = (r: Reglage): string =>
  r.pending
    ? `${direValeurReglage(r.key, r.pending.value, r.pending.label)}${nomDuReglage(r.key) === 'boite' ? ', dès l’accord' : `, à partir du ${jour(r.pending.since)}`}. Demandé par ${r.pending.by}, le ${jour(r.pending.on)}. D’après : ${r.pending.source}`
    : '';

/** Ce qu'une demande change au calendrier : « + 10/03/2027, Ramadan ». */
export const direJoursChanges = (c: Calendrier): string =>
  (c.pending?.days ?? [])
    .filter((j) => j.change)
    .map((j) => `${j.change === 'added' ? 'Ajouté' : 'Retiré'} : ${jour(j.date)}, ${j.name}`)
    .join('. ');

const DEMANDE = {
  dit: 'Demande enregistrée',
  suite: 'Demande enregistrée. Rien ne change encore : une autre personne l’accorde ou la refuse.',
};
const FAITS: Record<string, { dit: string; suite?: string }> = {
  demander_reglage: DEMANDE,
  demander_banque: DEMANDE,
  demander_signataires: DEMANDE,
  ajouter_ferie: DEMANDE,
  deplacer_ferie: DEMANDE,
  retirer_ferie: DEMANDE,
  ecrire_employeur: { dit: 'Employeur enregistré' },
  accorder_reglage: { dit: 'Réglage accordé' },
  refuser_reglage: { dit: 'Demande refusée : rien n’a changé' },
  retirer_reglage: { dit: 'Demande retirée : rien n’a changé' },
};
export const direFaitReglage = (geste: string): { dit: string; suite?: string } => FAITS[geste];

export const direRefusReglage = (e: RefusServeur): RefusDit => ({
  type: e.type,
  error:
    e.status === 403 && !e.raison
      ? 'Ce geste revient à l’administration ou à la direction.'
      : e.raison || 'Le serveur a refusé, sans dire pourquoi. Rien n’a changé.',
});
