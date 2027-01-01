/* ============================================================
   @emela/shared — Ce que l'écran des augmentations dit aux personnes.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { LigneRevision, Revision, StatutRevision, Termes } from './client/revisions';
import type { RefusDit } from './paie-textes';
import { direCategorie } from './embauche-textes';
import { francs } from './paiement-textes';
import { direMois } from './retenues-textes';

export const ETAT_REVISION: Record<StatutRevision, { variant: string; label: string }> = {
  Demande: { variant: 'warning', label: 'À décider' },
  Accordee: { variant: 'success', label: 'Accordée' },
  Refusee: { variant: 'neutral', label: 'Refusée' },
};
/** Ce qui change, en une phrase : « + 5 %, catégorie Cadre ». */
export const direHausse = (t: Termes): string =>
  [
    t.raise_kind === 'Pourcentage' && `+ ${Number(t.raise_value).toLocaleString('fr-FR')} %`,
    t.raise_kind === 'Montant' && `+ ${francs(Number(t.raise_value))} par mois`,
    t.new_salary_category && `catégorie ${direCategorie(t.new_salary_category)}`,
    t.new_designation && `poste ${t.new_designation}`,
  ]
    .filter(Boolean)
    .join(', ');
export const direDepuis = (t: Pick<Termes, 'effective_date'>): string =>
  `à partir de ${direMois(t.effective_date.slice(0, 7))}`.replace(/de ([ao])/, 'd’$1');
/** Avant, après, pour une personne. */
export const direChangements = (l: LigneRevision): string =>
  [
    l.new_salary && `${francs(l.old_salary ?? 0)} → ${francs(l.new_salary)}`,
    l.new_category &&
      `${l.old_category ? direCategorie(l.old_category) : 'sans catégorie'} → ${direCategorie(l.new_category)}`,
    l.new_designation && `${l.old_designation || 'sans poste'} → ${l.new_designation}`,
  ]
    .filter(Boolean)
    .join(', ');
/** Ce que la personne a lu d'une ligne, à rendre avec la demande : une ligne changée entre-temps se refuse. */
export const luDeLaLigne = (l: LigneRevision): string =>
  [l.contract, l.old_salary, l.new_salary, l.old_category, l.new_category, l.old_designation, l.new_designation]
    .map((v) => v ?? '')
    .join('|');
export const direCout = (r: Pick<Revision, 'monthly_raise' | 'annual_cost'>): string =>
  `${r.monthly_raise ? `${francs(r.monthly_raise)} de salaires en plus par mois ; ` : ''}${francs(r.annual_cost)} par an, primes et cotisations de l’employeur comprises`;

export function direRefusRevision(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  if (type === 'PermissionError' && (!raison || /^Votre (rôle|compte)/.test(raison)))
    return {
      type,
      error:
        geste === 'rappels'
          ? 'Un rappel se demande par la paie ou les ressources humaines.'
          : geste === 'demander'
            ? 'Une augmentation se demande par la responsable des ressources humaines.'
            : 'Ce geste revient à la direction.',
    };
  return {
    type,
    recharger: type === 'RevisionChangedError',
    error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.`,
  };
}
