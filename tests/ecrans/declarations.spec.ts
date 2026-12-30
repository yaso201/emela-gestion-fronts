/* Déclarations : les montants viennent des bulletins, le PDF arrive, une période vide n'en produit pas. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { adresse, attendreRefus, Base, ouvrir, RH } from './outils';

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('gestpaie');
});
test.afterAll(() => base.fermer());

/** Somme des bulletins des campagnes générées de la période, lue en base. */
async function bulletins(mois: string[]): Promise<Record<string, number>> {
  const campagnes = await base.liste('Payroll Run', {
    period_year: '2026',
    period_month: ['in', mois],
    status: 'Generee',
  });
  const champs = ['gross_salary', 'cnss_employee', 'its_amount', 'employee'];
  const lignes = await base.liste('Payroll Slip', { payroll_run: ['in', campagnes.map((c) => c.name)] }, champs);
  const somme = (c: string) => lignes.reduce((n, l) => n + Number(l[c]), 0);
  return {
    salaries: new Set(lignes.map((l) => l.employee)).size,
    brut: somme('gross_salary'),
    cnss: somme('cnss_employee'),
    its: somme('its_amount'),
  };
}
const nombre = async (page: Page, carte: string, champ: string) =>
  Number((await page.locator(`${carte} [data-valeur="${champ}"]`).innerText()).replace(/[^\d]/g, ''));

const CAS = [
  {
    nom: 'CNSS',
    carte: '#etat-cnss',
    bouton: 'Bordereau PDF',
    periode: 'quarter',
    pleine: 'T3',
    vide: 'T1',
    mois: ['07', '08', '09'],
    champ: 'totaux.total_cnss_salarie',
    attendu: 'cnss',
  },
  {
    nom: 'ITS',
    carte: '#etat-its',
    bouton: 'État PDF',
    periode: 'month',
    pleine: '11',
    vide: '02',
    mois: ['11'],
    champ: 'totaux.total_its_retenu',
    attendu: 'its',
  },
];

for (const c of CAS) {
  test(`déclaration ${c.nom} : le PDF arrive, les montants sont ceux des bulletins en base`, async ({ browser }) => {
    const page = await ouvrir(browser, RH, 'paie', '/declarations');
    const carte = page.locator(c.carte);
    await carte.locator(`[data-param="${c.periode}"]`).selectOption(c.pleine);
    await carte.locator('[data-param="year"]').selectOption('2026');
    const [fichier] = await Promise.all([
      page.waitForEvent('download'),
      carte.getByRole('button', { name: c.bouton }).click(),
    ]);
    expect((await readFile(await fichier.path())).subarray(0, 5).toString()).toBe('%PDF-');
    await expect(page.locator('.rh-toast.ok')).toContainText('Fichier téléchargé');
    const reel = await bulletins(c.mois);
    expect(reel.salaries).toBeGreaterThan(0);
    expect(await nombre(page, c.carte, 'nb')).toBe(reel.salaries);
    expect(await nombre(page, c.carte, 'totaux.masse_salariale_brute')).toBe(reel.brut);
    expect(await nombre(page, c.carte, c.champ)).toBe(reel[c.attendu]);
  });

  test(`déclaration ${c.nom} : une période sans bulletin est refusée, sans fichier`, async ({ browser }) => {
    const page = await ouvrir(browser, RH, 'paie', '/declarations');
    let fichiers = 0;
    page.on('download', () => fichiers++);
    const carte = page.locator(c.carte);
    await carte.locator(`[data-param="${c.periode}"]`).selectOption(c.vide);
    await carte.locator('[data-param="year"]').selectOption('2026');
    await carte.getByRole('button', { name: c.bouton }).click();
    await attendreRefus(page, /Aucune campagne « Générée »/);
    expect(fichiers).toBe(0);
  });
}

test('déclarations : le serveur refuse un compte sans droit, la raison s’affiche, aucun fichier', async ({
  browser,
}) => {
  // « Payroll User » ouvre la page, mais le back réserve les états à d'autres rôles. Chaque `bench migrate` lui
  // ajoute « Payment User », qui en a le droit : on remet le compte tel qu'à son ouverture.
  const admin = await Base.ouvrir('admin');
  await admin.modifier('User', adresse('gestpaie'), { roles: [{ role: 'Payroll User' }] });
  await admin.fermer();
  const page = await ouvrir(browser, RH, 'gestpaie', '/declarations');
  let fichiers = 0;
  page.on('download', () => fichiers++);
  await page.locator('#etat-cnss').getByRole('button', { name: 'Bordereau PDF' }).click();
  await attendreRefus(page, /pas le droit/);
  expect(fichiers).toBe(0);
});
