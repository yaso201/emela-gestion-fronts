/* Trouvé en jouant l'année : à chaque dépôt lu juste, la page disait « Vous aviez d'abord lu 0 F ». Le serveur rend 0
 * quand personne n'a lu autre chose : seul le nom du premier lecteur dit qu'il y a eu une première lecture. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../packages/shared/src/scolarite/textes.ts', import.meta.url), 'utf8').replace(
  /^import [^;]*;$/gm,
  '',
);
const AILLEURS = 'const francs = (n) => n + " F"; const FAIT_ANNEE = {}; const FICHE_CHANGEE = "";\n';
const { outputText } = ts.transpileModule(AILLEURS + source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { direFaitScolarite } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);
const lu = (r) => direFaitScolarite('voir_remise', { credited_amount: 47394, gap: 0, ...r }, {});

test('un dépôt lu juste du premier coup ne parle d’aucune autre lecture', () => {
  assert.deepEqual(lu({ first_reading: 0, first_read_by: null }), { dit: '47394 F vus à la banque', suite: undefined });
});

test('une première lecture différente se dit, même si elle valait zéro', () => {
  assert.match(lu({ first_reading: 4000, first_read_by: 'a' }).suite, /d’abord lu 4000 F/);
  assert.match(lu({ first_reading: 0, first_read_by: 'a' }).suite, /d’abord lu 0 F/);
});
