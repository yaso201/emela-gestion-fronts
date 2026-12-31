import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { adressesDuDehors, controler } from './dehors.mjs';

test('rien de ce que l’application livre ne va chercher au dehors', () => {
  const trouvees = controler(fileURLToPath(new URL('../..', import.meta.url)));
  assert.deepEqual(trouvees, []);
});
test('une police, un script ou une image du dehors se voit, sans protocole aussi', () => {
  for (const code of [
    "@import url('https://fonts.googleapis.com/css2?family=X');",
    '<script src="//cdn.exemple.org/a.js"></script>',
    'background: url(http://images.exemple.org/a.png)',
  ])
    assert.equal(adressesDuDehors(code).length, 1, code);
});
test('un commentaire, un espace de noms et la machine elle-même passent', () => {
  for (const code of [
    '// voir package.json',
    'xmlns="http://www.w3.org/2000/svg"',
    'http://127.0.0.1:8001',
    './a.woff2',
  ])
    assert.deepEqual(adressesDuDehors(code), [], code);
});
