export const ROUTE = '/api/scolarite/ajustements/geste';
/** Le premier jour d'une lecture qui remonte de `jours` jours, « 2026-10-02 ». */
export const ilYaJours = (jour: string, jours: number): string =>
  new Date(Date.parse(jour) - jours * 86_400_000).toISOString().slice(0, 10);
/** Le matricule demandé, jamais un nom. */
export const matriculeDemande = (url: URL): string => (url.searchParams.get('matricule') ?? '').trim();
