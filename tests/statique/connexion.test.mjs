/* Se connecter : ce que le serveur rend comme une panne, et qui n'en est pas une. Un serveur d'essai répond à sa place :
   bloquer un vrai compte, ou couper le courriel du bench, gênerait les autres parcours. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// Node 20, celui des contrôles, ne lit pas le TypeScript : on le traduit ici.
const source = readFileSync(new URL('../../packages/shared/src/session.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { authHeaders, avecAdresse, avecSession, lireConnexion, seConnecter } = await import(
  `data:text/javascript,${encodeURIComponent(outputText)}`
);

const reponse = (status, corps) => () => Promise.resolve(new Response(JSON.stringify(corps), { status }));
/** Où le formulaire conduit, quand le serveur répond ainsi ; puis la phrase que la page montre. */
async function dit(repondre, champs = { usr: 'rf-g-essai@exemple.test', pwd: 'x' }, attente) {
  const vrai = globalThis.fetch;
  globalThis.fetch = repondre;
  try {
    const form = new FormData();
    for (const [cle, valeur] of Object.entries(champs)) form.set(cle, valeur);
    const { vers, sid } = await seConnecter(form, attente);
    assert.equal(sid, undefined);
    return lireConnexion(new URL(vers, 'http://essai'), false).refus;
  } finally {
    globalThis.fetch = vrai;
  }
}

test('connexion : trop d’essais se dit, au mot de passe comme au code', async () => {
  const bloque = reponse(500, { exc_type: 'SecurityException' });
  assert.match(await dit(bloque), /sur ce compte ou un autre/);
  assert.match(await dit(bloque, { code: '123456' }, 'clef'), /sur ce compte ou un autre/);
});

test('connexion : un courriel qui ne part pas n’invite pas à réessayer', async () => {
  for (const [status, exc_type] of [
    [501, 'OutgoingEmailError'],
    [500, 'InvalidEmailCredentials'],
    [417, 'ValidationError'],
  ])
    assert.match(await dit(reponse(status, { exc_type })), /prévenez l’administrateur/);
});

test('connexion : une vraie panne reste une panne', async () => {
  const panne = /réessayez dans un instant/;
  assert.match(await dit(reponse(500, { exc_type: 'OperationalError' })), panne);
  assert.match(await dit(() => Promise.resolve(new Response('<html>', { status: 502 }))), panne);
  assert.match(await dit(() => Promise.reject(new Error('coupé'))), panne);
});

test('connexion : la clé d’attente passe avant le témoin que le serveur pose après un code faux', async () => {
  const vrai = globalThis.fetch;
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(JSON.stringify({ tmp_id: 'clef', verification: { method: 'OTP App' } }), {
        headers: { 'set-cookie': 'sid=Administrator; Max-Age=612' },
      }),
    );
  try {
    const form = new FormData();
    form.set('usr', 'rf-g-essai@exemple.test');
    form.set('pwd', 'x');
    assert.deepEqual(await seConnecter(form, undefined), { vers: '/connexion?par=appli', attente: 'clef' });
  } finally {
    globalThis.fetch = vrai;
  }
});

test('connexion : l’adresse du navigateur suit chaque appel, avec ou sans session', () => {
  avecAdresse({ clientAddress: '192.0.2.7' }, () => {
    assert.deepEqual(authHeaders(), { 'X-Forwarded-For': '192.0.2.7' });
    avecSession({ sid: 'essai' }, () =>
      assert.deepEqual(authHeaders(), { 'X-Forwarded-For': '192.0.2.7', Cookie: 'sid=essai' }),
    );
  });
  const sans = {
    get clientAddress() {
      throw new Error('page construite d’avance');
    },
  };
  avecAdresse(sans, () => assert.deepEqual(authHeaders(), {}));
  avecAdresse({ clientAddress: '2001:db8::7' }, () =>
    assert.deepEqual(authHeaders(), { 'X-Forwarded-For': '2001:db8::7' }),
  );
  for (const clientAddress of ['', 'inconnue', '192.0.2.7, 198.51.100.1', '192.0.2.999', 'a:b', '192.0.2.7\r\nX: 1'])
    avecAdresse({ clientAddress }, () => assert.deepEqual(authHeaders(), {}, clientAddress));
});
