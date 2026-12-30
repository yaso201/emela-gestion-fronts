/**
 * Contrôle statique « des écrans sincères ».
 *
 * Un message de succès ne s'affiche qu'APRÈS une réponse positive du serveur.
 * Le contrôle lit l'arbre du code (et non des lignes). Il refuse :
 *
 *   R1  un message affiché depuis un attribut (`onclick`, `onchange`…) ;
 *   R2  un message autre qu'un refus (`…, false`) sans, AVANT lui et dans la même
 *       fonction, un appel au serveur dont la réponse a été vérifiée ;
 *   R3  une fonction d'affichage passée sous un autre nom, qui échapperait à R1 et R2.
 *
 * `annoncerEtRecharger` (le succès dit après rechargement) est un message comme un autre.
 * Un message de progression (« Envoi… », sans coche) est admis si la même fonction envoie.
 * « Appel au serveur » : `fetch`, ou une fonction du dépôt qui appelle `fetch`.
 * « Réponse vérifiée » : `if (rep.ok) { succès }`, ou `if (!rep.ok) { …; return; }` avant le
 * succès, ou une fonction qui lève une erreur quand la réponse n'est pas bonne.
 *
 * Usage : node tests/statique/succes-sinceres.mjs [racine]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const EST_MESSAGE = /^((hr|rh)Toast|annoncerEtRecharger)$/;
/** Le seul endroit qui dit un succès sans l'avoir prouvé : il relit celui que `annoncerEtRecharger` a laissé,
 *  et tout appel à `annoncerEtRecharger` est contrôlé comme un message. */
const RELAIS = { fichier: 'packages/shared/src/navigateur/envoi.ts', fonction: 'relireAnnonce' };
const CITE_MESSAGE = /\b(hr|rh)Toast\b/;

// ---------------------------------------------------------------- extraction

/** Ligne (à partir de 1) d'une position dans un texte. */
const ligneDe = (texte, position) => texte.slice(0, position).split('\n').length;

/** Fin d'un bloc `{…}` ouvert en `debut`, en sautant les chaînes et les gabarits. */
function finAccolade(texte, debut) {
  let profondeur = 0;
  for (let i = debut; i < texte.length; i++) {
    const c = texte[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < texte.length && texte[i] !== c; i++) if (texte[i] === '\\') i++;
    } else if (c === '{') profondeur++;
    else if (c === '}' && --profondeur === 0) return i + 1;
  }
  return texte.length;
}

/** Attributs d'événement (`onclick="…"`, `onclick={…}`) d'un gabarit. */
function attributsEvenement(texte) {
  const trouves = [];
  for (const m of texte.matchAll(/[\s"'](on[a-z]+)\s*=\s*(["'{])/gi)) {
    const debut = m.index + m[0].length - 1;
    const fin = m[2] === '{' ? finAccolade(texte, debut) : texte.indexOf(m[2], debut + 1) + 1;
    trouves.push({ nom: m[1], position: debut, code: texte.slice(debut, fin || texte.length) });
  }
  return trouves;
}

/** Sépare une page Astro : le gabarit (scripts blanchis) et ses scripts, positions gardées. */
function decouperPage(texte) {
  const blanchir = (s) => s.replace(/[^\n]/g, ' ');
  const scripts = [];
  let gabarit = texte.replace(/<!--[\s\S]*?-->/g, blanchir);
  gabarit = gabarit.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (tout, ouverture, corps, fermeture, position) => {
      scripts.push({ code: corps, position: position + ouverture.length });
      return ouverture + blanchir(corps) + fermeture;
    },
  );
  return { gabarit, scripts };
}

/** Morceaux de code d'un fichier : `{ code, decalage }`. */
function morceaux(fichier, texte) {
  if (!fichier.endsWith('.astro')) return { gabarit: '', scripts: [{ code: texte, position: 0 }] };
  return decouperPage(texte);
}

// ------------------------------------------------------------------- analyse

const lire = (code) => ts.createSourceFile('x.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const estFonction = (n) =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

/** `fetch`, `window.fetch`, `EmelaEnvoi.envoyer` → dernier nom. */
function nomAppele(appel) {
  const e = appel.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return '';
}

/** Parcourt un nœud ; `dedans` dit si l'on entre dans les fonctions imbriquées. */
function parcourir(noeud, visite, dedans = true) {
  ts.forEachChild(noeud, (n) => {
    if (visite(n) === 'stop') return;
    if (dedans || !estFonction(n)) parcourir(n, visite, dedans);
  });
}

function contient(noeud, critere, dedans = true) {
  let oui = critere(noeud);
  if (!oui) parcourir(noeud, (n) => (oui ||= critere(n)) && 'stop', dedans);
  return oui;
}

/** Nom d'une fonction : déclarée, affectée à une variable, ou posée sur `window`. */
function nomFonction(f) {
  if (f.name && ts.isIdentifier(f.name)) return f.name.text;
  const p = f.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isBinaryExpression(p) && ts.isPropertyAccessExpression(p.left)) return p.left.name.text;
  return '';
}

/** Nom de la fonction qui contient un nœud. */
function fonctionAutour(noeud) {
  let f = noeud.parent;
  while (f && !estFonction(f)) f = f.parent;
  return f ? nomFonction(f) : '';
}

const appelleServeur = (serveurs) => (n) =>
  ts.isCallExpression(n) && (nomAppele(n) === 'fetch' || serveurs.has(nomAppele(n)));

/** Une instruction qui quitte la fonction (ou en est la dernière sortie). */
function quitte(instruction) {
  if (!instruction) return false;
  if (ts.isReturnStatement(instruction) || ts.isThrowStatement(instruction)) return true;
  return ts.isBlock(instruction) && instruction.statements.some(quitte);
}

/** Noms dont `.ok` est vrai à coup sûr, sachant que `condition` vaut `valeur`. */
function okCertains(condition, valeur) {
  const racine = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? racine(e.expression) : '');
  if (ts.isParenthesizedExpression(condition)) return okCertains(condition.expression, valeur);
  if (ts.isPrefixUnaryExpression(condition) && condition.operator === ts.SyntaxKind.ExclamationToken)
    return okCertains(condition.operand, !valeur);
  if (ts.isBinaryExpression(condition)) {
    // `a && b` vrai prouve a et b ; `a || b` faux prouve non-a et non-b. Le reste ne prouve rien.
    const op = condition.operatorToken.kind;
    const prouve = valeur ? ts.SyntaxKind.AmpersandAmpersandToken : ts.SyntaxKind.BarBarToken;
    return op === prouve ? [...okCertains(condition.left, valeur), ...okCertains(condition.right, valeur)] : [];
  }
  return valeur && ts.isPropertyAccessExpression(condition) && condition.name.text === 'ok'
    ? [racine(condition.expression)]
    : [];
}

/** Noms des variables qui portent, avant `limite`, une réponse du serveur. */
function reponses(fonction, limite, serveurs) {
  const noms = new Set();
  const serveur = appelleServeur(serveurs);
  parcourir(fonction, (n) => {
    if (n.getStart() >= limite) return;
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      contient(n.initializer, serveur, false)
    )
      noms.add(n.name.text);
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(n.left) &&
      contient(n.right, serveur, false)
    )
      noms.add(n.left.text);
  });
  // `fetch(…).then(function (rep) { … })`
  const p = fonction.parent;
  if (p && ts.isCallExpression(p) && nomAppele(p) === 'then' && contient(p.expression, serveur, false)) {
    const premier = fonction.parameters[0];
    const direct = ts.isPropertyAccessExpression(p.expression) && appelleServeur(serveurs)(p.expression.expression);
    if (direct && premier && ts.isIdentifier(premier.name)) noms.add(premier.name.text);
  }
  return noms;
}

/** Une instruction qui attend une fonction qui lève quand le serveur refuse. */
const attendUneQuiLeve = (instruction, leveuses) =>
  contient(
    instruction,
    (n) => ts.isAwaitExpression(n) && ts.isCallExpression(n.expression) && leveuses.has(nomAppele(n.expression)),
    false,
  );

/** Le nœud est-il atteint seulement après une réponse positive du serveur ? */
function estProuve(noeud, { serveurs, leveuses }) {
  let fonction = noeud.parent;
  while (fonction && !estFonction(fonction)) fonction = fonction.parent;
  if (!fonction) return false;
  const connues = reponses(fonction, noeud.getStart(), serveurs);
  const connue = (noms) => noms.some((n) => connues.has(n));

  for (let enfant = noeud, parent = noeud.parent; enfant !== fonction; enfant = parent, parent = parent.parent) {
    if (ts.isCatchClause(parent)) return false;
    if (ts.isIfStatement(parent) && enfant !== parent.expression) {
      if (connue(okCertains(parent.expression, enfant === parent.thenStatement))) return true;
    }
    if (ts.isConditionalExpression(parent) && enfant === parent.whenTrue && connue(okCertains(parent.condition, true)))
      return true;
    const suite = ts.isBlock(parent) || ts.isSourceFile(parent) || ts.isCaseClause(parent) ? parent.statements : null;
    if (suite) {
      for (const avant of suite) {
        if (avant === enfant) break;
        if (ts.isIfStatement(avant) && quitte(avant.thenStatement) && connue(okCertains(avant.expression, false)))
          return true;
        if (!ts.isIfStatement(avant) && !ts.isTryStatement(avant) && attendUneQuiLeve(avant, leveuses)) return true;
      }
    }
  }
  return false;
}

/** « Déconnexion… » : sans coche, finit par des points de suspension, et la même fonction envoie. */
function estProgression(appel, { serveurs }) {
  const [message, second] = appel.arguments;
  if (second || !message || !ts.isStringLiteralLike(message) || !message.text.endsWith('…')) return false;
  let fonction = appel.parent;
  while (fonction && !estFonction(fonction)) fonction = fonction.parent;
  return Boolean(fonction) && contient(fonction, appelleServeur(serveurs), false);
}

/** Fonctions du dépôt qui parlent au serveur, et celles qui lèvent quand il refuse. */
export function inventorier(fichiers) {
  const fonctions = [];
  for (const { nom, texte } of fichiers)
    for (const { code } of morceaux(nom, texte).scripts)
      parcourir(lire(code), (n) => {
        if (estFonction(n) && nomFonction(n)) fonctions.push({ nom: nomFonction(n), noeud: n });
      });
  const serveurs = new Set();
  for (let avant = -1; avant !== serveurs.size; ) {
    avant = serveurs.size;
    for (const f of fonctions) if (contient(f.noeud, appelleServeur(serveurs), false)) serveurs.add(f.nom);
  }
  const leveuses = new Set();
  for (const f of fonctions) {
    const connues = reponses(f.noeud, Infinity, serveurs);
    const leve = (n) =>
      ts.isIfStatement(n) &&
      contient(n.thenStatement, ts.isThrowStatement, false) &&
      quitte(n.thenStatement) &&
      okCertains(n.expression, false).some((x) => connues.has(x));
    if (serveurs.has(f.nom) && contient(f.noeud, leve, false)) leveuses.add(f.nom);
  }
  // Un même nom peut désigner deux fonctions : il ne compte que si toutes tiennent la promesse.
  for (const ensemble of [serveurs, leveuses])
    for (const nom of [...ensemble]) {
      const homonymes = fonctions.filter((f) => f.nom === nom);
      const tient =
        ensemble === serveurs
          ? (f) => contient(f.noeud, appelleServeur(serveurs), false)
          : (f) => contient(f.noeud, (n) => ts.isThrowStatement(n), false);
      if (!homonymes.every(tient)) ensemble.delete(nom);
    }
  return { serveurs, leveuses };
}

/** Écarts d'un fichier : `[{ fichier, ligne, regle, extrait }]`. */
export function analyser(nom, texte, contexte) {
  const ecarts = [];
  const noter = (position, regle, extrait) =>
    ecarts.push({
      fichier: nom,
      ligne: ligneDe(texte, position),
      regle,
      extrait: extrait.replace(/\s+/g, ' ').slice(0, 110),
    });

  const { gabarit, scripts } = morceaux(nom, texte);
  for (const a of attributsEvenement(gabarit))
    if (CITE_MESSAGE.test(a.code)) noter(a.position, 'R1', `${a.nom}=${a.code}`);

  for (const { code, position } of scripts) {
    const arbre = lire(code);
    parcourir(arbre, (n) => {
      const ici = position + n.getStart(arbre);
      if ((ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) && /\b(hr|rh)Toast\s*\(/.test(n.getText(arbre)))
        noter(ici, 'R1', n.getText(arbre));
      if (!ts.isIdentifier(n) || !EST_MESSAGE.test(n.text)) return;

      if (nom === RELAIS.fichier && fonctionAutour(n) === RELAIS.fonction) return;

      // remonte `window.rhToast`
      const cible = ts.isPropertyAccessExpression(n.parent) && n.parent.name === n ? n.parent : n;
      const p = cible.parent;
      if (ts.isCallExpression(p) && p.expression === cible) {
        const second = p.arguments[1];
        if (second && second.kind === ts.SyntaxKind.FalseKeyword) return;
        if (!estProgression(p, contexte) && !estProuve(p, contexte)) noter(ici, 'R2', p.getText(arbre));
        return;
      }
      const definition = ts.isBinaryExpression(p) && p.left === cible && estFonction(p.right);
      const type = ts.isPropertySignature(p) || ts.isTypeQueryNode(p);
      const pose = nom === RELAIS.fichier && ts.isShorthandPropertyAssignment(p);
      if (!definition && !type && !pose && !ts.isFunctionDeclaration(p) && !ts.isTypeOfExpression(p))
        noter(ici, 'R3', p.getText(arbre));
    });
  }
  return ecarts;
}

// ------------------------------------------------------------------- dépôt

const IGNORES = new Set(['node_modules', 'dist', '.astro', '.wrangler']);

function lister(dossier) {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((e) => {
    if (IGNORES.has(e.name)) return [];
    const chemin = join(dossier, e.name);
    if (e.isDirectory()) return lister(chemin);
    return /\.(astro|ts|js|mjs)$/.test(e.name) ? [chemin] : [];
  });
}

export function controler(racine) {
  const chemins = ['apps', 'packages'].flatMap((d) => lister(join(racine, d)));
  const fichiers = chemins.map((c) => ({ nom: relative(racine, c), texte: readFileSync(c, 'utf8') }));
  const contexte = inventorier(fichiers);
  return { lus: fichiers.length, ecarts: fichiers.flatMap((f) => analyser(f.nom, f.texte, contexte)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const racine = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), '../../..'));
  const { lus, ecarts } = controler(racine);
  for (const e of ecarts) console.log(`${e.fichier}:${e.ligne}  ${e.regle}  ${e.extrait}`);
  const bilan = ['R1', 'R2', 'R3'].map((r) => `${r} ${ecarts.filter((e) => e.regle === r).length}`).join(' · ');
  console.log(`\nÉcrans sincères : ${ecarts.length} écart(s) sur ${lus} fichiers lus (${bilan})`);
  if (lus === 0 || ecarts.length > 0) process.exit(1);
}
