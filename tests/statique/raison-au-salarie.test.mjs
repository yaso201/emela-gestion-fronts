/** Une demande refusée dit au salarié la raison du serveur : chaque route de dépôt passe par `repondreRefus`. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const dossier = new URL('../../apps/self-service/src/pages/api/requests/', import.meta.url);

test('aucune route de demande ne garde la raison du serveur pour elle', () => {
  const routes = readdirSync(dossier).filter((nom) => nom.endsWith('.ts'));
  assert.ok(routes.length >= 5, 'les routes ne se trouvent plus : cet essai ne lirait rien');
  for (const nom of routes) {
    const texte = readFileSync(new URL(nom, dossier), 'utf8');
    // Le refus du serveur arrive dans le `catch` qui nomme son erreur ; celui qui ne la nomme pas lit un corps illisible.
    const attrapes = texte.split(/catch \(\w+\) \{/).slice(1);
    assert.ok(attrapes.length > 0, `${nom} n'attrape pas le refus du serveur`);
    for (const suite of attrapes) assert.match(suite, /^\s*return repondreRefus\(/, `${nom} tait la raison du serveur`);
  }
});
