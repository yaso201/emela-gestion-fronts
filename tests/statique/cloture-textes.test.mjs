/* Deux phrases que la relecture a trouvées fausses : le sens de l'impôt refait, et une régularisation validée puis périmée. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../../packages/shared/src/rh/cloture-textes.ts', import.meta.url), 'utf8').replace(
  "import { francs } from './paiement-textes';",
  'const francs = (n) => `${n} F`;',
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { direEcartImpot, direExercice } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

test('trop retenu se dit trop retenu', () => {
  assert.match(direEcartImpot(2880), /2880 F retenus en trop/);
  assert.match(direEcartImpot(-2880), /2880 F de moins retenus que dû/);
});

test('validée puis périmée, elle ne se dit plus juste', () => {
  const exercice = (changed) => ({
    opening_date: '2027-09-01',
    piece: { status: 'Validée', approved_by: 'B', changed },
  });
  assert.match(direExercice(exercice(false)), /tout est repris/);
  assert.match(direExercice(exercice(true)), /a changé depuis/);
});
