/* Chaque point que la finance du serveur peut mettre à la fermeture du mois mène-t-il quelque part à l'écran ? Un point
   inconnu serait pris pour un point de la paie, et mènerait à une page qui n'en dit rien.
   Se joue à la main, avec un dépôt du serveur à côté, à chaque lot qui ajoute un `month_lines` :
       node tests/statique/codes-du-mois.mjs ../emela-gestion-back */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const back = process.argv[2];
if (!back) {
  console.error('Usage : node tests/statique/codes-du-mois.mjs <chemin du dépôt emela-gestion-back>');
  process.exit(2);
}
const api = join(back, 'apps/university_finance/university_finance/api');
const textes = readFileSync(new URL('../../packages/shared/src/comptabilite/textes.ts', import.meta.url), 'utf8');
const table = textes.slice(textes.indexOf('const REGLAGES'), textes.indexOf('\n};', textes.indexOf('const REGLAGES')));
const connus = new Set([...table.matchAll(/^ {2}([A-Z_]+):/gm)].map((m) => m[1]).concat('PREVIOUS_MONTH_OPEN'));

let lus = 0;
const perdus = [];
for (const fichier of readdirSync(api).filter((f) => f.endsWith('.py'))) {
  const source = readFileSync(join(api, fichier), 'utf8');
  // Le contrôle du mois tient ses points dans `LINES` ; les autres lots les écrivent dans leur `month_lines`.
  for (const debut of fichier === 'period_closing.py' ? ['\nLINES = {'] : ['\ndef month_lines(']) {
    const depart = source.indexOf(debut);
    if (depart < 0) continue;
    const suite = source.slice(depart + 1);
    const corps = suite.slice(0, suite.search(/\n(?=[^\s#)}\]])|\n}/) >>> 0);
    for (const [, code] of corps.matchAll(/"([A-Z][A-Z]+_[A-Z_]+|DRAFT)"/g)) {
      lus++;
      if (!connus.has(code)) perdus.push(`${fichier} : ${code}`);
    }
  }
}
if (lus < 15) throw new Error(`${lus} points lus : la source a changé de forme.`);
console.log(
  perdus.length
    ? `Sans page où se régler :\n  ${perdus.join('\n  ')}`
    : `${lus} points du mois, chacun mène quelque part.`,
);
process.exit(perdus.length ? 1 : 0);
