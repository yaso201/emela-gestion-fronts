/* Les primes, les acomptes et les heures, jusqu'à la ligne du bulletin. */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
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
  const ecran = await ouvrir(browser, RH, 'gestpaie', `/primes?pour=${paye}`);
  await affecter(ecran, '250000', JUIN);
  await expect(laPrime(ecran, '250 000 F')).toContainText('À venir');
  await affecter(ecran, '25000', JUIN);
  await attendreRefus(ecran, /existe déjà pour ce premier mois : 250\s000 F par mois.*Retirez-la d’abord/);
  expect(await logements()).toHaveLength(1);

  await ecran.reload();
  await laPrime(ecran, '250 000 F')
    .getByRole('button', { name: /^Retirer/ })
    .click();
  await ecran.getByRole('dialog').getByRole('button', { name: 'Retirer la prime' }).dblclick();
  await expect(laPrime(ecran, '250 000 F')).toContainText('Retirée');
  await affecter(ecran, '25000', JUIN);
  await expect(laPrime(ecran, '25 000 F')).toContainText('À venir');
  const juin = await amenerMois(JUIN, 'Validee finance');
  expect(primes(await bulletin(juin))).toEqual([['LOGEMENT', 25000]]);

  // Un mois validé la compte : la retirer d'une page ouverte avant est refusé, et le bouton n'y est plus.
  await laPrime(ecran, '25 000 F')
    .getByRole('button', { name: /^Retirer/ })
    .click();
  await ecran.getByRole('dialog').getByRole('button', { name: 'Retirer la prime' }).click();
  await attendreRefus(ecran, /juin 2027 est validée et la compte/);
  await ecran.reload();
  await expect(laPrime(ecran, '25 000 F').getByRole('button', { name: /^Retirer/ })).toHaveCount(0);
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
    await expect(page.getByRole('dialog')).toContainText(/sera versée à la place : 20\s000 F par mois/);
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

test('[P05] acompte et heures : demandés par le salarié, décidés, puis lus sur son bulletin', async ({ browser }) => {
  test.setTimeout(90_000);
  const prochain = moisProchain();
  await libererMois(prochain);
  const salarie = await ouvrir(browser, ESS, 'paye', '/demandes');
  const deposer = async (type: string, remplir: () => Promise<unknown>) => {
    await salarie.goto(`${ESS}/demandes`);
    await salarie.locator('[data-drawer-open="drawer-demande"]').first().click();
    await salarie.locator('#dd-type').selectOption(type);
    await remplir();
    await salarie.locator('#dd-submit').click();
    await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande déposée');
  };
  await deposer('acompte', () => salarie.locator('#dd-amt').fill('30000'));
  await deposer('heures', async () => {
    await salarie.locator('#dd-pmonth').selectOption(prochain.period_month);
    await salarie.locator('#dd-pyear').fill(prochain.period_year);
    await salarie.locator('#dd-h-4148').fill('4');
  });

  const rh = await ouvrir(browser, RH, 'rh', '/demandes');
  const decidees: Record<string, string> = {};
  for (const [doctype, sorte] of [
    ['Acompte', 'acompte'],
    ['Heures Supplementaires', 'heures-sup'],
  ]) {
    const [piece] = await base.liste(doctype, { employee: paye, status: ['in', ['Demande', 'Saisie']] });
    decidees[sorte] = piece.name;
    await rh.goto(`${RH}/demandes`);
    await rh.locator(`[data-act="${sorte}"][data-name="${piece.name}"][data-approve="true"]`).click();
    await expect(rh.locator('.rh-toast.ok')).toContainText('Demande validée');
    await rh.waitForEvent('load');
  }

  const campagne = await amenerMois(prochain, 'Generee');
  const b = await bulletin(campagne);
  expect(b.acompte_deduction).toBe(30000);
  expect(primes(b).map(([code]: [string]) => code)).toContain('HEURES_SUP');
  expect(await base.document('Acompte', decidees.acompte)).toMatchObject({ status: 'Retenu', payroll_slip: b.name });

  await salarie.goto(`${ESS}/bulletin?id=${b.name}`);
  await expect(salarie.locator('main')).toContainText('Heures supplémentaires');
  await expect(salarie.locator('main')).toContainText(/dont 30\s000 F d’acompte remboursé/);
  await libererMois(prochain);
});
