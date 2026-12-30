/* Mot de passe : l'ancien ne sert plus, le nouveau ouvre, et aucun des deux ne sort du corps de la requête. */
import { randomBytes } from 'node:crypto';
import { expect, request, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { adresse, attendreRefus, ESS, motDePasse, ouvrir } from './outils';

const COMPTE = 'autre';

/** Vrai si ce mot de passe ouvre une session, par une connexion neuve à l'application. */
async function ouvre(pwd: string): Promise<boolean> {
  const api = await request.newContext();
  const r = await api.post(`${ESS}/api/login`, {
    form: { usr: adresse(COMPTE), pwd },
    headers: { Origin: ESS },
    maxRedirects: 0,
  });
  await api.dispose();
  return (r.headers()['set-cookie'] ?? '').includes('sid=');
}

async function changer(page: Page, ancien: string, nouveau: string): Promise<void> {
  await page
    .locator('[data-drawer-open]', { hasText: /mot de passe|Modifier|Changer/i })
    .first()
    .click();
  await page.getByLabel('Mot de passe actuel').fill(ancien);
  await page.getByLabel('Nouveau mot de passe', { exact: true }).fill(nouveau);
  await page.getByLabel('Confirmer le nouveau mot de passe').fill(nouveau);
  await page.getByRole('button', { name: 'Mettre à jour' }).click();
}

test('mot de passe : changé pour de vrai, la session reste ouverte, rien ne fuit', async ({ browser }) => {
  const ancien = motDePasse(COMPTE);
  const nouveau = `Essai-${randomBytes(15).toString('base64url')}-7k`;
  const page = await ouvrir(browser, ESS, COMPTE, '/profil');
  const sorties: string[] = [];
  page.on('request', (r) => sorties.push(r.url(), JSON.stringify(r.headers())));
  page.on('console', (m) => sorties.push(m.text()));
  page.on('response', async (r) => {
    if (r.url().includes('/api/')) sorties.push(await r.text().catch(() => ''));
  });
  try {
    await changer(page, ancien, nouveau);
    await expect(page.locator('.hr-toast.ok')).toContainText('Mot de passe mis à jour');
    expect(await ouvre(nouveau)).toBe(true);
    expect(await ouvre(ancien)).toBe(false);
    await page.goto(`${ESS}/profil`);
    await expect(page).toHaveURL(/\/profil$/);
  } finally {
    // Le compte d'essai retrouve son mot de passe, par le même écran.
    if (await ouvre(nouveau)) {
      await changer(page, nouveau, ancien);
      await expect(page.locator('.hr-toast.ok')).toContainText('Mot de passe mis à jour');
    }
  }
  expect(await ouvre(ancien)).toBe(true);
  // `true/false` et non le texte : un échec ne doit pas afficher le mot de passe.
  expect(sorties.some((s) => s.includes(ancien) || s.includes(nouveau))).toBe(false);
});

test('mot de passe : l’ancien est faux, la raison s’affiche et rien ne change', async ({ browser }) => {
  const page = await ouvrir(browser, ESS, COMPTE, '/profil');
  await changer(page, 'pas-le-bon-mot-de-passe', `Essai-${randomBytes(15).toString('base64url')}-7k`);
  await attendreRefus(page, /actuel est inexact/);
  expect(await ouvre(motDePasse(COMPTE))).toBe(true);
});
