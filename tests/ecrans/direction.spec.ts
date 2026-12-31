/* Le directeur voit tout (DEC-386), dans les mêmes pages que la paie, et n'y gagne aucun geste. La comptabilité, au même
   endroit, lit des totaux. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, Base, libererPaiements, ouvrir, RH } from './outils';

const MARS = { period_year: '2027', period_month: '03' };
/** « 151 798 », quelle que soit l'espace. */
const francs = (n: number) =>
  new RegExp(
    Math.trunc(n)
      .toString()
      .replace(/\B(?=(\d{3})+$)/g, '\\s'),
  );
const poster = (ecran: Page, adresse: string, data: unknown): Promise<{ status: number; corps: string }> =>
  ecran.evaluate(
    async ([a, d]) => {
      const r = await fetch(a as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d),
      });
      return { status: r.redirected ? 302 : r.status, corps: await r.text() };
    },
    [adresse, data] as const,
  );

test('[T03] le directeur lit un mois, un bulletin, un contrat, un ordre, une prime ; aucun bouton de plus', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  await libererPaiements(MARS);
  const campagne = await amenerMois(MARS, 'Transmise ERPNext');
  const finance = await Base.ouvrir('finance');
  const { groups } = await finance.appeler('benin_hr.api.payroll_payment.get_net_payment_list', {
    payroll_run: campagne,
  });
  const ordre = await finance.appeler('benin_hr.api.payment_documents.prepare_transfer_order', {
    payroll_run: campagne,
  });
  await finance.fermer();
  const vise = groups.flatMap((g: any) => g.lines).find((l: any) => l.employee_name === 'Rf-g Virement 1');
  const paie = await Base.ouvrir('gestpaie');
  const [contrat] = await paie.liste('Localized Contract', { employee: vise.employee }, ['name', 'base_salary']);
  const primesAvant = (await paie.liste('Prime Assignment', {})).length;
  await paie.fermer();

  const ecran = await ouvrir(browser, RH, 'direction', '/paie?mois=2027-03');
  // Le mois et ses bulletins.
  await expect(ecran.locator('[data-mois-paie]')).toContainText('En comptabilité');
  await expect(ecran.locator('main [data-geste]')).toHaveCount(0);
  const { vu, lu } = await ecran.locator('[data-mois-paie]').evaluate((e) => ({ ...(e as HTMLElement).dataset }));
  await ecran.locator('[data-bulletins] button').first().click();
  const ligne = ecran.locator('[data-bulletins] tr', { hasText: 'Rf-g Virement 1' });
  await expect(ligne).toContainText(francs(vise.amount));
  const pdf = await ligne.getByRole('link').getAttribute('href');
  expect(
    await ecran.evaluate(async (u) => {
      const r = await fetch(u);
      return [r.status, (await r.text()).slice(0, 4)];
    }, pdf!),
  ).toEqual([200, '%PDF']);

  // Les paiements, un ordre et son document, le carnet, les acomptes, les chèques.
  await ecran.goto(`${RH}/paiement?mois=2027-03`);
  await expect(ecran.locator('main')).toContainText('Rf-g Virement 1');
  await expect(ecran.locator('main')).toContainText(francs(vise.amount));
  await expect(ecran.locator('main')).toContainText('Votre compte lit cette liste');
  await expect(ecran.locator('[data-ouvre]')).toHaveCount(0);
  const [fichier] = await Promise.all([
    ecran.waitForEvent('download'),
    ecran.locator(`button[data-document*="${ordre.transfer_order ?? ordre.order}"]`).click(),
  ]);
  expect(fichier.suggestedFilename()).toMatch(/\.pdf$/);
  for (const chemin of ['cheques?mois=2027-03', 'carnet', 'acomptes']) {
    await ecran.goto(`${RH}/paiement/${chemin}`);
    await expect(ecran, chemin).toHaveURL(new RegExp(`/paiement/${chemin.split('?')[0]}`));
    await expect(ecran.locator('main'), chemin).not.toContainText(/n’a pas pu|n’a pas rendu|pas le droit/);
    await expect(ecran.locator('[data-ouvre]'), chemin).toHaveCount(0);
  }

  // Un contrat, les primes, un registre.
  await ecran.goto(`${RH}/contrats`);
  await ecran.getByRole('button', { name: `Voir le contrat ${contrat.name}` }).click();
  const detail = ecran.getByRole('dialog', { name: /^Contrat/ });
  await expect(detail).toContainText(francs(contrat.base_salary));
  await expect(detail).toContainText('Aucune suspension.');
  await expect(ecran.getByRole('button', { name: /Suspendre|Nouveau contrat|Renouveler|Modifier/ })).toHaveCount(0);
  await ecran.goto(`${RH}/primes?pour=${vise.employee}`);
  await expect(ecran.getByRole('heading', { name: 'Rf-g Virement 1' })).toBeVisible();
  await expect(ecran.getByRole('button', { name: /Affecter|Retirer|Mettre fin/ })).toHaveCount(0);

  // Appelés de force : un refus lisible, et rien n'a bougé.
  for (const [adresse, corps] of [
    ['/api/paiement/geste', { geste: 'annuler_ordre', ordre: ordre.transfer_order ?? ordre.order, motif: 'Essai' }],
    ['/api/paie/geste', { geste: 'cancel_transmitted', campagne, vu, lu, annee: '2027', mois: '03', motif: 'Essai' }],
    [
      '/api/primes/affecter',
      { salarie: vise.employee, prime: 'LOGEMENT', sorte: 'somme', valeur: '1', depuis: '2027-12' },
    ],
    [
      '/api/contrats/suspendre',
      { geste: 'suspendre', contrat: contrat.name, version: 'x', debut: '2027-12-01', motif: 'x' },
    ],
  ] as const) {
    const r = await poster(ecran, adresse, corps);
    expect(r.status, adresse).toBeGreaterThanOrEqual(400);
    expect(r.status, adresse).toBeLessThan(500);
    expect(JSON.parse(r.corps).error, adresse).toMatch(/Non autorisé|revient à|droit/);
  }
  const relu = await Base.ouvrir('finance');
  const ordres = await relu.lire('benin_hr.api.payment_documents.list_transfer_orders', { payroll_run: campagne });
  expect(ordres.map((o: any) => o.status)).toContain('Prepare');
  await relu.fermer();
  const apres = await Base.ouvrir('gestpaie');
  expect(await apres.liste('Prime Assignment', {})).toHaveLength(primesAvant);
  expect((await apres.document('Localized Contract', contrat.name)).suspensions).toHaveLength(0);
  await apres.fermer();

  // La comptabilité, au même endroit : des totaux, aucun nom.
  const compta = await ouvrir(browser, RH, 'compta', '/paiement?mois=2027-03');
  await expect(compta.getByRole('heading', { name: 'Comment les personnes sont payées' })).toBeVisible();
  await expect(compta.locator('main')).not.toContainText('Rf-g');
  await expect(compta.locator('main')).not.toContainText(francs(vise.amount));
  await compta.goto(`${RH}/contrats`);
  await expect(compta).toHaveURL(/acces-refuse/);
});

test('[T03] un total que le serveur tait se dit « masqué », jamais 0', async ({ browser }) => {
  const annee = new Intl.DateTimeFormat('fr', { timeZone: 'Africa/Porto-Novo', year: 'numeric' }).format(new Date());
  const base = await Base.ouvrir('gestrh');
  const { total } = await base.lire('benin_hr.api.analytics.payroll_aggregates', { year: annee });
  await base.fermer();
  const ecran = await ouvrir(browser, RH, 'gestrh', '/cockpit');
  const masse = ecran.locator('.em-kpi', { hasText: 'Masse salariale' });
  // Au banc, 2026 compte deux bulletins : trop peu pour ce compte. Une autre année se compare au serveur.
  if (annee === '2026') expect(total.masked).toBe(true);
  await expect(masse).toContainText(total.masked ? 'masqué' : francs(total.masse_brute));
  if (total.masked) await expect(masse).not.toContainText(/\b0\s?F/);
});
