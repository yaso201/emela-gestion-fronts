/* L'argent des tiroirs, hors guichet : un retrait de banque, puis la boîte des menues dépenses, de sa recharge à son compte clos.
   Deux personnes pour chaque geste ; chaque somme se relit au serveur. Données : banc/donnees.py. Les parcours se suivent. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, CAISSE, choisirCaisse, ouvrir, PDF, RH } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const API = 'university_finance.api.cash_moves';
const PAGE = '/scolarite/caisse';

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

const contenu = async (): Promise<number> =>
  (await base.lire(`${API}.list_drawers`)).find((t: any) => t.cashier === CAISSE).content;
const boite = () => base.lire(`${API}.read_petty_cash`);
const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const valider = async (page: Page, quoi: RegExp): Promise<void> => {
  await page.goto(RH + PAGE);
  await page.getByRole('button', { name: quoi }).click();
  await envoyer(page, 'valider_mouvement');
};

test('[L5b] un retrait de banque : l’un prépare, l’autre valide, et l’argent entre dans une caisse nommée', async ({
  browser,
}) => {
  const avant = await contenu();
  const un = await ouvrir(browser, RH, 'ajuste', PAGE);
  await un.getByRole('button', { name: 'Préparer un retrait' }).click();
  const banque = tiroir(un).locator('[name="banque"]');
  await banque.selectOption({ index: (await banque.locator('option[value=""]').count()) ? 1 : 0 });
  await tiroir(un).locator('[name="montant"]').fill('120 000');
  await tiroir(un).locator('[name="reference"]').fill('CHQ-FICTIF-77');
  await un.locator('[data-envoyer="retirer_banque"]').click();
  await attendreRefus(un, /la caisse/); // sans caisse nommée, rien ne part
  await choisirCaisse(tiroir(un));
  await envoyer(un, 'retirer_banque');
  await expect(un.locator('[data-mouvement]').filter({ hasText: 'CHQ-FICTIF-77' })).toContainText('Préparé par vous');
  await expect(un.getByRole('button', { name: /^Valider : Retrait de banque/ })).toHaveCount(0);
  expect(await contenu()).toBe(avant); // rien ne bouge avant la seconde personne

  const autre = await ouvrir(browser, RH, 'ajuste2');
  await valider(autre, /^Valider : Retrait de banque/);
  expect(await contenu()).toBe(avant + 120_000);
  await expect(autre.locator('[data-mouvement]').filter({ hasText: 'CHQ-FICTIF-77' })).toHaveCount(0);
});

test('[L5b] la boîte : rechargée d’une caisse, une dépense et son reçu, comptée, close, rechargée du juste montant', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const avant = await contenu();
  const un = await ouvrir(browser, RH, 'ajuste', PAGE);
  const autre = await ouvrir(browser, RH, 'ajuste2', PAGE);
  await un.getByRole('button', { name: /^Recharger de/ }).click();
  await choisirCaisse(tiroir(un));
  await envoyer(un, 'recharger_boite');
  await valider(autre, /^Valider : Recharge/);
  expect((await boite()).balance).toBe(50_000);
  expect(await contenu()).toBe(avant - 50_000);

  await un.goto(RH + PAGE);
  await un.getByRole('button', { name: 'Noter une dépense' }).click();
  await tiroir(un).locator('[name="objet"]').fill('Ampoules fictives');
  await tiroir(un).locator('[name="montant"]').fill('7 500');
  await tiroir(un).locator('[name="nature"]').selectOption({ index: 1 });
  await un.locator('[data-envoyer="depenser_boite"]').click();
  await attendreRefus(un, /reçu/); // pas de reçu, pas de dépense
  await tiroir(un)
    .locator('input[type="file"]')
    .setInputFiles({ name: 'recu-fictif.pdf', mimeType: 'application/pdf', buffer: PDF });
  await envoyer(un, 'depenser_boite');
  expect((await boite()).balance).toBe(50_000);
  await autre.goto(RH + PAGE);
  const lien = await autre.getByRole('link', { name: /^Lire le reçu : .*Ampoules/ }).getAttribute('href');
  expect((await (await autre.request.get(RH + lien)).body()).subarray(0, 5).toString()).toBe('%PDF-');
  await valider(autre, /^Valider : .*Ampoules/);
  expect((await boite()).balance).toBe(42_500);

  // Elle ne se recharge qu'une fois comptée, et ce compte clos par un autre.
  await un.goto(RH + PAGE);
  await expect(un.getByRole('button', { name: /^Recharger de/ })).toHaveCount(0);
  await un.getByRole('button', { name: 'Compter la boîte' }).click();
  await tiroir(un).locator('[name="montant"]').fill('42 500');
  await envoyer(un, 'compter_boite');
  await expect(un.locator('[data-compte-boite]')).toContainText('Une autre personne clôt ce compte');
  await expect(un.getByRole('button', { name: 'Clore ce compte' })).toHaveCount(0);
  await autre.goto(RH + PAGE);
  await autre.getByRole('button', { name: 'Clore ce compte' }).click();
  await expect(tiroir(autre).locator('[data-dit="ecart"]')).toHaveText(/^0/);
  await envoyer(autre, 'clore_boite');
  await un.goto(RH + PAGE);
  await expect(un.getByRole('button', { name: /^Recharger de 7\s500/ })).toBeVisible();
});
