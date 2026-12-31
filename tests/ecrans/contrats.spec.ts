/* Contrat : création et renouvellement naissent en brouillon, et l'écran le dit. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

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
  const salarie = page.getByLabel('Salarié', { exact: true });
  const option = salarie.locator('option', { hasText: 'Salarie' });
  const id = (await option.getAttribute('value')) ?? '';
  await salarie.selectOption(id);
  await page.getByLabel('Type de contrat').selectOption('CDD');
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
