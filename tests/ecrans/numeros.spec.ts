/* Les numéros des chèques, sans navigateur : quatre cents suites de gestes au hasard, contrôlées après chaque geste. */
import { expect, test } from '@playwright/test';
import { doublon, numeroter } from '../../apps/rh/src/components/paiement/numeros';
import type { Rang } from '../../apps/rh/src/components/paiement/numeros';

const DEPART = '0045082';
const n = (k: number) => String(k).padStart(7, '0');
const rangs = (combien: number): Rang[] => Array.from({ length: combien }, () => ({ coche: true }));

test('[P13] « Ôter » un gâché n’intervertit rien : gâché en 5, puis en 3, puis celui de 5 rendu', () => {
  const dix = rangs(10);
  const suite = numeroter(DEPART, dix, []);
  expect(suite[4]).toBe('0045086');
  const gaches = [suite[4]];
  gaches.push(numeroter(DEPART, dix, gaches)[2]);
  gaches.shift();
  expect(numeroter(DEPART, dix, gaches)).toEqual([82, 83, 85, 86, 87, 88, 89, 90, 91, 92].map((k) => n(45000 + k)));
  expect(numeroter(DEPART, dix, [])).toEqual(suite);
});

test('[P13] un numéro corrigé décale les suivants, et un numéro déjà au carnet se saute', () => {
  const cinq = rangs(5);
  cinq[2].ecrit = '0061001';
  expect(numeroter(DEPART, cinq, [])).toEqual(['0045082', '0045083', '0061001', '0061002', '0061003']);
  cinq[2].coche = false; // décochée, la ligne laisse son numéro à la suivante
  expect(numeroter(DEPART, cinq, [])).toEqual(['0045082', '0045083', '', '0061001', '0061002']);
  expect(numeroter(DEPART, rangs(3), [], ['0045083'])).toEqual(['0045082', '0045084', '0045085']);
  expect(doublon(['0045082', '45082'])).toBe('45082');
});

test('[P13] quatre cents suites de gestes au hasard : toujours la suite croissante des numéros libres', () => {
  let graine = 20261230;
  const hasard = (max: number) => {
    graine = (graine * 1103515245 + 12345) % 2147483648;
    return Math.floor((graine / 2147483648) * max);
  };
  for (let suite = 0; suite < 400; suite++) {
    const lignes = rangs(2 + hasard(12));
    const gaches: string[] = [];
    for (let geste = 0; geste < 25; geste++) {
      const vus = numeroter(DEPART, lignes, gaches);
      const i = hasard(lignes.length);
      const quoi = hasard(5);
      if (quoi === 0) lignes[i].coche = !lignes[i].coche;
      else if (quoi === 1 && vus[i]) gaches.push(vus[i]);
      else if (quoi === 2 && gaches.length) gaches.splice(hasard(gaches.length), 1);
      // Un carnet neuf par ligne, toujours plus loin que ceux des lignes d'avant.
      else if (quoi === 3) lignes[i].ecrit = n(60000 + i * 1000);
      else if (quoi === 4) delete lignes[i].ecrit;

      const numeros = numeroter(DEPART, lignes, gaches);
      const perdus = new Set(gaches);
      let k = Number(DEPART);
      const attendus = lignes.map((l) => {
        if (l.ecrit) k = Number(l.ecrit);
        if (!l.coche) return '';
        while (perdus.has(n(k))) k++;
        return n(k++);
      });
      // Une seule comparaison par geste : `expect` coûte trop cher pour en faire cent mille.
      if (String(numeros) !== String(attendus) || doublon(numeros))
        expect(numeros, `suite ${suite}, geste ${geste}`).toEqual(attendus);
    }
    // Tout défait, dans n'importe quel ordre, rend la page du début.
    for (const l of lignes) Object.assign(l, { coche: true, ecrit: undefined });
    expect(numeroter(DEPART, lignes, [])).toEqual(lignes.map((_, i) => n(Number(DEPART) + i)));
  }
});
