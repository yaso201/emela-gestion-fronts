/* Déclarations : les montants viennent des bulletins, le PDF arrive, une période vide n'en produit pas. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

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
  const champs = ['gross_salary', 'cnss_employee', 'its_amount', 'vps_employer', 'employee'];
  const lignes = await base.liste('Payroll Slip', { payroll_run: ['in', campagnes.map((c) => c.name)] }, champs);
  const somme = (c: string) => lignes.reduce((n, l) => n + Number(l[c]), 0);
  return {
    salaries: new Set(lignes.map((l) => l.employee)).size,
    brut: somme('gross_salary'),
    cnss: somme('cnss_employee'),
    its: somme('its_amount'),
    vps: somme('vps_employer'),
  };
}
const nombre = async (page: Page, carte: string, champ: string) =>
  Number((await page.locator(`${carte} [data-valeur="${champ}"]`).innerText()).replace(/[^\d]/g, ''));

const CAS = [
  {
    nom: 'CNSS',
    etape: 'P17',
    carte: '#etat-cnss',
    bouton: 'Bordereau PDF',
    periode: 'quarter',
    pleine: 'T3',
    vide: 'T1',
    mois: ['07', '08', '09'],
    champ: 'totaux.total_cnss_salarie',
    attendu: 'cnss',
    brut: 'totaux.masse_salariale_brute',
  },
  {
    nom: 'ITS',
    etape: 'P16',
    carte: '#etat-its',
    bouton: 'État PDF',
    periode: 'month',
    pleine: '11',
    vide: '02',
    mois: ['11'],
    champ: 'totaux.total_its_retenu',
    attendu: 'its',
    brut: 'totaux.masse_salariale_brute',
  },
  {
    nom: 'ITS et VPS',
    etape: 'P16',
    carte: '#etat-ivp',
    bouton: 'PDF',
    periode: 'month',
    pleine: '11',
    vide: '02',
    mois: ['11'],
    champ: 'total_vps',
    attendu: 'vps',
    brut: 'total_brut',
  },
];

for (const c of CAS) {
  test(`[${c.etape}] déclaration ${c.nom} : le PDF arrive, les montants sont ceux des bulletins en base`, async ({
    browser,
  }) => {
    const page = await ouvrir(browser, RH, 'paie', '/declarations');
    const carte = page.locator(c.carte);
    await carte.locator(`[data-param="${c.periode}"]`).selectOption(c.pleine);
    await carte.locator('[data-param="year"]').selectOption('2026');
    const [fichier] = await Promise.all([
      page.waitForEvent('download'),
      carte.getByRole('button', { name: c.bouton, exact: true }).click(),
    ]);
    expect((await readFile(await fichier.path())).subarray(0, 5).toString()).toBe('%PDF-');
    await expect(page.locator('.rh-toast.ok')).toContainText('Fichier téléchargé');
    const reel = await bulletins(c.mois);
    expect(reel.salaries).toBeGreaterThan(0);
    expect(await nombre(page, c.carte, 'nb')).toBe(reel.salaries);
    expect(await nombre(page, c.carte, c.brut)).toBe(reel.brut);
    expect(reel[c.attendu]).toBeGreaterThan(0);
    expect(await nombre(page, c.carte, c.champ)).toBe(reel[c.attendu]);
  });

  test(`[${c.etape}] déclaration ${c.nom} : une période sans bulletin est refusée, sans fichier`, async ({
    browser,
  }) => {
    const page = await ouvrir(browser, RH, 'paie', '/declarations');
    let fichiers = 0;
    page.on('download', () => fichiers++);
    const carte = page.locator(c.carte);
    await carte.locator(`[data-param="${c.periode}"]`).selectOption(c.vide);
    await carte.locator('[data-param="year"]').selectOption('2026');
    await carte.getByRole('button', { name: c.bouton, exact: true }).click();
    await attendreRefus(page, /Aucune campagne « Générée »/);
    expect(fichiers).toBe(0);
  });
}

test('déclarations : le serveur refuse un compte sans droit, aucun bouton n’y prétend', async ({ browser }) => {
  // Le gestionnaire RH ouvre la page en lecture : aucun bouton n'y produit d'état, et l'appel forcé est refusé.
  const page = await ouvrir(browser, RH, 'gestrh', '/declarations');
  await expect(page.locator('#etat-cnss')).toBeVisible();
  await expect(page.getByRole('button', { name: /PDF|CSV|Calculer|Produire/ })).toHaveCount(0);
  const force = await page.evaluate(async () => {
    const r = await fetch('/api/declarations/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'generate_cnss_declaration', params: { year: '2026', quarter: 'T3' } }),
    });
    return { status: r.status, corps: await r.text() };
  });
  expect(force.status).toBe(403);
  expect(force.corps).toMatch(/pas le droit/);
});
