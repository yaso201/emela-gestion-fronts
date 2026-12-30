/* Les numéros des chèques d'une page. Rien ne se défait par étapes : à chaque geste, tout se redonne depuis le début, d'après
   ce qui est coché, écrit par la personne et noté gâché. L'ordre des gestes ne compte donc pas. */

export interface Rang {
  coche: boolean;
  /** Le numéro écrit par la personne : la suite reprend à partir de lui. */
  ecrit?: string;
}
const valable = (n: string) => /^\d{1,18}$/.test(n);
export const suivant = (n: string): string => String(BigInt(n) + 1n).padStart(n.length, '0');

/** Un numéro par rang coché, '' pour les autres : la suite croissante des numéros libres, à partir de `depart`.
 *  `gaches` : perdus sur cette page. `connus` : ceux que le carnet porte déjà. */
export function numeroter(depart: string, rangs: Rang[], gaches: string[], connus: string[] = []): string[] {
  const perdus = new Set(gaches.filter(valable).map(BigInt));
  const pris = new Set([...perdus, ...connus.filter(valable).map(BigInt)]);
  let n = depart;
  const libre = (sauf: Set<bigint>) => {
    while (sauf.has(BigInt(n))) n = suivant(n);
    return n;
  };
  return rangs.map(({ coche, ecrit }) => {
    if (ecrit !== undefined && !valable(ecrit)) return coche ? ecrit : ''; // le serveur dira ce qu'il en pense
    if (ecrit !== undefined) n = ecrit; // décoché, il laisse sa place au suivant
    if (!coche) return '';
    // Ce que la personne écrit est ce que dit le papier : s'il fait doublon, on le montre, on ne le change pas.
    const donne = libre(ecrit === undefined ? pris : perdus);
    pris.add(BigInt(donne));
    n = suivant(donne);
    return donne;
  });
}
/** Le même chèque, ses zéros écrits ou non. */
export const memeNumero = (a: string, b: string): boolean => valable(a) && valable(b) && BigInt(a) === BigInt(b);
/** Le premier numéro porté deux fois, s'il y en a un. */
export const doublon = (numeros: string[]): string | undefined =>
  numeros.find((n, i) => numeros.slice(0, i).some((m) => memeNumero(m, n)));
