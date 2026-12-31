/* CNSS et impôts : du virement préparé à la quittance, à deux, montants relus au serveur. Puis l'archive du mois, faite, relue, vérifiée.
   Il repart de lui-même : au début, ce qu'un passage d'avant a laissé se défait, à deux. L'archive demande un ouvrier de la file « long ». */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, debutDe, ouvrir, PDF, RH } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const PAGE = '/declarations';
const OCTOBRE = { period_year: '2026', period_month: '10' };
const LIGNE = '[data-obligation="ITS_VPS:2026-10"]';

let base: Base;
let campagne: string;
/** Ce mois redevient à payer, où que le passage d'avant se soit arrêté. */
async function remettreAPayer(): Promise<void> {
  const PAYER = 'university_finance.api.organism_payment';
  const [agent, chef, bureau] = [
    await Base.ouvrir('ajuste'),
    await Base.ouvrir('ajuste2'),
    await Base.ouvrir('compta2'),
  ];
  const reason = 'Parcours d’écran, repris';
  const reste = (await chef.lire(`${PAYER}.list_obligations`)).rows.find(
    (o: any) => o.obligation === 'ITS_VPS' && o.period === '2026-10',
  );
  if (reste?.prepared) await chef.appeler(`${PAYER}.withdraw_payment`, { name: reste.prepared.name, reason });
  for (const p of reste?.payments ?? []) {
    if (p.outside) {
      await chef.appeler(`${PAYER}.withdraw_payment`, { name: p.name, reason });
      continue;
    }
    if (p.has_receipt && !p.cancel_asked) await agent.appeler(`${PAYER}.ask_cancel`, { name: p.name, reason });
    await chef.appeler(`${PAYER}.cancel_payment`, { name: p.name, reason });
  }
  for (const e of await bureau.liste('Journal Entry', { cheque_no: 'VIR-FICTIF-BUREAU', docstatus: 1 }, ['name']))
    await bureau.modifier('Journal Entry', e.name, { docstatus: 2 });
  await Promise.all([agent, chef, bureau].map((b) => b.fermer()));
}

test.beforeAll(async () => {
  await remettreAPayer();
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
  await agent.locator('[data-finies] summary').click(); // soldé, il se replie
  const lien = agent.getByRole('link', { name: 'Lire la quittance Q-FICTIVE-10' });
  expect(await debutDe(agent, lien)).toBe('%PDF-');
});

test('sa quittance était la mauvaise, puis la banque l’a rejeté : une autre personne à chaque fois', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const attendu = (await obligation()).paid;
  const chef = await ouvrir(browser, RH, 'ajuste2', PAGE);
  const agent = await ouvrir(browser, RH, 'ajuste', PAGE);
  const finie = (page: Page) => page.locator('[data-finies] li').filter({ hasText: 'Q-FICTIVE-10' });
  await chef.locator('[data-finies] summary').click();
  await finie(chef)
    .getByRole('button', { name: /^Mauvaise quittance/ })
    .click();
  await tiroir(chef).locator('[name="motif"]').fill('Quittance fictive d’un autre mois');
  await tiroir(chef).locator('[name="numero"]').fill('Q-FICTIVE-10-BIS');
  await tiroir(chef).locator('[name="montant"]').fill(String(attendu));
  await tiroir(chef)
    .locator('input[type="file"]')
    .setInputFiles({ name: 'bonne-fictive.pdf', mimeType: 'application/pdf', buffer: PDF });
  await envoyer(chef, 'remplacer_quittance');
  expect((await obligation()).payments[0].receipt_number).toBe('Q-FICTIVE-10-BIS');

  // Quittance jointe : le responsable n'annule pas seul. L'un le demande, l'autre annule.
  await chef.goto(RH + PAGE);
  await chef.locator('[data-finies] summary').click();
  await expect(finie(chef).getByRole('button', { name: /^Annuler ce paiement/ })).toHaveCount(0);
  await agent.goto(RH + PAGE);
  await agent.locator('[data-finies] summary').click();
  await finie(agent)
    .getByRole('button', { name: /^La banque l’a rejeté/ })
    .click();
  await tiroir(agent).locator('[name="motif"]').fill('Rejet fictif, lu au relevé');
  await envoyer(agent, 'demander_annulation');
  expect(await obligation()).toMatchObject({ due: 0, paid: attendu });
  await chef.goto(RH + PAGE);
  await chef
    .locator(LIGNE)
    .getByRole('button', { name: /^Annuler ce paiement/ })
    .click();
  await tiroir(chef).locator('[name="motif"]').fill('Confirmé fictivement par la banque');
  await envoyer(chef, 'annuler_organisme');
  expect(await obligation()).toMatchObject({ due: attendu, paid: 0 });
});

test('« C’est déjà payé » : une écriture faite au bureau se rattache à sa période, et se détache', async ({
  browser,
}) => {
  const du = await obligation();
  const [banque] = (await base.lire('university_finance.api.organism_payment.list_obligations')).accounts;
  const lignes = du.accounts.filter((c: any) => c.due);
  const comptes = await base.liste(
    'Account',
    { account_number: ['in', lignes.map((c: any) => c.number)], is_group: 0 },
    ['name', 'account_number', 'company'],
  );
  const { company } = await base.document('Account', banque.name);
  const montant = (somme: number, compte: string, sens: 'debit' | 'credit') => ({
    account: compte,
    [`${sens}_in_account_currency`]: somme,
    [sens]: somme,
  });
  const ecriture = await base.creer('Journal Entry', {
    voucher_type: 'Journal Entry',
    company,
    posting_date: '2026-12-31',
    cheque_no: 'VIR-FICTIF-BUREAU',
    cheque_date: '2026-12-31',
    accounts: [
      ...lignes.map((c: any) =>
        montant(c.due, comptes.find((a) => a.account_number === c.number && a.company === company).name, 'debit'),
      ),
      montant(du.due, banque.name, 'credit'),
    ],
  });

  const autre = await Base.ouvrir('compta2');
  await autre.modifier('Journal Entry', ecriture, { docstatus: 1 }); // au bureau aussi, un autre valide
  await autre.fermer();

  const agent = await ouvrir(browser, RH, 'ajuste', PAGE);
  await expect(agent.locator(LIGNE)).toContainText('VIR-FICTIF-BUREAU');
  await agent
    .locator(LIGNE)
    .getByRole('button', { name: new RegExp(`^C’est déjà payé, par l’écriture ${ecriture}`) })
    .click();
  await expect(tiroir(agent).locator('[data-dit="ecriture"]')).toHaveText(ecriture);
  await envoyer(agent, 'rattacher_ecriture');
  expect(await obligation()).toMatchObject({ state: 'RECEIPT_MISSING', due: 0, paid: du.due });

  await agent
    .locator(LIGNE)
    .getByRole('button', { name: /^Détacher l’écriture/ })
    .click();
  await tiroir(agent).locator('[name="motif"]').fill('Essai fictif');
  await envoyer(agent, 'detacher_ecriture');
  expect(await obligation()).toMatchObject({ due: du.due, paid: 0 });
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
  const ligne = page.locator('[data-archive="paie:2026-10"]');
  await expect(page.locator('[data-archive^="comptabilite"]')).toHaveCount(0); // l'argent des étudiants n'est pas à la paie
  // Rejoué, le mois a déjà une archive : elle se refait, et c'est la nouvelle qu'on attend.
  const lien = ligne.getByRole('link', { name: /^Télécharger/ });
  const ancienne = (await lien.count()) ? await lien.getAttribute('href') : null;
  await ligne.getByRole('button', { name: /^(Préparer|Refaire) l’archive/ }).click();
  await envoyer(page, 'archiver_mois');
  await expect(async () => {
    await page.goto(RH + PAGE);
    await expect(lien).toBeVisible({ timeout: 1000 });
    expect(await lien.getAttribute('href')).not.toBe(ancienne);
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
