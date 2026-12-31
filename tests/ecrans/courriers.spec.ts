/* Courriers : le brouillon se crée pour de bon. Le tiroir était posé dans la page : ouvert, il se rendait lui-même inerte. */
import { expect, test } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';

test.use({ actionTimeout: 10_000 });

test('un courrier se crée depuis son modèle, et « Annuler » ferme le tiroir', async ({ browser }) => {
  const base = await Base.ouvrir('rh');
  const combien = async () => (await base.liste('HR Letter', {})).length;
  const avant = await combien();
  const page = await ouvrir(browser, RH, 'rh', '/courriers');
  await page.locator('[data-tab="lettres"]').click();
  const tiroir = page.locator('#drawer-lettre');
  await page.getByRole('button', { name: /Nouveau courrier/ }).click();
  await tiroir.getByRole('button', { name: 'Annuler' }).click();
  await expect(tiroir).not.toHaveClass(/is-open/);

  await page.getByRole('button', { name: /Nouveau courrier/ }).click();
  await tiroir.getByRole('button', { name: 'Créer le brouillon' }).click();
  await expect(page.locator('.rh-toast')).toContainText('Modèle et salarié requis');
  await tiroir.locator('#lt-template').selectOption({ index: 1 });
  await tiroir.locator('#lt-employee').selectOption({ index: 1 });
  await tiroir.getByRole('button', { name: 'Créer le brouillon' }).click();
  await expect.poll(combien).toBe(avant + 1);
  await base.fermer();
});
