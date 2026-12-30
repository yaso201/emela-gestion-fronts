/* Les primes, les acomptes et les heures, jusqu'à la ligne du bulletin. */
import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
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
