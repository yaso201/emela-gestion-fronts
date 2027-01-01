/* Deux éléments d'une page ne portent jamais le même identifiant (MANDAT-G27, A-365). Un bouton ouvre « le » tiroir `t-direction` :
   si un titre porte ce nom avant lui, le bouton ne fait rien, et rien ne le dit. Lu dans le code, page par page, avec ses composants. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pages = (dossier) =>
  readdirSync(dossier, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && f.name.endsWith('.astro'))
    .map((f) => join(f.parentPath ?? f.path, f.name));

/** Le gabarit seul : ni l'en-tête, ni les scripts, ni les styles, ni les commentaires. */
const gabarit = (source) =>
  source
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}/g, '');

/** Les identifiants écrits en toutes lettres, et le tiroir que chaque geste fait naître. */
function identifiants(fichier, vus = new Set()) {
  if (vus.has(fichier) || !existsSync(fichier)) return [];
  vus.add(fichier);
  const source = readFileSync(fichier, 'utf8');
  const texte = gabarit(source);
  const trouves = [
    ...texte.matchAll(/<([A-Za-z][\w.]*)((?:"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\}|[^>"'{])*)>/g),
  ].flatMap(([, balise, traits]) => {
    const lu = (nom) => traits.match(new RegExp(`(?:^|\\s)${nom}="([^"]+)"`))?.[1];
    const id = lu('id');
    const geste = lu('geste');
    if (/^(Tiroir|Geste)$/.test(balise)) return geste || id ? [`t-${id ?? geste}`] : [];
    if (/^[A-Z]/.test(balise) && balise !== 'Drawer') return []; // l'identifiant y est un nom que le composant complète
    return id ? [id, ...(balise === 'Drawer' ? [`${id}-title`] : [])] : [];
  });
  for (const [, chemin] of source.matchAll(/^import [^'"]+ from ['"](\.{1,2}\/[^'"]+\.astro)['"]/gm))
    trouves.push(...identifiants(resolve(dirname(fichier), chemin), vus));
  return trouves.map((t) => (Array.isArray(t) ? t : [t, fichier.slice(RACINE.length + 1)]));
}
const doubles = (fichier) => {
  const ou = new Map();
  for (const [id, d] of identifiants(fichier)) ou.set(id, [...(ou.get(id) ?? []), d]);
  return [...ou].filter(([, l]) => l.length > 1).map(([id, l]) => `${id} : ${l.join(', ')}`);
};

for (const app of ['rh', 'self-service'])
  for (const page of pages(join(RACINE, 'apps', app, 'src/pages')))
    test(`${page.slice(RACINE.length + 1)} : aucun identifiant en double`, () => assert.deepEqual(doubles(page), []));
