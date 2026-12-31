/**
 * Essais du contrôle « des écrans sincères » : il refuse les faux succès, écrits de
 * plusieurs façons, et laisse passer les succès honnêtes. Un contrôle qui refuserait
 * tout ne prouverait rien.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './connexion.test.mjs'; // joués par la même commande
import './dehors.test.mjs'; // joué par la même commande
import { analyser, inventorier } from './succes-sinceres.mjs';

/** Règles relevées sur une page (`gabarit` + `<script>`). */
function regles(texte, nom = 'page.astro') {
  const fichiers = [{ nom, texte }];
  return analyser(nom, texte, inventorier(fichiers)).map((e) => e.regle);
}
const script = (code) => `<main></main>\n<script is:inline>\n${code}\n</script>`;
const auClic = (corps) => script(`b.addEventListener('click', async function () { ${corps} });`);

const FAUX = {
  'onclick entre guillemets': [`<button onclick="rhToast('Fait', true)">x</button>`, 'R1'],
  'onclick entre apostrophes': [`<button onclick='rhToast("Fait", true)'>x</button>`, 'R1'],
  'onclick en gabarit': ['<button onclick={`hrToast("Fait ${n}", true)`}>x</button>', 'R1'],
  'onclick conditionnel': [`<button onclick={i === 0 ? undefined : "rhToast('Fait')"}>x</button>`, 'R1'],
  'onclick sur plusieurs lignes': [
    `<button\n  onclick="\n    RhDrawer.close();\n    rhToast('Fait', true);\n  ">x</button>`,
    'R1',
  ],
  'onchange sans coche': [`<input onchange="hrToast(this.checked ? 'Activée' : 'Désactivée')" />`, 'R1'],
  'onclick fabriqué par un script': [script(`el.innerHTML = '<button onclick="rhToast(1)">x</button>';`), 'R1'],
  'aucun appel': [auClic(`rhToast('Fait', true);`), 'R2'],
  'aucun appel, sans coche': [auClic(`rhToast('Demande refusée');`), 'R2'],
  'par window': [auClic(`window.rhToast('Fait', true);`), 'R2'],
  'succès avant l’appel': [auClic(`rhToast('Fait', true); var r = await fetch('/api/x');`), 'R2'],
  'réponse jamais vérifiée': [auClic(`var r = await fetch('/api/x'); rhToast('Fait', true);`), 'R2'],
  'succès dans la branche du refus': [
    auClic(`var r = await fetch('/api/x'); if (!r.ok) { rhToast('Fait', true); }`),
    'R2',
  ],
  'refus vu mais non suivi d’un retour': [
    auClic(`var r = await fetch('/api/x'); if (!r.ok) { rhToast('Non', false); } rhToast('Fait', true);`),
    'R2',
  ],
  'vérification ou autre chose': [
    auClic(`var r = await fetch('/api/x'); if (r.ok || true) { rhToast('Fait', true); }`),
    'R2',
  ],
  'refus et autre chose': [
    auClic(`var r = await fetch('/api/x'); if (!r.ok && force) return; rhToast('Fait', true);`),
    'R2',
  ],
  'un .ok qui ne vient pas du serveur': [auClic(`var r = { ok: true }; if (r.ok) { rhToast('Fait', true); }`), 'R2'],
  'succès dans le catch': [
    auClic(`try { var r = await fetch('/api/x'); if (!r.ok) return; } catch (e) { rhToast('Fait', true); }`),
    'R2',
  ],
  'succès après une promesse non vérifiée': [
    auClic(`fetch('/api/x').then(function (r) { return r.json(); }).then(function (d) { rhToast('Fait', true); });`),
    'R2',
  ],
  minuterie: [auClic(`setTimeout(function () { rhToast('Fait', true); }, 500);`), 'R2'],
  'progression sans envoi': [auClic(`rhToast('Export…');`), 'R2'],
  'succès différé sans preuve': [auClic(`EmelaEnvoi.annoncerEtRecharger('Fait');`), 'R2'],
  'succès différé, réponse non vérifiée': [
    auClic(`var r = await fetch('/api/x'); EmelaEnvoi.annoncerEtRecharger('Fait');`),
    'R2',
  ],
  'succès différé passé en argument': [script(`setTimeout(EmelaEnvoi.annoncerEtRecharger, 10, 'Fait');`), 'R3'],
  'relais recopié dans une page': [
    script(`function relireAnnonce() { var t = sessionStorage.getItem('x'); if (t) rhToast(t, true); }`),
    'R2',
  ],
  'autre nom': [script(`var dire = rhToast; dire('Fait', true);`), 'R3'],
  'fonction passée en argument': [script(`setTimeout(window.hrToast, 10, 'Fait', true);`), 'R3'],
};

const HONNETES = {
  'if (ok) succès sinon refus': auClic(
    `var r = await fetch('/api/x'); if (r.ok) { rhToast('Fait', true); } else { rhToast('Non', false); }`,
  ),
  'refus, retour, puis succès': auClic(
    `var r = await fetch('/api/x'); if (!r.ok) { rhToast('Non', false); return; } rhToast('Fait', true);`,
  ),
  'variable déclarée avant': auClic(`var r; r = await fetch('/api/x'); if (!r.ok) return; rhToast('Fait', true);`),
  'fonction d’envoi du dépôt': script(
    `async function envoyer(u) { var r = await fetch(u); return { ok: r.ok }; }
     b.onclick = async function () { var r = await envoyer('/api/x'); if (!r.ok) return; rhToast('Fait', true); };`,
  ),
  'fonction d’envoi qui lève': script(
    `async function generer() { var r = await fetch('/api/x'); if (!r.ok) throw new Error('non'); return r.json(); }
     b.onclick = async function () { try { var d = await generer(); rhToast('Fait', true); } catch (e) { rhToast('Non', false); } };`,
  ),
  'promesse vérifiée': auClic(`fetch('/api/x').then(function (r) { if (r.ok) { rhToast('Fait', true); } });`),
  'succès différé après preuve': auClic(
    `var r = await fetch('/api/x'); if (!r.ok) return; EmelaEnvoi.annoncerEtRecharger('Fait');`,
  ),
  'refus de saisie': auClic(`if (!v) { rhToast('Dates requises.', false); return; }`),
  'progression suivie de l’envoi': auClic(`rhToast('Déconnexion…'); fetch('/api/logout', { method: 'POST' });`),
  'définition du message': script(`window.rhToast = function (m, ok) { return m; };`),
  'appel à une fonction nommée': `<button onclick="telecharger('A')">x</button>`,
  'mention dans un commentaire': `<!-- onclick="rhToast('Fait', true)" --><main></main>`,
};

for (const [cas, [texte, regle]] of Object.entries(FAUX))
  test(`refusé : ${cas}`, () => assert.deepEqual([...new Set(regles(texte))], [regle]));

for (const [cas, texte] of Object.entries(HONNETES)) test(`admis : ${cas}`, () => assert.deepEqual(regles(texte), []));

test('la ligne rendue est celle du bouton', () => {
  const texte = `<main>\n\n<button onclick="rhToast('Fait', true)">x</button>\n</main>`;
  assert.equal(analyser('p.astro', texte, inventorier([]))[0].ligne, 3);
});

test('un nom partagé avec une fonction sans envoi ne prouve rien', () => {
  const a = { nom: 'a.astro', texte: script(`async function envoyer() { return fetch('/api/x'); }`) };
  const b = {
    nom: 'b.astro',
    texte: script(
      `function envoyer() { return { ok: true }; }\nb.onclick = function () { var r = envoyer(); if (r.ok) rhToast('Fait', true); };`,
    ),
  };
  assert.deepEqual(
    analyser(b.nom, b.texte, inventorier([a, b])).map((e) => e.regle),
    ['R2'],
  );
});
