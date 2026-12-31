/* Se connecter en deux temps. Avant la mise en ligne, les rôles sensibles auront deux facteurs : sans la seconde étape,
   la paie, la RH, la finance et la direction n'entreraient plus. Le bench l'allume ici, et l'éteint même après un échec. */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { adresse, Base, ESS, motDePasse, RH } from './outils';
import { ouvrirBoite } from './boite';
import type { Compte } from './outils';

/** La clé de l'application à codes, tirée par donnees.py : un secret, comme un mot de passe. */
const cles: Record<string, string> = JSON.parse(readFileSync(process.env.EMELA_COMPTES!, 'utf8'));
/** Le code de l'instant, comme le téléphone l'affiche (RFC 6238). `decalage` : un code d'un autre moment. */
function code(compte: Compte, decalage = 0): string {
  const bits = [...cles[`${compte}:code`]]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((o) => parseInt(o, 2)));
  const instant = Buffer.alloc(8);
  instant.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + decalage));
  const h = createHmac('sha1', secret).update(instant).digest();
  const place = h[19] & 15;
  return String((h.readUInt32BE(place) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Un code vit trente secondes : on n'en prend pas un qui expire pendant l'envoi. */
async function codeFrais(compte: Compte): Promise<string> {
  const reste = 30_000 - (Date.now() % 30_000);
  if (reste < 4_000) await new Promise((r) => setTimeout(r, reste + 200));
  return code(compte);
}

let admin: Base;
async function regler(allume: 0 | 1): Promise<void> {
  await admin.modifier('System Settings', 'System Settings', {
    enable_two_factor_auth: allume,
    two_factor_method: 'OTP App',
  });
  // Allumés dans les réglages, les deux facteurs valent pour tout le monde ; éteints, la case du rôle reste cochée.
  await admin.modifier('Role', 'All', { two_factor_auth: allume });
}
// La session de l'administrateur s'ouvre avant : elle seule saura éteindre.
test.beforeAll(async () => {
  admin = await Base.ouvrir('admin');
  await regler(1);
});
test.afterAll(async () => {
  await regler(0);
  await admin.fermer();
});

async function motDePasseDonne(browser: Browser, application: string, compte: Compte): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${application}/connexion`);
  await page.locator('#usr').fill(adresse(compte));
  await page.locator('#pwd').fill(motDePasse(compte));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByLabel('Votre code à six chiffres')).toBeFocused();
  return page;
}
const temoins = async (page: Page) =>
  (await page.context().cookies()).filter((c) => ['sid', 'attente'].includes(c.name));

for (const [application, nom, compte] of [
  [RH, 'espace RH', 'rh'],
  [ESS, 'espace personnel', 'paye'],
] as const)
  test(`deux facteurs, ${nom} : le mot de passe ne suffit plus, le code ouvre`, async ({ browser }) => {
    test.setTimeout(60_000);
    const page = await motDePasseDonne(browser, application, compte);
    await expect(page.locator('main')).toContainText('Ouvrez l’application à codes');
    // Ni session, ni clé visible : le témoin est fermé aux scripts, et rien n'est dans l'adresse.
    const [attente, ...reste] = await temoins(page);
    expect(reste).toHaveLength(0);
    expect(attente).toMatchObject({ name: 'attente', httpOnly: true });
    expect(attente.expires - Date.now() / 1000).toBeLessThanOrEqual(301);
    expect(page.url() + (await page.content())).not.toContain(attente.value);
    await page.goto(`${application}/`);
    await expect(page).toHaveURL(/\/connexion/);

    // Un code d'il y a une heure : il se dit faux, et tout recommence.
    await page.goto(`${application}/connexion?par=appli`);
    await page.getByLabel('Votre code à six chiffres').fill(code(compte, -120));
    await page.getByRole('button', { name: 'Entrer' }).click();
    await expect(page.getByRole('alert')).toContainText('Ce code n’est pas le bon');
    await expect(page.getByLabel('Mot de passe')).toBeVisible();
    expect(await temoins(page)).toHaveLength(0);

    await page.locator('#usr').fill(adresse(compte));
    await page.locator('#pwd').fill(motDePasse(compte));
    await page.getByRole('button', { name: 'Se connecter' }).click();
    const frais = await codeFrais(compte);
    await page.getByLabel('Votre code à six chiffres').fill(`${frais.slice(0, 3)} ${frais.slice(3)}`);
    await page.getByRole('button', { name: 'Entrer' }).click();
    await page.waitForURL((u) => !/connexion|api/.test(u.pathname));
    await expect(page.locator('main')).toBeVisible();
    expect((await temoins(page)).map((c) => c.name)).toEqual(['sid']);
  });

test('deux facteurs, la première fois : le serveur envoie un courriel, et la page dit quoi en faire', async ({
  browser,
}) => {
  const boite = await ouvrirBoite(); // le serveur envoie pendant la connexion
  const page = await motDePasseDonne(browser, ESS, 'collegue').finally(boite.fermer);
  await expect(page.locator('main')).toContainText('S’il porte un lien, c’est votre première fois');
  await page.getByRole('link', { name: 'Revenir au mot de passe' }).click();
  await expect(page.getByLabel('Mot de passe')).toBeVisible();
});

test('deux facteurs : un témoin perdu ou périmé le dit, un mauvais mot de passe aussi', async ({ browser }) => {
  const page = await motDePasseDonne(browser, RH, 'rh');
  await page.context().clearCookies();
  await page.getByLabel('Votre code à six chiffres').fill('000000');
  await page.getByRole('button', { name: 'Entrer' }).click();
  await expect(page.getByRole('alert')).toContainText('Trop de temps a passé');
  await page.locator('#usr').fill(adresse('rh'));
  await page.locator('#pwd').fill('pas-le-bon');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert')).toContainText('Identifiants incorrects');
  expect(await temoins(page)).toHaveLength(0);
});

test('poste partagé : commencer une connexion ferme la session d’avant, à l’écran et au serveur', async ({
  browser,
}) => {
  const page = await motDePasseDonne(browser, ESS, 'paye');
  await page.getByLabel('Votre code à six chiffres').fill(await codeFrais('paye'));
  await page.getByRole('button', { name: 'Entrer' }).click();
  await page.waitForURL((u) => !/connexion|api/.test(u.pathname));
  const [ancien] = await temoins(page);
  expect(ancien.name).toBe('sid');

  // Une autre personne donne son mot de passe, puis renonce au code.
  await page.goto(`${ESS}/connexion`);
  await page.locator('#usr').fill(adresse('rh'));
  await page.locator('#pwd').fill(motDePasse('rh'));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByLabel('Votre code à six chiffres')).toBeVisible();
  expect((await temoins(page)).map((c) => c.name)).toEqual(['attente']);
  await page.goto(`${ESS}/`);
  await expect(page).toHaveURL(/\/connexion/);
  // Remis à la main, l'ancien témoin n'ouvre plus rien.
  await page.context().addCookies([ancien]);
  await page.goto(`${ESS}/`);
  await expect(page).toHaveURL(/\/connexion/);
});
