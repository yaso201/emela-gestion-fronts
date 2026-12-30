import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Parcours d'écran : un navigateur, les deux applications, un back Frappe de développement.
 *
 * Ils ne tournent pas en CI, qui n'a pas de back. Sur un bench de développement :
 *   1. le back, depuis le bench : `bench --site gestion-dev serve --port 8001 --noreload`
 *      (sans `--site`, un PDF demandé à 127.0.0.1 n'est pas servi) ;
 *   2. les comptes et les données fictives : `tests/ecrans/banc/donnees.py`, qui dit comment le lancer ;
 *   3. les deux applications, construites et servies : `bash tests/ecrans/banc/servir.sh` ;
 *   4. les parcours : `EMELA_COMPTES=/chemin/hors-depot/comptes.json pnpm test:ecrans`.
 * Au besoin : EMELA_ESS_URL, EMELA_RH_URL, EMELA_FRAPPE_URL et EMELA_FRAPPE_SITE.
 */
export default defineConfig({
  testDir: 'tests/ecrans',
  // Un échec laisse une copie de la page : elle reste hors du dépôt.
  outputDir: join(tmpdir(), 'emela-ecrans'),
  // Les parcours partagent les mêmes comptes et la même base : un à la fois.
  workers: 1,
  fullyParallel: false,
  timeout: 25_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  // Une trace garde les saisies, mots de passe compris : jamais.
  use: { locale: 'fr-FR', timezoneId: 'Africa/Porto-Novo', trace: 'off', video: 'off', screenshot: 'off' },
});
