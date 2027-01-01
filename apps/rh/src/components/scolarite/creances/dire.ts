import { francs } from '@emela/shared/rh-data';

/** Un mouvement se lit avec son signe : « + 600 000 F », « − 50 000 F ». */
export const signe = (somme: number): string =>
  somme ? `${somme > 0 ? '+' : '−'} ${francs(Math.abs(somme))}` : francs(0);
/** Le numéro d'une fiche, jamais autre chose. */
export const ficheDemandee = (url: URL): string => {
  const nom = url.searchParams.get('fiche') ?? '';
  return /^[\w-]{4,40}$/.test(nom) ? nom : '';
};
