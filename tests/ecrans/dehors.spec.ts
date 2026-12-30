/* Aucune page n'attend un serveur du dehors : ici, le dehors ne répond jamais. */
import { expect, test } from '@playwright/test';
import { ESS, ouvrir, RH } from './outils';
import type { Compte } from './outils';

for (const [application, compte, chemins] of [
  [RH, 'paie', ['/paie', '/paiement', '/paie/rappels', '/contrats']],
  [ESS, 'paye', ['/', '/bulletins', '/demandes']],
] as [string, Compte, string[]][])
  test(`[P23] sans le dehors, tout s’affiche : ${compte}`, async ({ browser }) => {
    const dehors: string[] = [];
    const ecran = await ouvrir(browser, application, compte);
    await ecran.context().route(
      (u) => /^https?:$/.test(u.protocol) && !['127.0.0.1', 'localhost'].includes(u.hostname),
      (route) => {
        dehors.push(new URL(route.request().url()).hostname); // sans réponse : une page qui l'attend ne se charge pas
      },
    );
    for (const chemin of chemins) {
      await ecran.goto(application + chemin, { waitUntil: 'load', timeout: 15_000 });
      await expect(ecran.locator('main')).toBeVisible();
      const polices = await ecran.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, ''));
      });
      expect(polices, chemin).toContain('Plus Jakarta Sans');
    }
    expect(dehors).toEqual([]);
  });
