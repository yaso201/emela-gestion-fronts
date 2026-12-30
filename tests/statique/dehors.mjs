/**
 * Contrôle statique « rien du dehors » (L14).
 *
 * Une police, un style ou un script pris chez un tiers retient la page tant que ce tiers ne répond pas,
 * et lui dit qui ouvre un écran de paie. Aucune adresse du dehors n'est donc admise dans ce que l'application
 * livre : pages, styles, scripts, fichiers publics.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const LUS = /\.(astro|css|js|mjs|ts|html|svg|json|webmanifest)$/;
/** `//hote` compte aussi : le navigateur le complète. Un commentaire `// texte` n'est jamais collé à un hôte. */
const ADRESSE = /(?:https?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
/** Des noms, pas des adresses : rien ne s'y charge. */
const NOMS = new Set(['www.w3.org']);
const LOCALE = /^(127\.0\.0\.1|localhost)$/;

export function adressesDuDehors(texte) {
  return [...texte.matchAll(ADRESSE)]
    .filter(([, hote]) => !NOMS.has(hote.toLowerCase()) && !LOCALE.test(hote))
    .map((m) => ({ ligne: texte.slice(0, m.index).split('\n').length, adresse: m[0] }));
}

function* fichiers(dossier) {
  for (const e of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', 'dist', '.astro', '.wrangler'].includes(e.name)) yield* fichiers(chemin);
    } else if (LUS.test(e.name)) yield chemin;
  }
}

export const controler = (racine) =>
  ['apps', 'packages'].flatMap((d) =>
    [...fichiers(join(racine, d))].flatMap((f) =>
      adressesDuDehors(readFileSync(f, 'utf8')).map((a) => ({ fichier: relative(racine, f), ...a })),
    ),
  );
