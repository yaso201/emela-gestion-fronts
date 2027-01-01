import type { EtatReprise, SorteReprise } from './client';

export const SORTE: Record<SorteReprise, string> = {
  salaries: 'Salariés',
  vacataires: 'Vacataires',
  etudiants: 'Étudiants',
};
export const titreReprise = (r: { kind: SorteReprise | null }): string =>
  r.kind ? SORTE[r.kind] : 'Classeur pas encore lu';

type Badge = { label: string; variant: string };
const ETATS: Record<EtatReprise, Badge> = {
  Draft: { label: 'À lire', variant: 'neutral' },
  'To fix': { label: 'À corriger', variant: 'error' },
  Checked: { label: 'Prêt à écrire', variant: 'info' },
  Running: { label: 'En cours', variant: 'warning' },
  Completed: { label: 'Écrit', variant: 'success' },
  'Completed with anomalies': { label: 'Écrit, avec des anomalies', variant: 'warning' },
  Failed: { label: 'Arrêtée', variant: 'error' },
  Erased: { label: 'Effacé', variant: 'neutral' },
};
export const etatReprise = (etat: EtatReprise): Badge => ETATS[etat] ?? { label: etat, variant: 'neutral' };

const s = (n: number) => (n > 1 ? 's' : '');
/** Ce qu'on dit après un geste. Une tâche qui part n'a encore rien écrit : elle ne se dit pas faite. */
export function direFaitReprise(geste: string, rendu: any): { dit: string } {
  switch (geste) {
    case 'creer_noms':
      return { dit: `${rendu.created} nom${s(rendu.created)} créé${s(rendu.created)}. Le classeur se relit.` };
    case 'importer':
      return { dit: 'L’écriture est lancée.' };
    case 'effacer':
      return { dit: `${rendu.erased} fiche${s(rendu.erased)} effacée${s(rendu.erased)}.` };
    case 'retirer':
      return { dit: 'Reprise retirée, et son classeur avec elle.' };
    default:
      return { dit: 'Le classeur se relit.' };
  }
}
