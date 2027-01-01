/* Les comptes, dits en français : les métiers, et ce qu'un geste a fait. */
import type { MetierTenu, NomGesteCompte, RenduCompte } from './client/comptes';

const METIERS: Record<string, string> = {
  Employee: 'Salarié',
  'Employee Self Service': 'Salarié (espace personnel)',
  'Leave Approver': 'Approuve des congés',
  'Expense Approver': 'Approuve des dépenses',
  'HR User': 'Gestionnaire RH',
  'HR Manager': 'Responsable RH',
  'Payroll User': 'Prépare la paie',
  'Payment User': 'Prépare et émet la paie',
  'Payment Manager': 'Valide et paie',
  Caisse: 'Tient la caisse du guichet',
  'Accounts User': 'Comptable',
  'Accounts Manager': 'Responsable comptable',
  Director: 'Direction',
  'Responsable de filiere': 'Responsable de filière',
  'RH SSM': 'Tient les comptes (RH)',
  'Gestion SM': 'Tient les comptes (RH)',
  'System Manager': 'Administrateur du système',
  'Integration Service': 'Machine : échanges entre serveurs',
};
/** Un métier que la gestion ne nomme pas garde son nom d'ERPNext. */
export const nomMetier = (role: string): string => (Object.hasOwn(METIERS, role) ? METIERS[role] : role);
const liste = (roles: string[]) => roles.map((r) => `« ${nomMetier(r)} »`).join(', ');

/** Ce que la personne garde. Deux métiers, un seul retiré : l'autre reste ouvert. Un compte fermé n'agit plus : on dit alors
 *  ce que la réouverture rendrait. */
export const direReste = (roles: string[], ferme = false): string => {
  if (ferme)
    return roles.length
      ? `Rouvert, ce compte redonne : ${liste(roles)}.`
      : 'Ce compte n’a plus aucun métier : rouvert, il ne donne accès à rien.';
  return roles.length
    ? `Cette personne peut encore agir comme ${liste(roles)}.`
    : 'Aucun métier ne lui reste. Son compte s’ouvre encore : fermez-le si cette personne part.';
};

export const direDernier = (m: Pick<MetierTenu, 'others' | 'needed'>): string =>
  m.others || !m.needed
    ? ''
    : 'Personne d’autre ne tient ce métier : ce qu’il fait s’arrêtera. Donnez-le d’abord à quelqu’un.';

/** À qui reviendrait de rouvrir. Dit avant de fermer. */
export const direQuiRouvre = (autres: number): string =>
  autres
    ? 'Un autre administrateur pourra le rouvrir ; pas la personne qui le ferme.'
    : 'Attention : personne ne pourra le rouvrir. Il y faut un autre administrateur que vous, et chacun de vous deux relié à son propre dossier.';

export function direFaitCompte(geste: NomGesteCompte, rendu: RenduCompte, metier: string, ferme = false): string {
  if (rendu.already) return 'C’était déjà fait. Rien n’a changé.';
  if (geste === 'retirer')
    return `« ${nomMetier(metier)} » est retiré, tout de suite. ${direReste(rendu.roles ?? [], ferme)}`;
  return {
    fermer: 'Le compte est fermé : ni session, ni clé, ni second facteur. Son historique et sa paie n’ont pas bougé.',
    rouvrir:
      'Le compte est rouvert, avec ses métiers d’avant : relisez-les. Le second facteur sera à régler de nouveau.',
    facteur: 'À la prochaine connexion, cette personne réglera son code sur son nouveau téléphone.',
    marquer: 'Noté « à retirer ». Rien n’est retiré : la personne qui tient les comptes le fera.',
    maintenir: 'Le métier est maintenu.',
  }[geste];
}
