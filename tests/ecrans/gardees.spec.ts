/* Dix ans : une pièce d'une fiche validée ne s'ôte pas, un bulletin d'avant se réimprime le même, et l'archive du mois se prend et se relit.
   Juin 2026 est son mois. L'archive demande un ouvrier de la file « long ». */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { adresse, amenerMois, Base, BUREAU, libererMois, motDePasse, ouvrir, PDF, RH, SITE, textePdf } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });
const JUIN = { period_year: '2026', period_month: '06' };
const PIECE = 'contrat-signe-fictif.pdf';
// Sans « fi » : le papier en fait une seule lettre, que la lecture du PDF perd.
const [AVANT, APRES] = ['Rue de l’essai, Cotonou', 'Rue du second essai, Porto-Novo'];

let rh: Base;
let paye: string;
let campagne: string;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  rh = await Base.ouvrir('gestrh');
  [{ name: paye }] = await rh.liste('Employee', { user_id: adresse('paye') });
  await rh.modifier('Employee', paye, { current_address: AVANT });
  campagne = await amenerMois(JUIN, 'Generee');
});
test.afterAll(async () => {
  await rh.modifier('Employee', paye, { current_address: AVANT });
  await libererMois(JUIN);
  await rh.fermer();
});

test('[C14 gardée] au bureau, la RH retire la pièce d’un contrat en cours : refusé, et la pièce s’ouvre toujours', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const [{ name: contrat }] = await rh.liste('Localized Contract', { employee: paye, status: 'Actif' });
  const jointe = { attached_to_doctype: 'Localized Contract', attached_to_name: contrat, file_name: PIECE };
  if (!(await rh.liste('File', jointe)).length) await rh.deposer(PIECE, 'Localized Contract', contrat); // elle ne s'ôte plus : la même sert
  const contexte = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const bureau = await contexte.newPage();
  await bureau.route(`${BUREAU}/**`, (r) =>
    r.continue({ headers: { ...r.request().headers(), 'x-frappe-site-name': SITE } }),
  );
  await bureau.goto(`${BUREAU}/login`);
  await bureau.locator('#login_email').fill(adresse('gestrh'));
  await bureau.locator('#login_password').fill(motDePasse('gestrh'));
  await bureau.locator('.btn-login').first().click();
  await bureau.waitForURL(/\/app/);
  await bureau.goto(`${BUREAU}/app/localized-contract/${encodeURIComponent(contrat)}`);

  const piece = bureau.locator('.form-attachments .attachment-row').filter({ has: bureau.getByTitle(PIECE) });
  const toutes = async () => {
    await expect(bureau.locator('.form-attachments .attachment-row').first()).toBeVisible();
    const suite = bureau.locator('.form-attachments .show-all-btn'); // au-delà de quelques pièces, la liste se déplie
    if (await suite.isVisible()) await suite.click();
  };
  await toutes();
  await piece.locator('.remove-btn').click();
  await bureau.locator('.modal.show .btn-primary').click();
  await expect(bureau.locator('.modal.show')).toContainText('elle se garde dix ans');
  await bureau.reload();
  await toutes();
  await expect(piece).toHaveCount(1);
  const lien = await piece.getByTitle(PIECE).getAttribute('href');
  const lue = await bureau.evaluate(async (href) => (await (await fetch(href)).text()).slice(0, 5), lien!);
  expect(lue).toBe('%PDF-');
  expect(await rh.liste('File', jointe)).toHaveLength(1);
});

/** Le PDF que la paie ouvre depuis la liste des bulletins du mois. */
async function imprimer(page: Page): Promise<string> {
  await page.goto(`${RH}/paie?mois=2026-06`);
  await page.getByRole('button', { name: 'Afficher les montants' }).click();
  const lien = page.getByRole('link', { name: /^Voir le bulletin de Rf-g Paye \(PDF/ });
  const octets = await page.evaluate(
    async (href) => [...new Uint8Array(await (await fetch(href)).arrayBuffer())],
    (await lien.getAttribute('href'))!,
  );
  return textePdf(Buffer.from(octets));
}
// 300 000 x 3,6 % = 10 800 ; imposable 289 200 ; impôt 9 000 + 15 000 + 19 % de 39 200 = 31 448 ; en juin, 3 000 de redevance ORTB.
// Net 300 000 - 10 800 - 31 448 - 3 000 = 254 752.
const NET = '254 752';

test('[C14 réimprimé] un bulletin de juin se réimprime le même, après que la personne a déménagé', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'gestpaie');
  const premier = await imprimer(page);
  expect(premier).toContain(NET);
  expect(premier).toContain(AVANT);
  await rh.modifier('Employee', paye, { current_address: APRES });
  expect(await imprimer(page)).toBe(premier);
});

/** Les fichiers d'une archive, lus par sa table des matières : ni une bibliothèque, ni le serveur. */
function ouvrirZip(zip: Buffer): Map<string, Buffer> {
  const fichiers = new Map<string, Buffer>();
  let place = zip.readUInt32LE(zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
  while (zip.readUInt32LE(place) === 0x02014b50) {
    const [methode, taille] = [zip.readUInt16LE(place + 10), zip.readUInt32LE(place + 20)];
    const [nom, plus, mot] = [28, 30, 32].map((n) => zip.readUInt16LE(place + n));
    const local = zip.readUInt32LE(place + 42);
    const debut = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const brut = zip.subarray(debut, debut + taille);
    fichiers.set(zip.toString('utf8', place + 46, place + 46 + nom), methode ? inflateRawSync(brut) : brut);
    place += 46 + nom + plus + mot;
  }
  return fichiers;
}

test('[C14 archive] l’archive de juin se fait d’un geste, se télécharge, et porte chaque bulletin au franc', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await ouvrir(browser, RH, 'gestpaie', '/declarations');
  const ligne = page.locator('[data-archive="paie:2026-06"]');
  const deplier = async () => {
    const plies = page.locator('[data-archives] details:not([open]) > summary');
    while (await plies.count()) await plies.first().click();
    await expect(ligne).toBeVisible();
  };
  await deplier();
  const lien = ligne.getByRole('link', { name: /^Télécharger/ });
  const ancienne = (await lien.count()) ? await lien.getAttribute('href') : null;
  await ligne.getByRole('button', { name: /^(Préparer|Refaire) l’archive/ }).click();
  await page.locator('[data-envoyer="archiver_mois"]').click();
  await expect(page.locator('.rh-drawer.is-open')).toHaveCount(0);
  await expect(async () => {
    await page.goto(`${RH}/declarations`);
    await deplier();
    await expect(lien).toBeVisible({ timeout: 1000 });
    expect(await lien.getAttribute('href')).not.toBe(ancienne);
  }).toPass({ timeout: 240_000 });
  const [fichier] = await Promise.all([page.waitForEvent('download'), lien.click()]);
  const fichiers = ouvrirZip(await readFile(await fichier.path()));

  // Le bordereau nomme chaque fichier et son empreinte : on la refait ici, sur ce qu'on a téléchargé.
  const lignes = fichiers.get('MANIFESTE.csv')!.toString('utf8').replace('\ufeff', '').trim().split('\r\n').slice(1);
  expect(lignes.length).toBe(fichiers.size - 1);
  for (const [chemin, empreinte] of lignes.map((l) => l.split(';')))
    expect(createHash('sha256').update(fichiers.get(chemin)!).digest('hex'), chemin).toBe(empreinte);
  const bulletins = await Base.ouvrir('gestpaie');
  const attendus = await bulletins.liste('Payroll Slip', { payroll_run: campagne }, ['name', 'employee', 'net_salary']);
  await bulletins.fermer();
  const fiche = (nom: string) => JSON.parse(fichiers.get(`bulletins/${nom}/fiche.json`)!.toString('utf8'));
  for (const b of attendus) expect(fiche(b.name).net_salary, b.name).toBe(b.net_salary);
  const sien = attendus.find((b) => b.employee === paye)!.name;
  const papier = textePdf(fichiers.get(`bulletins/${sien}/bulletin.pdf`)!);
  expect(papier).toContain(NET);
  expect(papier).toContain(AVANT);

  await ligne.getByRole('button', { name: /^Vérifier l’archive/ }).click();
  await page.locator('[data-envoyer="verifier_archive"]').click();
  await expect(page.locator('.rh-toast.ok')).toBeVisible({ timeout: 90_000 });
});
