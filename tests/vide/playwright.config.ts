import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Le premier jour : un site vide, et personne que l'administrateur. Tout le reste se fait à l'écran, sans le bureau.
 *
 * Il ne tourne pas avec les autres parcours : il lui faut un site qui vient de naître, et il ne se joue qu'une fois par naissance.
 *   1. `bash tests/vide/banc/naitre.sh <bench> vide-premier <dossier hors dépôt>` (deux minutes) ;
 *   2. les deux applications, construites puis servies devant ce site, chacune avec son `EMELA_ADRESSE` : ports 4331 (salarié) et 4332 (RH) ;
 *   3. `EMELA_COMPTES=<dossier>/comptes.json pnpm exec playwright test -c tests/vide`.
 * EMELA_ESS_URL, EMELA_RH_URL, EMELA_FRAPPE_URL et EMELA_FRAPPE_SITE : voir `playwright.config.ts`, à la racine.
 */
process.env.EMELA_ESS_URL ??= 'http://127.0.0.1:4331';
process.env.EMELA_RH_URL ??= 'http://127.0.0.1:4332';
process.env.EMELA_FRAPPE_URL ??= 'http://127.0.0.1:8004';
process.env.EMELA_FRAPPE_SITE ??= 'vide-premier';
process.env.EMELA_BOITE ??= '8026'; // à lui : les autres parcours ont la leur

export default defineConfig({
  testDir: '.',
  outputDir: join(tmpdir(), 'emela-vide'),
  workers: 1,
  fullyParallel: false,
  // Une étape s'appuie sur celle d'avant : la première qui manque arrête tout.
  maxFailures: 1,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  // Une trace garde les saisies, mots de passe compris : jamais.
  use: { locale: 'fr-FR', timezoneId: 'Africa/Porto-Novo', trace: 'off', video: 'off', screenshot: 'off' },
});
