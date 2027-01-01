/* Ce qu'un salarié demande lui-même : des frais avec leur reçu, des heures, une attestation.
   Une demande part une fois ; un refus reste écrit là où la personne regarde. */
import { expect, test } from '@playwright/test';
import { attendreRefus, Base, ESS, ouvrir, PDF } from './outils';

const MOTIF = 'RF-G28 demande du salarié';
let rh: Base;
let admin: Base; // la RH traite une attestation, elle ne la supprime pas
let salarie: string;

const notes = () => rh.liste('Note De Frais', { description: MOTIF }, ['name', 'status', 'amount', 'justificatif']);
const attestations = () => rh.liste('Attestation', { employee: salarie, attestation_type: 'Assiduite' });
let avant: string[];

async function nettoyer(): Promise<void> {
  for (const { name } of await notes()) await rh.supprimer('Note De Frais', name);
  for (const { name } of await attestations()) if (!avant.includes(name)) await admin.supprimer('Attestation', name);
}
test.beforeAll(async () => {
  rh = await Base.ouvrir('gestrh');
  admin = await Base.ouvrir('admin');
  [{ name: salarie }] = await rh.liste('Employee', { last_name: 'Salarie' });
  avant = (await attestations()).map((a) => a.name);
  await nettoyer();
});
test.afterAll(async () => {
  await nettoyer();
  await rh.fermer();
  await admin.fermer();
});

test('une note de frais et son reçu : une seule demande, et le reçu au dossier', async ({ browser }) => {
  const page = await ouvrir(browser, ESS, 'salarie', '/demandes');
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  await page.getByLabel('Type de demande').selectOption('frais');
  const deposer = page.getByRole('button', { name: 'Déposer la demande' });
  await deposer.click();
  await attendreRefus(page, /Indiquez un montant/);

  await page.getByLabel(/^Montant/).fill('7 500');
  await page.getByLabel(/^Objet/).fill(MOTIF);
  await page.locator('#dd-justif').setInputFiles({ name: 'recu.pdf', mimeType: 'application/pdf', buffer: PDF });
  await deposer.dblclick();
  await expect(page.locator('.hr-toast.ok')).toContainText('Demande déposée');
  const faites = await notes();
  expect(faites).toHaveLength(1);
  expect(faites[0]).toMatchObject({ status: 'Demande', amount: 7500 });
  expect(faites[0].justificatif).toMatch(/^\/private\/files\//);
});

test('un refus du serveur reste écrit dans le tiroir, et rien n’est déposé', async ({ browser }) => {
  const page = await ouvrir(browser, ESS, 'salarie', '/demandes');
  const heures = () => rh.liste('Heures Supplementaires', { employee: salarie });
  const deja = (await heures()).length;
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  await page.getByLabel('Type de demande').selectOption('heures');
  await page.getByLabel('Année', { exact: true }).fill('27');
  await page.locator('#dd-h-4148').fill('2');
  await page.getByRole('button', { name: 'Déposer la demande' }).click();
  await attendreRefus(page, /4 chiffres/);
  await page.waitForTimeout(6000); // plus long que l'annonce qui passe
  await attendreRefus(page, /4 chiffres/);
  expect(await heures()).toHaveLength(deja);
});

test('une attestation se demande depuis « Mes documents », une fois', async ({ browser }) => {
  const page = await ouvrir(browser, ESS, 'salarie', '/documents');
  await page.getByRole('button', { name: /assiduité/i }).dblclick();
  await expect(page.locator('.hr-toast.ok')).toContainText('Demande envoyée au service RH');
  expect(await attestations()).toHaveLength(avant.length + 1);
});
