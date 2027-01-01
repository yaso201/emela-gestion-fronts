// MANDAT-G19 : `define:vars` recopie une valeur du serveur dans un script de la page. Une valeur venue de l'adresse, ou écrite par
// une personne, n'y a pas sa place : le navigateur la lit lui-même, ou elle passe par un attribut `data-`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const RACINE = new URL('../../', import.meta.url).pathname;
/** Les pages relues et admises. Aucune, depuis MANDAT-G20 : « Déclarations » passe aussi par des attributs. */
const RELUS = [];

const pages = ['apps/rh/src', 'apps/self-service/src'].flatMap((d) =>
  readdirSync(join(RACINE, d), { recursive: true })
    .filter((f) => f.endsWith('.astro'))
    .map((f) => join(d, f)),
);

test('aucune page neuve ne recopie une valeur du serveur dans un script', () => {
  assert.ok(pages.length > 60, 'les pages ne se lisent plus');
  const trouvees = pages.filter((f) => readFileSync(join(RACINE, f), 'utf8').includes('define:vars'));
  assert.deepEqual(trouvees, RELUS);
});
