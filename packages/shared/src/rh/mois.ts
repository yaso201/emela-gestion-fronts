/* Le mois de paie dans une adresse et dans une phrase. */

export type Mois = { annee: string; mois: string };

const NOMS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/** Les douze mois, pour une liste : `['01', 'janvier']`… */
export const LES_MOIS: [string, string][] = NOMS.map((nom, i) => [String(i + 1).padStart(2, '0'), nom]);

/** « février 2027 ». */
export const nomDuMois = ({ annee, mois }: Mois): string => `${NOMS[Number(mois) - 1] ?? mois} ${annee}`;

/** « de février 2027 », « d’avril 2027 ». */
export const deMois = (m: Mois): string => (/^[ao]/.test(nomDuMois(m)) ? `d’${nomDuMois(m)}` : `de ${nomDuMois(m)}`);

const lire = (annee: string | null, mois: string | null): Mois | null =>
  /^\d{4}$/.test(annee ?? '') && /^(0[1-9]|1[0-2])$/.test(mois ?? '') ? { annee: annee!, mois: mois! } : null;

/** Le mois demandé par l'adresse : `?mois=2027-02`, ou les deux listes `?a=2027&m=02`. */
export function moisDemande(url: URL): Mois | null {
  const [annee = null, mois = null] = (url.searchParams.get('mois') ?? '').split('-');
  return lire(annee, mois) ?? lire(url.searchParams.get('a'), url.searchParams.get('m'));
}

/** Le mois en cours à Porto-Novo. */
export function moisCourant(): Mois {
  const [annee, mois] = new Intl.DateTimeFormat('fr-CA', {
    timeZone: 'Africa/Porto-Novo',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .split('-');
  return { annee, mois };
}

/** « 30/12/2026 à 16:17 », depuis la date du serveur. */
export const quand = (at: string): string => {
  const [jour, heure = ''] = at.split(/[ T]/);
  return `${jour.split('-').reverse().join('/')}${heure ? ` à ${heure.slice(0, 5)}` : ''}`;
};
