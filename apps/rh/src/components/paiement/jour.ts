/** Aujourd'hui à Porto-Novo, « 2027-03-01 ». */
export const jourCourant = (): string =>
  new Intl.DateTimeFormat('fr-CA', { timeZone: 'Africa/Porto-Novo', dateStyle: 'short' }).format(new Date());
