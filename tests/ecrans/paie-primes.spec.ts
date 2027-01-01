/* Les primes, les acomptes et les heures, jusqu'à la ligne du bulletin. */
import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, ESS, libererMois, ouvrir, RH } from './outils';
import type { Periode } from './outils';

const JUIN: Periode = { period_year: '2027', period_month: '06' };
const JUILLET: Periode = { period_year: '2027', period_month: '07' };
const AOUT: Periode = { period_year: '2027', period_month: '08' };
let base: Base;
let paye: string;

/** Rien ne reste d'un passage : une prime, un acompte ou des heures oubliés changeraient la paie des autres parcours. */
async function nettoyer(): Promise<void> {
  for (const p of [JUIN, JUILLET, AOUT, moisProchain()]) await libererMois(p);
  const admin = await Base.ouvrir('admin'); // la paie ne supprime rien
  for (const [doctype, filtre] of [
    ['Prime Assignment', { target_employee: paye }],
    ['Acompte', { employee: paye, payroll_slip: ['is', 'not set'] }],
    ['Heures Supplementaires', { employee: paye, payroll_slip: ['is', 'not set'] }],
  ] as const)
    for (const { name } of await admin.liste(doctype, filtre)) await admin.supprimer(doctype, name);
  await admin.fermer();
}

test.beforeAll(async () => {
  base = await Base.ouvrir('gestpaie');
  [{ name: paye }] = await base.liste('Employee', { user_id: 'rf-g-paye@exemple.test' });
  await nettoyer();
});
test.afterAll(async () => {
  await nettoyer();
  await base.fermer();
});

/** Le bulletin du salarié dans une campagne, relu en base. */
async function bulletin(campagne: string): Promise<any> {
  const [{ name }] = await base.liste('Payroll Slip', { payroll_run: campagne, employee: paye });
  return base.document('Payroll Slip', name);
}
const choisirMois = async (dans: Locator, legende: RegExp, p: Periode) => {
  const groupe = dans.getByRole('group', { name: legende });
  await groupe.getByLabel('Mois').selectOption(p.period_month);
  await groupe.getByLabel('Année').selectOption(p.period_year);
};
const primes = (b: any) =>
  b.components.filter((c: any) => c.kind === 'Prime').map((c: any) => [c.prime_type, c.amount]);

test('[P03 P08] une prime affectée ne change pas un bulletin émis, paie le mois suivant, puis s’arrête', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const juin = await amenerMois(JUIN, 'Generee');
  const avant = await bulletin(juin);

  // Une personne de la paie affecte une prime de juin à juillet compris.
  const ecran = await ouvrir(browser, RH, 'gestpaie', `/primes?pour=${paye}`);
  await ecran.getByRole('button', { name: 'Affecter une prime' }).click();
  const tiroir = ecran.getByRole('dialog').filter({ hasText: 'Affecter une prime' });
  await tiroir.locator('#prime').selectOption('LOGEMENT');
  await tiroir.getByLabel(/Somme en francs/).fill('25000');
  await choisirMois(tiroir, /À partir de la paie de/, JUIN);
  await tiroir.getByRole('button', { name: 'Affecter la prime' }).dblclick();
  await expect(ecran.locator('[data-prime]').filter({ hasText: 'Prime de logement' }).first()).toContainText(
    '25 000 F',
  );
  const posees = await base.liste(
    'Prime Assignment',
    { target_employee: paye, prime_type: 'LOGEMENT', effective_from: '2027-06-01' },
    ['name', 'amount', 'effective_to', 'is_active'],
  );
  expect(posees).toHaveLength(1);
  expect(posees[0]).toMatchObject({ amount: 25000, effective_to: null, is_active: 1 });

  // Le bulletin émis n'a pas bougé ; juillet la paie.
  expect((await bulletin(juin)).net_salary).toBe(avant.net_salary);
  expect(primes(await bulletin(juin))).toEqual([]);
  const juillet = await amenerMois(JUILLET, 'Preparation');
  expect(primes(await bulletin(juillet))).toEqual([['LOGEMENT', 25000]]);

  // Terminée après juillet : août ne la paie plus, et elle reste au dossier.
  await ecran
    .locator('[data-prime]')
    .filter({ hasText: '25 000 F' })
    .getByRole('button', { name: /Mettre fin/ })
    .click();
  // Le tiroir propose le premier mois possible, pas un mois d'avant la prime.
  await expect(ecran.getByRole('dialog').getByLabel('Mois')).toHaveValue('06');
  await expect(ecran.getByRole('dialog').getByLabel('Année')).toHaveValue('2027');
  // Une fin avant le début est refusée, dite, et n'écrit rien.
  await choisirMois(ecran.getByRole('dialog'), /Dernière paie qui la verse/, { ...JUIN, period_month: '05' });
  await ecran
    .getByRole('dialog')
    .getByRole('button', { name: /^Mettre fin/ })
    .click();
  await attendreRefus(ecran, /commence après ce mois/);
  await choisirMois(ecran.getByRole('dialog'), /Dernière paie qui la verse/, JUILLET);
  await ecran
    .getByRole('dialog')
    .getByRole('button', { name: /^Mettre fin/ })
    .dblclick();
  await expect(ecran.locator('[data-prime]').filter({ hasText: '25 000 F' })).toContainText('juillet 2027');
  const [finie] = await base.liste('Prime Assignment', { name: posees[0].name }, ['effective_to', 'is_active']);
  expect(finie).toEqual({ effective_to: '2027-07-31', is_active: 1 });
  const aout = await amenerMois(AOUT, 'Preparation');
  expect(primes(await bulletin(aout))).toEqual([]);
});

/** Pose une prime à l'écran, dans la page ouverte. */
async function affecter(ecran: Page, somme: string, p: Periode): Promise<void> {
  await ecran.getByRole('button', { name: 'Affecter une prime' }).click();
  const tiroir = ecran.getByRole('dialog').filter({ hasText: 'Affecter une prime' });
  await tiroir.locator('#prime').selectOption('LOGEMENT');
  await tiroir.getByLabel(/Somme en francs/).fill(somme);
  await choisirMois(tiroir, /À partir de la paie de/, p);
  await tiroir.getByRole('button', { name: 'Affecter la prime' }).click();
}
const laPrime = (ecran: Page, somme: string) => ecran.locator('[data-prime]').filter({ hasText: somme });
const logements = (champs = ['name', 'amount', 'effective_to', 'is_active']) =>
  base.liste('Prime Assignment', { target_employee: paye, prime_type: 'LOGEMENT' }, champs);

test('[P03] une prime mal saisie se retire, puis se refait : jamais deux pour le même premier mois', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await nettoyer();
  const ecran = await ouvrir(browser, RH, 'paie', `/primes?pour=${paye}`);
  await affecter(ecran, '250000', JUIN);
  await expect(laPrime(ecran, '250 000 F')).toContainText('À venir');
  await affecter(ecran, '25000', JUIN);
  await attendreRefus(ecran, /existe déjà pour ce premier mois. Retirez-la d’abord/);
  expect(await logements()).toHaveLength(1);

  await ecran.reload();
  await laPrime(ecran, '250 000 F')
    .getByRole('button', { name: /^Retirer/ })
    .click();
  await ecran.getByRole('dialog').getByRole('button', { name: 'Retirer la prime' }).dblclick();
  await expect(laPrime(ecran, '250 000 F')).toHaveCount(0);
  expect(await logements()).toHaveLength(0);
  await affecter(ecran, '25000', JUIN);
  await expect(laPrime(ecran, '25 000 F')).toContainText('À venir');
  const juin = await amenerMois(JUIN, 'Validee finance');
  expect(primes(await bulletin(juin))).toEqual([['LOGEMENT', 25000]]);

  // Un mois validé l'a payée : le serveur refuse de la retirer, et dit quoi faire.
  await laPrime(ecran, '25 000 F')
    .getByRole('button', { name: /^Retirer/ })
    .click();
  await ecran.getByRole('dialog').getByRole('button', { name: 'Retirer la prime' }).click();
  await attendreRefus(ecran, /payée par un mois validé.*Donnez-lui une date de fin/);
  expect(await logements()).toHaveLength(1);
  await ecran.reload();
  await expect(laPrime(ecran, '25 000 F').getByRole('button', { name: /^Mettre fin/ })).toBeVisible();
});

test('[P03] fin d’une prime : l’écran nomme celle qui reprend, et une page ancienne ne prolonge rien', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await nettoyer();
  // La plus ancienne commence le 15 juin : la paie ne la compte, pour un mois plein, qu'en juillet.
  const commune = { prime_type: 'LOGEMENT', target_type: 'Salarié', target_employee: paye, amount_type: 'Fixe' };
  await base.creer('Prime Assignment', { ...commune, amount: 20000, effective_from: '2027-06-15', is_active: 1 });
  await base.creer('Prime Assignment', { ...commune, amount: 30000, effective_from: '2027-07-01', is_active: 1 });
  const juin = await amenerMois(JUIN, 'Preparation');
  expect(primes(await bulletin(juin))).toEqual([]);

  const ecran = await ouvrir(browser, RH, 'gestpaie', `/primes?pour=${paye}`);
  await expect(laPrime(ecran, '20 000 F')).toContainText(
    'du 15/06/2027, donc versée à partir de la paie de juillet 2027',
  );
  const ancienne = await ecran.context().newPage();
  await ancienne.goto(ecran.url());

  const finir = async (page: Page, p: Periode) => {
    await laPrime(page, '30 000 F')
      .getByRole('button', { name: /^Mettre fin/ })
      .click();
    await choisirMois(page.getByRole('dialog'), /Dernière paie qui la verse/, p);
    await expect(page.getByRole('dialog')).toContainText(/sera versée à la place : 20\s000\sF par mois/);
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Mettre fin/ })
      .click();
  };
  await finir(ecran, JUILLET);
  await expect(laPrime(ecran, '30 000 F')).toContainText('jusqu’à celle de juillet 2027');
  // C'est bien ce que fait le serveur : en août, l'ancienne est payée.
  const aout = await amenerMois(AOUT, 'Preparation');
  expect(primes(await bulletin(aout))).toEqual([['LOGEMENT', 20000]]);

  await finir(ancienne, AOUT);
  await attendreRefus(ancienne, /a déjà une fin/);
  expect((await logements()).map((p) => p.effective_to).sort()).toEqual(['2027-07-31', null]);
});

test('[P03] une prime qui en remplace une autre le dit avant, et une gratification s’ajoute, versée entière', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await nettoyer();
  await base.creer('Prime Assignment', {
    prime_type: 'RENDEMENT',
    target_type: 'Salarié',
    target_employee: paye,
    amount_type: 'Fixe',
    amount: 15000,
    effective_from: '2027-06-01',
    is_active: 1,
  });
  const ecran = await ouvrir(browser, RH, 'gestpaie', `/primes?pour=${paye}`);
  await ecran.getByRole('button', { name: 'Affecter une prime' }).click();
  const tiroir = ecran.getByRole('dialog').filter({ hasText: 'Affecter une prime' });
  await tiroir.locator('#prime').selectOption('RENDEMENT');
  await tiroir.getByLabel(/Somme en francs/).fill('40000');
  await choisirMois(tiroir, /À partir de la paie de/, JUILLET);
  const envoyer = tiroir.getByRole('button', { name: 'Affecter la prime' });
  await expect(tiroir.getByLabel(/J’ai lu ce qui change/)).toBeHidden();
  await envoyer.click();
  await attendreRefus(ecran, /prendrait la place d’une autre.*15\s000\sF par mois.*Gratification/);
  await expect(tiroir.getByLabel(/J’ai lu ce qui change/)).toBeVisible();
  expect(await base.liste('Prime Assignment', { target_employee: paye })).toHaveLength(1);

  // La somme en plus : l'autre continue, et celle-ci ne compte pas les jours.
  await tiroir.locator('#prime').selectOption('GRATIFICATION');
  await expect(tiroir.getByLabel(/J’ai lu ce qui change/)).toBeHidden();
  await tiroir.getByLabel(/La verser entière/).check();
  await envoyer.click();
  await attendreRefus(ecran, /Dites pourquoi/);
  await tiroir.getByLabel('Pourquoi entière ?').fill('Gratification de fin d’année');
  await envoyer.dblclick();
  await expect(laPrime(ecran, '40 000 F')).toContainText('Versée entière');
  const juillet = await amenerMois(JUILLET, 'Preparation');
  expect(primes(await bulletin(juillet)).sort()).toEqual([
    ['GRATIFICATION', 40000],
    ['RENDEMENT', 15000],
  ]);
});

test('[P03] nul n’affecte une prime à soi-même : le refus est dit, rien n’est en base', async ({ browser }) => {
  const [{ name: moi }] = await base.liste('Employee', { user_id: 'rf-g-gestpaie@exemple.test' });
  const ecran = await ouvrir(browser, RH, 'gestpaie', `/primes?pour=${moi}`);
  await ecran.getByRole('button', { name: 'Affecter une prime' }).click();
  await ecran.getByLabel(/Somme en francs/).fill('99000');
  await ecran.getByRole('button', { name: 'Affecter la prime' }).click();
  await attendreRefus(ecran, /votre propre fiche de paie/);
  expect(await base.liste('Prime Assignment', { target_employee: moi })).toHaveLength(0);
});

/** L'acompte se rend le mois suivant : c'est l'écran du salarié qui le fixe. */
function moisProchain(): Periode {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return { period_year: String(d.getFullYear()), period_month: String(d.getMonth() + 1).padStart(2, '0') };
}

/** Avant le 15, la règle refuse l'acompte, et le salarié lit pourquoi. La même demande part ensuite, datée du 15 du mois d'avant. */
async function passerLe15(page: Page): Promise<void> {
  const jour = new Date();
  if (jour.getDate() >= 15) return;
  await page.locator('#dd-submit').click();
  await expect(page.locator('.hr-toast')).toContainText(/Un acompte ne peut être demandé qu['’]à partir du 15 du mois/);
  expect(await base.liste('Acompte', { employee: paye, status: 'Demande' })).toEqual([]);
  const avant = new Date(jour.getFullYear(), jour.getMonth() - 1, 15, 12).toISOString().slice(0, 10);
  await page.route('**/api/requests/acompte', (route) =>
    route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), request_date: avant }) }),
  );
}

/** Le salarié demande, les ressources humaines décident, et le mois suivant en tient compte. */
async function demanderPuisDecider(
  browser: Browser,
  sorte: { type: string; doctype: string; geste: string },
  remplir: (page: Page) => Promise<unknown>,
) {
  const salarie = await ouvrir(browser, ESS, 'paye', '/demandes');
  await salarie.locator('[data-drawer-open="drawer-demande"]').first().click();
  await salarie.locator('#dd-type').selectOption(sorte.type);
  await remplir(salarie);
  await salarie.locator('#dd-submit').click();
  await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande déposée');
  const [piece] = await base.liste(sorte.doctype, { employee: paye, status: ['in', ['Demande', 'Saisie']] });
  const rh = await ouvrir(browser, RH, 'rh', '/demandes');
  await rh.locator(`[data-act="${sorte.geste}"][data-name="${piece.name}"][data-approve="true"]`).click();
  // Le premier clic relit la demande, et n'écrit rien (C3 de l'année jouée).
  const relire = rh.getByRole('dialog', { name: 'Accorder cette demande' });
  await expect(relire).toContainText('ne se reprend pas');
  expect((await base.document(sorte.doctype, piece.name)).status).toMatch(/Demande|Saisie/);
  await relire.locator('[data-envoyer]').click();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Demande validée');
  return { salarie, piece: piece.name as string };
}

test('[P05 acompte] demandé par le salarié, décidé, puis repris sur son bulletin', async ({ browser }) => {
  test.setTimeout(90_000);
  const prochain = moisProchain();
  await libererMois(prochain);
  const { salarie, piece } = await demanderPuisDecider(
    browser,
    { type: 'acompte', doctype: 'Acompte', geste: 'acompte' },
    async (page) => {
      await page.locator('#dd-amt').fill('30000');
      await passerLe15(page);
    },
  );
  const b = await bulletin(await amenerMois(prochain, 'Generee'));
  expect(b.acompte_deduction).toBe(30000);
  expect(await base.document('Acompte', piece)).toMatchObject({ status: 'Retenu', payroll_slip: b.name });
  await salarie.goto(`${ESS}/bulletin?id=${b.name}`);
  await expect(salarie.locator('main')).toContainText(/dont 30\s000\sF d’acompte remboursé/);
  await libererMois(prochain);
});

test('[P05 heures] saisies par le salarié, décidées, puis payées sur son bulletin', async ({ browser }) => {
  test.setTimeout(90_000);
  const prochain = moisProchain();
  await libererMois(prochain);
  const { salarie } = await demanderPuisDecider(
    browser,
    { type: 'heures', doctype: 'Heures Supplementaires', geste: 'heures-sup' },
    async (page) => {
      await page.locator('#dd-pmonth').selectOption(prochain.period_month);
      await page.locator('#dd-h-4148').fill('4');
      await page.locator('#dd-pyear').fill('27');
      await page.locator('#dd-submit').click();
      await expect(page.locator('.hr-toast')).toContainText(/s['’]écrit sur 4 chiffres/); // la raison du serveur
      await page.locator('#dd-pyear').fill(prochain.period_year);
    },
  );
  const b = await bulletin(await amenerMois(prochain, 'Generee'));
  expect(primes(b).map(([code]: [string]) => code)).toContain('HEURES_SUP');
  await salarie.goto(`${ESS}/bulletin?id=${b.name}`);
  await expect(salarie.locator('main')).toContainText('Heures supplémentaires');
  await libererMois(prochain);
});
