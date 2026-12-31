/* Une route d'un domaine fermé, oubliée dans la table du middleware, répond « Non autorisé » à tout le monde. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const RH = new URL('../../apps/rh/src/', import.meta.url);
const garde = readFileSync(new URL('middleware.ts', RH), 'utf8');
/** Les portes ouvertes à qui n'a pas de compte : nommées une par une, elles aussi. */
const publiques = garde.split('const PUBLIC')[1].split('];')[0];
const [, table] = garde.split('const API_PROFILES');
const [declarees, reste] = table.split('const API_FERMEES');
const fermees = [...reste.split('];')[0].matchAll(/'(\/api\/[^']+\/)'/g)].map(([, p]) => p);

test('chaque route d’un domaine fermé est déclarée', () => {
  assert.ok(fermees.length > 5);
  const oubliees = readdirSync(new URL('pages/api/', RH), { recursive: true })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `/api/${f.replaceAll('\\', '/').slice(0, -3)}`)
    .filter((route) => fermees.some((p) => route.startsWith(p)))
    .filter((route) => ![declarees, publiques].some((liste) => liste.includes(`'${route}'`)));
  assert.deepEqual(oubliees, []);
});
