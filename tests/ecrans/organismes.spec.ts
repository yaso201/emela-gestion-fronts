/* CNSS et impôts : du virement préparé à la quittance, à deux, montants relus au serveur. Puis l'archive du mois, faite, relue, vérifiée.
   Base neuve : un mois payé avec sa quittance ne se défait plus. L'archive demande un ouvrier de la file « long ». */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, ouvrir, PDF, RH } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const PAGE = '/declarations';
const OCTOBRE = { period_year: '2026', period_month: '10' };
const LIGNE = '[data-obligation="ITS_VPS:2026-10"]';

let base: Base;
let campagne: string;
test.beforeAll(async () => {
  campagne = await amenerMois(OCTOBRE, 'Transmise ERPNext');
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

const obligation = async (): Promise<any> =>
  (await base.lire('university_finance.api.organism_payment.list_obligations')).rows.find(
    (o: any) => o.obligation === 'ITS_VPS' && o.period === '2026-10',
  );
const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const preparer = async (page: Page, reference: string): Promise<void> => {
  await page.goto(RH + PAGE);
  await page
    .locator(LIGNE)
    .getByRole('button', { name: /^Préparer le virement/ })
    .click();
  const banque = tiroir(page).locator('[name="banque"]');
  if (await banque.locator('option[value=""]').count()) await banque.selectOption({ index: 1 });
  await tiroir(page).locator('[name="reference"]').fill(reference);
  await envoyer(page, 'preparer_organisme');
};
const valider = async (page: Page): Promise<void> => {
  await page.goto(RH + PAGE);
  await page
    .locator(LIGNE)
    .getByRole('button', { name: /^Valider/ })
    .click();
  await envoyer(page, 'valider_organisme');
};

test('[P26] l’ITS et la VPS du mois : préparés, validés par un autre, rejetés par la banque, repayés, quittance jointe', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const gestpaie = await Base.ouvrir('gestpaie');
  const bulletins = await gestpaie.liste('Payroll Slip', { payroll_run: campagne }, ['its_amount', 'vps_employer']);
  await gestpaie.fermer();
  const du = bulletins.reduce((n, b) => n + Number(b.its_amount) + Number(b.vps_employer), 0);
  expect(du).toBeGreaterThan(0);
  expect((await obligation()).due).toBeGreaterThanOrEqual(du); // la redevance ORTB s'y ajoute quand le mois la retient
  const attendu = (await obligation()).due;

  const chef = await ouvrir(browser, RH, 'ajuste2');
  const agent = await ouvrir(browser, RH, 'ajuste');
  await preparer(chef, 'VIR-FICTIF-1');
  await expect(chef.locator(LIGNE)).toContainText('préparé par vous');
  await expect(chef.locator(LIGNE).getByRole('button', { name: /^Valider/ })).toHaveCount(0);
  expect(await obligation()).toMatchObject({ state: 'PREPARED', paid: 0 });
  await valider(agent);
  expect(await obligation()).toMatchObject({ due: 0, paid: attendu });

  await chef.goto(RH + PAGE);
  await chef
    .locator(LIGNE)
    .getByRole('button', { name: /^La banque l’a rejeté/ })
    .click();
  await chef.locator('[data-envoyer="annuler_organisme"]').click();
  await attendreRefus(chef, /[Pp]ourquoi|motif/);
  await tiroir(chef).locator('[name="motif"]').fill('Compte fictif mal écrit');
  await envoyer(chef, 'annuler_organisme');
  expect(await obligation()).toMatchObject({ due: attendu, paid: 0 });

  await preparer(chef, 'VIR-FICTIF-2');
  await valider(agent);
  await agent.goto(RH + PAGE);
  await agent
    .locator(LIGNE)
    .getByRole('button', { name: /^Joindre la quittance/ })
    .click();
  await tiroir(agent).locator('[name="numero"]').fill('Q-FICTIVE-10');
  await tiroir(agent).locator('[name="montant"]').fill(String(attendu));
  await agent.locator('[data-envoyer="joindre_quittance"]').click();
  await attendreRefus(agent, /quittance/);
  await tiroir(agent)
    .locator('input[type="file"]')
    .setInputFiles({ name: 'quittance-fictive.pdf', mimeType: 'application/pdf', buffer: PDF });
  await envoyer(agent, 'joindre_quittance');
  expect(await obligation()).toMatchObject({ state: 'SETTLED', due: 0, paid: attendu });
  await expect(agent.locator(LIGNE)).toHaveCount(0);
  const lien = agent.getByRole('link', { name: 'Lire la quittance Q-FICTIVE-10' });
  const lue = await agent.request.get(RH + (await lien.getAttribute('href')));
  expect((await lue.body()).subarray(0, 5).toString()).toBe('%PDF-');
});

test('la paie lit ce qui est dû sans pouvoir payer, et le serveur refuse le geste forcé', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'gestrh', PAGE);
  await expect(page.locator('#etat-cnss')).toBeVisible();
  await expect(page.locator('[data-ouvre="preparer_organisme"], [data-ouvre="archiver_mois"]')).toHaveCount(0);
  const force = await page.evaluate(async () => {
    const corps = { geste: 'preparer_organisme', obligation: 'CNSS', periode: '2026-10', lu: '1', reference: 'X' };
    const r = await fetch('/api/declarations/geste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corps),
    });
    return { status: r.status, texte: await r.text() };
  });
  expect(force.status).toBeGreaterThanOrEqual(400);
  expect(force.texte).not.toMatch(/Traceback|frappe\./);
});

test('l’archive du mois : préparée d’un geste, téléchargée, et vérifiée', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await ouvrir(browser, RH, 'gestpaie', PAGE);
  const ligne = page.locator('[data-archive="2026-10"]');
  await ligne.getByRole('button', { name: /^Préparer l’archive/ }).click();
  await envoyer(page, 'archiver_mois');
  await expect(async () => {
    await page.goto(RH + PAGE);
    await expect(ligne.getByRole('link', { name: /^Télécharger/ })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 180_000 });
  const [fichier] = await Promise.all([
    page.waitForEvent('download'),
    ligne.getByRole('link', { name: /^Télécharger/ }).click(),
  ]);
  expect((await readFile(await fichier.path())).subarray(0, 2).toString()).toBe('PK');
  await ligne.getByRole('button', { name: /^Vérifier l’archive/ }).click();
  await page.locator('[data-envoyer="verifier_archive"]').click();
  await expect(page.locator('.rh-toast.ok')).toBeVisible({ timeout: 90_000 });
});
