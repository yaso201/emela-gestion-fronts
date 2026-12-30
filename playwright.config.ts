import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Parcours d'écran : un navigateur, les deux applications, un back Frappe de développement.
 *
 * Ils ne tournent pas en CI, qui n'a pas de back. Avant `pnpm test:ecrans` :
 *   1. les deux applications servies contre le back (4321 salarié, 4322 RH) ;
 *   2. EMELA_COMPTES = chemin d'un fichier JSON { "salarie": "…", "responsable": "…", … },
 *      hors dépôt : les mots de passe des comptes fictifs `rf-g-<clé>@exemple.test` ;
 *   3. au besoin EMELA_ESS_URL, EMELA_RH_URL, EMELA_FRAPPE_URL et EMELA_FRAPPE_SITE.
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
