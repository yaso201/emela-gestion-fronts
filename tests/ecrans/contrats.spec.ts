/* Contrat : création et renouvellement naissent en brouillon, et l'écran le dit. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, PDF, RH } from './outils';

// Une étiquette par passage : les contrats des passages précédents ne comptent pas.
const PROFIL = `Parcours ${Date.now()}`;
const CHAMPS = [
  'name',
  'status',
  'contract_type',
  'employee',
  'parent_contract',
  'start_date',
  'end_date',
  'base_salary',
];
let rh: Base;

const contrats = (filtres = {}) => rh.liste('Localized Contract', { payroll_profile: PROFIL, ...filtres }, CHAMPS);

test.beforeAll(async () => {
  rh = await Base.ouvrir('gestrh');
});
// Le back ne laisse pas un compte RH supprimer un contrat : le contrat activé finit résilié, le brouillon reste brouillon.
// Un contrat résilié porte sa date réelle de fin : ici, son premier jour.
test.afterAll(async () => {
  for (const c of await contrats({ status: 'Actif' }))
    await rh.modifier('Localized Contract', c.name, { status: 'Resilie', termination_date: c.start_date });
  await rh.fermer();
});

async function remplir(page: Page, fin: string): Promise<string> {
  await page.getByRole('button', { name: 'Créer un contrat' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Créer un contrat' });
  const salarie = tiroir.getByLabel('Salarié', { exact: true });
  const option = salarie.locator('option', { hasText: 'Salarie' });
  const id = (await option.getAttribute('value')) ?? '';
  await salarie.selectOption(id);
  await tiroir.getByLabel('Type de contrat').selectOption('CDD');
  await page.getByLabel('Date de début').fill('2027-01-04');
  if (fin) await page.getByLabel('Date de fin').fill(fin);
  await page.getByLabel('Profil de paie').fill(PROFIL);
  await page.getByLabel(/Salaire de base/).fill('200 000');
  return id;
}

test('[P02 contrat] refus : un CDD sans date de fin, la raison s’affiche et rien n’est en base', async ({
  browser,
}) => {
  const page = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await remplir(page, '');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await attendreRefus(page, /date de fin/i);
  expect(await contrats()).toHaveLength(0);
});

test('[P02 contrat] refus : « 250.000 » n’est pas pris pour 250 francs', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await remplir(page, '2027-06-30');
  await page.getByLabel(/Salaire de base/).fill('250.000');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await attendreRefus(page, /sans point ni virgule/);
  expect(await contrats()).toHaveLength(0);
});

test('[P02 contrat] création puis renouvellement : deux brouillons en base, le second lié au premier', async ({
  browser,
}) => {
  const page = await ouvrir(browser, RH, 'gestrh', '/contrats');
  const salarie = await remplir(page, '2027-06-30');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).dblclick();
  await expect(page.locator('#ctr-cree')).toContainText('enregistré en brouillon');
  await expect(page.locator('#ctr-cree')).toContainText(/activer/);
  const [premier, ...doublons] = await contrats();
  expect(doublons).toHaveLength(0);
  expect(premier).toMatchObject({
    status: 'Brouillon',
    contract_type: 'CDD',
    employee: salarie,
    end_date: '2027-06-30',
    base_salary: 200000,
  });

  // L'activation se fait dans le bureau, par une autre personne : qui a écrit le contrat est refusé.
  expect(await rh.tenter('Localized Contract', premier.name, { status: 'Actif' })).toBe(403);
  const autre = await Base.ouvrir('rh');
  await autre.modifier('Localized Contract', premier.name, { status: 'Actif' });
  await autre.fermer();
  await page.goto(`${RH}/contrats`);
  await page.getByRole('button', { name: `Voir le contrat ${premier.name}` }).click();
  await page.getByRole('button', { name: 'Renouveler' }).click();
  await expect(page.getByLabel('Date de début')).toHaveValue('2027-07-01');
  // Sans terme, le serveur refuse le renouvellement : la raison s'affiche, rien n'est en base.
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await attendreRefus(page, /date de fin/i);
  expect(await contrats({ parent_contract: premier.name })).toHaveLength(0);
  await page.getByLabel('Date de fin').fill('2027-12-31');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await expect(page.locator('#ctr-cree')).toContainText('enregistré en brouillon');
  const [suite] = await contrats({ parent_contract: premier.name });
  expect(suite).toMatchObject({ status: 'Brouillon', employee: salarie, start_date: '2027-07-01' });
});

test('[P02 contrat] un contrat fini et toujours actif : l’accueil le dit, au lieu de « aucun terme proche »', async ({
  browser,
}) => {
  const [{ name: employee }] = await rh.liste('Employee', { last_name: 'Autre' });
  const page = await ouvrir(browser, RH, 'gestrh', '/cockpit');
  const ligne = page.getByRole('link', { name: /Contrats à échéance/ });
  await expect(ligne).toBeVisible();
  await expect(ligne).not.toContainText('dépassé');
  const nom = await rh.creer('Localized Contract', {
    employee,
    contract_type: 'CDD',
    start_date: '2026-10-01',
    end_date: '2026-10-31',
    base_salary: 200000,
    payroll_profile: PROFIL,
  });
  const autre = await Base.ouvrir('rh');
  await autre.modifier('Localized Contract', nom, { status: 'Actif' });
  await autre.fermer();
  await page.reload();
  await expect(ligne).toContainText('1 contrat a dépassé son terme');
  await expect(ligne).not.toContainText('aucun terme proche');
});

test('[P02 contrat] un contrat signé se corrige par un avenant : proposé, approuvé, appliqué', async ({ browser }) => {
  test.setTimeout(120_000);
  const [{ name: employee }] = await rh.liste('Employee', { last_name: 'Autre' });
  const nom = await rh.creer('Localized Contract', {
    employee,
    contract_type: 'CDD',
    start_date: '2027-02-01',
    end_date: '2027-06-30',
    base_salary: 200000,
    payroll_profile: PROFIL,
  });
  const autre = await Base.ouvrir('rh');
  await autre.modifier('Localized Contract', nom, { status: 'Actif' });
  await autre.fermer();
  const fin = async () => (await rh.document('Localized Contract', nom)).end_date;
  const avenants = () => rh.liste('Avenant', { contract: nom }, ['name', 'status']);

  const page = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await page.getByRole('button', { name: `Voir le contrat ${nom}` }).click();
  await page.getByRole('button', { name: 'Corriger ses dates' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Corriger un contrat signé' });
  await expect(tiroir.getByLabel('Dernier jour')).toHaveValue('2027-06-30');
  await tiroir.getByLabel('Dernier jour').fill('2027-07-31');
  await tiroir.getByLabel('Pourquoi ?').fill('Parcours d’écran');
  await tiroir.getByRole('button', { name: 'Proposer cette correction' }).click();
  await attendreRefus(page, /contrat signé/i);
  await tiroir
    .getByLabel('Le contrat signé')
    .setInputFiles({ name: 'contrat.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Proposer cette correction' }).dblclick();
  await expect.poll(async () => (await avenants()).map((a) => a.status)).toEqual(['Valide RH']);
  expect(await fin()).toBe('2027-06-30');
  const [{ name: avenant }] = await avenants();

  // Qui propose n'approuve pas ; approuvé, il reste à l'appliquer.
  const ligne = (e: Page) => e.locator(`[data-avenant="${avenant}"]`);
  await expect(page.locator('.rh-toast.ok')).toContainText('Correction proposée');
  await expect(ligne(page)).toContainText(/Corrigé : .*31\/07\/2027/);
  await expect(ligne(page).getByRole('button', { name: /^Approuver/ })).toHaveCount(0);
  const direction = await ouvrir(browser, RH, 'direction', '/contrats');
  await ligne(direction)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await direction
    .getByRole('dialog', { name: 'Approuver cette correction' })
    .getByRole('button', { name: 'Approuver cette correction' })
    .click();
  await expect.poll(async () => (await avenants())[0].status).toBe('Signe');
  expect(await fin()).toBe('2027-06-30');
  await page.reload();
  await ligne(page)
    .getByRole('button', { name: /^Appliquer/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Appliquer cette correction' })
    .getByRole('button', { name: 'Appliquer cette correction' })
    .click();
  await expect.poll(fin).toBe('2027-07-31');
});
