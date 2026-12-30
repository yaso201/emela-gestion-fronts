/** "2027-02-01" → "01/02/2027" ; vide si la date manque. */
export const dateFr = (iso?: string | null): string =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '';
