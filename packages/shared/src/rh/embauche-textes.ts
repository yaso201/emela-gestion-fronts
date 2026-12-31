/* ============================================================
   @emela/shared — Ce que l'écran de l'embauche dit aux personnes.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { ContratEmbauche, Embauche, Manque } from './client/embauche';
import type { RefusDit } from './paie-textes';
import { francs } from './paiement-textes';
import { jourFr } from './vacataires-textes';

export const TYPES_CONTRAT = ['CDI', 'CDD', 'Temps partiel', 'Apprentissage', 'Etranger'];
export const direTypeContrat = (t: string): string => (t === 'Etranger' ? 'Travailleur étranger' : t);
export const CATEGORIES: [string, string][] = [
  ['Cadre', 'Cadre'],
  ['Agent de maitrise', 'Agent de maîtrise'],
  ['Employe', 'Employé'],
  ['Ouvrier', 'Ouvrier'],
];
export const direCategorie = (c: string | null): string => CATEGORIES.find(([code]) => code === c)?.[1] ?? 'non dite';

/** « CDI, à partir du 01/02/2027, 300 000 F de base ». */
export const direContrat = (c: ContratEmbauche): string =>
  `${direTypeContrat(c.contract_type)}, ${c.end_date ? `du ${jourFr(c.start_date)} au ${jourFr(c.end_date)}` : `à partir du ${jourFr(c.start_date)}`}, ${francs(c.base_salary)} de base`;

/** Ce qui manque, et ce que cela empêche. */
export const MANQUES: Record<Manque, string> = {
  payment: 'Son mode de paiement, ou son compte : sans lui, son salaire ne peut pas partir.',
  cnss: 'Son numéro CNSS : la déclaration du trimestre le demande.',
  ifu: 'Son IFU : la déclaration des salaires le demande.',
  account: 'Son compte pour l’espace personnel : sans lui, la personne ne voit pas ses bulletins.',
};

/** Où en est l'embauche, et qui l'attend. */
export function etapeEmbauche(e: Embauche): { variant: string; label: string; suite: string } {
  const c = e.hire?.contract;
  if (!c)
    return {
      variant: 'error',
      label: 'Sans contrat',
      suite:
        'Aucun contrat n’est relié à cette embauche. Regardez à la page Contrats avant d’en saisir un : sans contrat actif, cette personne n’est pas payée.',
    };
  if (c.status === 'Brouillon')
    return {
      variant: 'warning',
      label: 'À approuver',
      suite: 'Le contrat attend l’accord d’une autre personne. D’ici là, cette personne n’est pas payée.',
    };
  if (c.status !== 'Actif') return { variant: 'neutral', label: c.status, suite: '' };
  return e.hire!.missing.length || e.hire!.identity_pending || e.hire!.badge_pending
    ? { variant: 'info', label: 'À compléter', suite: '' }
    : { variant: 'success', label: 'Terminée', suite: '' };
}

export const direRefusEmbauche = ({ type, raison }: RefusServeur): RefusDit => ({
  type,
  recharger: /depuis que la page est ouverte/.test(raison),
  error:
    type === 'PermissionError' && !raison
      ? 'Votre compte n’a pas le droit de faire ce geste. Il revient aux ressources humaines, ou à la direction pour un accord.'
      : raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.`,
});
