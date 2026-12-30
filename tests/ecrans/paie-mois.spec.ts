/* Le mois de paie, conduit au navigateur par quatre comptes. Chaque geste est relu dans la base, par une
   autre session : ce que dit l'écran ne prouve rien. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page, Response, Route } from '@playwright/test';
import { amenerMois, attendreRefus, Base, ESS, libererMois, mois, ouvrir, RH } from './outils';
import type { Compte, Periode } from './outils';

const FEVRIER: Periode = { period_year: '2027', period_month: '02' };
const AVRIL: Periode = { period_year: '2027', period_month: '04' };
const page = (p: Periode) => `/paie?mois=${p.period_year}-${p.period_month}`;

/** Ouvre le tiroir d'un geste et le confirme. Double clic : il ne doit partir qu'une fois. */
async function confirmer(ecran: Page, geste: string, bouton: RegExp, motif?: string): Promise<void> {
  await ecran.locator(`[data-geste="${geste}"]`).click();
  const tiroir = ecran.getByRole('dialog').filter({ has: ecran.getByRole('button', { name: bouton }) });
  if (motif) await tiroir.getByRole('textbox').fill(motif);
  await tiroir.getByRole('button', { name: bouton }).dblclick();
}
const statut = async (p: Periode, attendu: string) =>
  expect.poll(async () => (await mois(p)).status, { timeout: 15_000 }).toBe(attendu);

/** Un appel fait par le navigateur lui-même, avec sa session, hors de tout bouton. */
const appeler = (ecran: Page, adresse: string, data?: unknown): Promise<{ status: number; corps: string }> =>
  ecran.evaluate(
    async ([a, d]) => {
      const r = await fetch(
        a as string,
        d ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) } : {},
      );
      return { status: r.redirected ? 302 : r.status, corps: await r.text() };
    },
    [adresse, data] as const,
  );

/** Garde tout ce que le navigateur reçoit : pages, appels, scripts. */
function ecouter(ecran: Page): { corps: () => Promise<string> } {
  const recues: Response[] = [];
  ecran.on('response', (r) => recues.push(r));
  return { corps: async () => (await Promise.all(recues.map((r) => r.text().catch(() => '')))).join('\n') };
}
/** Toutes les façons d'écrire un montant : 300000, 300 000, 300.000 (espaces insécables comprises). */
const formes = (n: number) => {
  const entier = Math.trunc(n).toString();
  return new RegExp(entier.replace(/\B(?=(\d{3})+$)/g, '[\\s.,\\u00a0\\u202f]?'));
};

test('[P06 P07 P10 P11 P14] un mois entier, quatre comptes, sans le bureau', async ({ browser }) => {
  test.setTimeout(120_000);
  await libererMois(FEVRIER);

  // La paie ouvre et génère.
  const paie = await ouvrir(browser, RH, 'paie', page(FEVRIER));
  await paie.locator('[data-geste="open"]').dblclick();
  await statut(FEVRIER, 'Preparation');
  await paie.locator('[data-geste="generate"]').click();
  await expect(paie.getByRole('heading', { name: 'Compte rendu de la génération' })).toBeVisible();
  const genere = await mois(FEVRIER);
  expect(genere.slips_count).toBeGreaterThanOrEqual(3);

  // Le compte rendu nomme chaque personne laissée de côté.
  for (const laisse of genere.last_generation.skipped)
    await expect(paie.locator('[data-rapport]')).toContainText(laisse.employee_name);
  await expect(paie.locator('[data-rapport]')).toContainText('Contrat fini en cours de mois');

  // Avant l'émission, le salarié n'a rien, même par l'adresse directe.
  const base = await Base.ouvrir('gestpaie');
  const [{ name: bulletin }] = await base.liste('Payroll Slip', {
    payroll_run: genere.payroll_run,
    employee: (await base.liste('Employee', { user_id: 'rf-g-paye@exemple.test' }))[0].name,
  });
  const salarie = await ouvrir(browser, ESS, 'paye', '/bulletins');
  await expect(salarie.locator(`a[href*="${bulletin}"]`)).toHaveCount(0);
  expect((await appeler(salarie, `/api/bulletin/pdf?id=${bulletin}`)).status).toBe(403);

  // La finance renvoie avec un motif, la paie génère de nouveau.
  const finance = await ouvrir(browser, RH, 'finance', '/validation?mois=2027-02');
  await confirmer(finance, 'validate_finance', /^Valider pour la finance/);
  await statut(FEVRIER, 'Validee finance');
  await confirmer(finance, 'return', /^Renvoyer en préparation/, 'Prime oubliée');
  await statut(FEVRIER, 'Preparation');
  expect((await mois(FEVRIER)).returns.at(-1)).toMatchObject({ reason: 'Prime oubliée' });
  await paie.reload();
  await expect(paie.getByText('Prime oubliée')).toBeVisible();
  await paie.locator('[data-geste="generate"]').click();
  await expect
    .poll(async () => (await mois(FEVRIER)).last_generation.updated, { timeout: 15_000 })
    .toBe(genere.slips_count);

  // Deux validations, deux personnes.
  await finance.goto(`${RH}/validation?mois=2027-02`);
  await confirmer(finance, 'validate_finance', /^Valider pour la finance/);
  await statut(FEVRIER, 'Validee finance');
  const direction = await ouvrir(browser, RH, 'direction', '/validation?mois=2027-02');
  await confirmer(direction, 'validate_direction', /^Valider pour la direction/);
  await statut(FEVRIER, 'Validee direction');

  // L'émission dit qu'elle est définitive, puis le salarié lit et télécharge.
  await paie.goto(RH + page(FEVRIER));
  await paie.locator('[data-geste="issue"]').click();
  await expect(paie.getByRole('dialog').filter({ hasText: 'définitif' })).toContainText('chaque salarié voit');
  await paie.getByRole('button', { name: /^Émettre les \d+ bulletins/ }).dblclick();
  await statut(FEVRIER, 'Generee');
  await salarie.goto(`${ESS}/bulletin?id=${bulletin}`);
  await expect(salarie.getByRole('heading', { name: /Bulletin de paie — 02\/2027/ })).toBeVisible();
  const [pdf] = await Promise.all([
    salarie.waitForEvent('download'),
    salarie.getByRole('button', { name: 'Télécharger le PDF' }).click(),
  ]);
  expect(
    readFileSync(await pdf.path())
      .subarray(0, 4)
      .toString(),
  ).toBe('%PDF');

  // Jamais celui d'un autre.
  const collegue = await ouvrir(browser, ESS, 'collegue', `/bulletin?id=${bulletin}`);
  await expect(collegue).toHaveURL(/\/bulletins$/);
  expect((await appeler(collegue, `/api/bulletin/pdf?id=${bulletin}`)).status).toBe(403);

  // En comptabilité, contrôle, puis annulation par une autre personne, avec un motif.
  await paie.goto(RH + page(FEVRIER));
  await confirmer(paie, 'transmit', /^Envoyer en comptabilité/);
  await statut(FEVRIER, 'Transmise ERPNext');
  // Annuler une paie transmise revient à qui paie : la paie n'en voit pas le bouton.
  await expect(paie.locator('[data-mois-paie]')).toContainText('En comptabilité');
  await expect(paie.locator('[data-geste="cancel_transmitted"]')).toHaveCount(0);
  await paie.goto(`${RH}/paie/controle?mois=2027-02`);
  await expect(paie.locator('main')).toContainText('Aucun écart');
  await expect(paie.locator('main')).toContainText('Des nets restent à payer');
  await finance.goto(RH + page(FEVRIER));
  await confirmer(finance, 'cancel_transmitted', /^Annuler la paie transmise/, 'Essai de bout en bout');
  await expect.poll(async () => (await mois(FEVRIER)).exists, { timeout: 15_000 }).toBe(false);
  const [annulee] = await base.liste('Payroll Run', { name: genere.payroll_run }, ['status']);
  expect(annulee.status).toBe('Annulee');
  await base.fermer();
});

const ROLES: Compte[] = ['paie', 'gestpaie', 'finance', 'compta', 'direction', 'admin'];
const STATUTS = ['Preparation', 'Validee finance', 'Validee direction', 'Generee'];
for (const s of STATUTS)
  test(`[P10] « ${s} » : les boutons de chaque rôle sont ceux du serveur`, async ({ browser }) => {
    test.setTimeout(60_000);
    const campagne = await amenerMois(AVRIL, s);
    for (const role of ROLES) {
      const base = await Base.ouvrir(role);
      const { allowed_actions } = await base.lire('benin_hr.api.payroll_cycle.get_cycle', { payroll_run: campagne });
      await base.fermer();
      const ecran = await ouvrir(browser, RH, role, page(AVRIL));
      const vus = await ecran
        .locator('[data-geste]')
        .evaluateAll((l) => l.map((b) => b.getAttribute('data-geste')).filter((g) => !/transmit/.test(g ?? '')));
      expect([...new Set(vus)].sort(), `${role}, ${s}`).toEqual([...allowed_actions].sort());

      // Un appel forcé rend le refus du serveur, lisible, et ne change rien.
      const interdit = ['generate', 'validate_finance', 'validate_direction', 'issue'].find(
        (g) => !allowed_actions.includes(g),
      )!;
      const vu = await ecran.locator('[data-mois-paie]').getAttribute('data-vu');
      const force = await appeler(ecran, '/api/paie/geste', { geste: interdit, campagne, vu });
      expect(force.status, `${role} force ${interdit}`).toBeGreaterThanOrEqual(400);
      expect(JSON.parse(force.corps).error).toMatch(/revient à|avancé entre-temps|droit/);
      await ecran.context().close();
    }
    expect((await mois(AVRIL)).status).toBe(s);
  });

test('[P10] finance et direction : aucun montant individuel dans ce que reçoit le navigateur', async ({ browser }) => {
  test.setTimeout(60_000);
  const campagne = await amenerMois(AVRIL, 'Validee finance');
  const base = await Base.ouvrir('gestpaie');
  const bulletins = await base.liste('Payroll Slip', { payroll_run: campagne }, ['net_salary', 'gross_salary']);
  await base.fermer();
  expect(bulletins.length).toBeGreaterThan(1);
  for (const role of ['compta', 'finance', 'direction'] as Compte[]) {
    const ecran = await ouvrir(browser, RH, role);
    const oreille = ecouter(ecran);
    for (const chemin of ['/validation?mois=2027-04', page(AVRIL), '/paie/controle?mois=2027-04']) {
      await ecran.goto(RH + chemin);
      await ecran.waitForLoadState('networkidle');
    }
    // `Payment Manager` paie : le serveur lui donne les nets à la demande. Les deux autres, jamais (Q3).
    if (role !== 'finance') {
      const force = await appeler(ecran, `/api/paie/bulletins?campagne=${campagne}`);
      expect(force).toMatchObject({ status: 403, corps: JSON.stringify({ error: 'Non autorisé.' }) });
    }
    const recu = await oreille.corps();
    expect(recu.length).toBeGreaterThan(5000);
    for (const b of bulletins)
      for (const montant of [b.net_salary, b.gross_salary])
        expect(recu, `${role} reçoit ${montant}`).not.toMatch(formes(montant));
    await ecran.context().close();
  }
});

test('[P11] serveur coupé, session expirée, deux onglets : aucun faux succès, aucun double geste', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  await amenerMois(AVRIL, 'Validee direction');
  const paie = await ouvrir(browser, RH, 'paie', page(AVRIL));
  const second = await paie.context().newPage();
  await second.goto(RH + page(AVRIL));

  await paie.route('**/api/paie/geste', (r) => r.abort());
  await confirmer(paie, 'issue', /^Émettre/);
  await expect(paie.getByRole('alert').filter({ hasText: 'a pu partir' })).toBeVisible();
  expect((await mois(AVRIL)).status).toBe('Validee direction');

  // Le front n'a pas eu la réponse du serveur : l'écran ne dit pas que rien n'est fait.
  await paie.unroute('**/api/paie/geste');
  await paie.route('**/api/paie/geste', (r) =>
    r.fulfill({ status: 502, json: { error: 'Le serveur n’a pas confirmé', recharger: true } }),
  );
  await paie
    .getByRole('dialog')
    .getByRole('button', { name: /^Émettre/ })
    .click();
  await expect(paie.getByRole('button', { name: 'Recharger la page' })).toBeVisible();

  await paie.unroute('**/api/paie/geste');
  const biscuits = await paie.context().cookies();
  await paie.context().clearCookies();
  await paie
    .getByRole('dialog')
    .getByRole('button', { name: /^Émettre/ })
    .click();
  await expect(paie.getByRole('alert').filter({ hasText: 'session a expiré' })).toBeVisible();
  expect((await mois(AVRIL)).status).toBe('Validee direction');

  await paie.context().addCookies(biscuits);
  await paie
    .getByRole('dialog')
    .getByRole('button', { name: /^Émettre/ })
    .click();
  await statut(AVRIL, 'Generee');
  await confirmer(second, 'issue', /^Émettre/);
  await attendreRefus(second, /a changé pendant que vous le lisiez/);
  await expect(second.getByRole('button', { name: 'Recharger la page' })).toBeVisible();
});

/** La même campagne, ramenée au même statut, mais générée de nouveau : la page ouverte avant ne le sait pas. */
async function refaire(campagne: string, etapes: [Compte, string, Record<string, unknown>][]): Promise<void> {
  for (const [compte, methode, corps] of etapes) {
    const base = await Base.ouvrir(compte);
    await base.appeler(`benin_hr.api.payroll_cycle.${methode}`, { payroll_run: campagne, ...corps });
    await base.fermer();
  }
}
const RENVOI: [Compte, string, Record<string, unknown>] = ['finance', 'return_cycle', { reason: 'Parcours' }];
const GENERER: [Compte, string, Record<string, unknown>] = ['paie', 'generate_slips', {}];
const FINANCE: [Compte, string, Record<string, unknown>] = ['finance', 'validate_cycle', { step: 'finance' }];
const DIRECTION: [Compte, string, Record<string, unknown>] = ['direction', 'validate_cycle', { step: 'direction' }];

for (const [geste, compte, etat, bouton, etapes] of [
  ['validate_finance', 'finance', 'Preparation', /^Valider pour la finance/, [GENERER]],
  ['validate_direction', 'direction', 'Validee finance', /^Valider pour la direction/, [RENVOI, GENERER, FINANCE]],
  ['issue', 'paie', 'Validee direction', /^Émettre/, [RENVOI, GENERER, FINANCE, DIRECTION]],
  ['cancel', 'paie', 'Validee direction', /^Annuler ce mois/, [RENVOI, GENERER, FINANCE, DIRECTION]],
] as [string, Compte, string, RegExp, [Compte, string, Record<string, unknown>][]][])
  test(`[P11] « ${geste} » : un mois généré de nouveau depuis la lecture ne se décide pas sans être relu`, async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const campagne = await amenerMois(AVRIL, etat);
    const ecran = await ouvrir(browser, RH, compte, page(AVRIL));
    await refaire(campagne, etapes);
    await confirmer(ecran, geste, bouton);
    await attendreRefus(ecran, /Ce mois a changé pendant que vous le lisiez/);
    expect(await mois(AVRIL)).toMatchObject({ payroll_run: campagne, status: etat });

    // Relu, il se décide.
    await ecran.getByRole('button', { name: 'Recharger la page' }).click();
    await ecran.waitForLoadState();
    await confirmer(ecran, geste, bouton);
    await expect.poll(async () => (await mois(AVRIL)).status, { timeout: 15_000 }).not.toBe(etat);
  });

test('[P11] une page d’erreur à la place de la réponse n’est pas une session expirée', async ({ browser }) => {
  await amenerMois(AVRIL, 'Validee direction');
  const paie = await ouvrir(browser, RH, 'paie', page(AVRIL));
  const panne = (r: Route) => r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' });
  await paie.route('**/api/paie/{geste,ecarts*}', panne);
  await confirmer(paie, 'issue', /^Émettre/);
  await attendreRefus(paie, /la demande a pu passer/);
  await expect(paie.getByRole('button', { name: 'Recharger la page' })).toBeVisible();
  await expect(paie.getByText('session a expiré')).toHaveCount(0);
  await paie.keyboard.press('Escape');
  await paie.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await attendreRefus(paie, /Pas de réponse du serveur/);
});

test('[P07] un mois annulé le dit, et l’administrateur ne reçoit pas de lien qui lui serait refusé', async ({
  browser,
}) => {
  await amenerMois(AVRIL, 'Preparation');
  const admin = await ouvrir(browser, RH, 'admin', page(AVRIL));
  await expect(admin.getByRole('heading', { name: 'avril 2027' })).toBeVisible();
  await expect(admin.getByRole('link', { name: /Contrôler ce mois/ })).toHaveCount(0);
  await libererMois(AVRIL);
  await admin.reload();
  await expect(admin.locator('[data-mois-paie]')).toContainText(
    'a été annulée. La paie peut ouvrir ce mois de nouveau',
  );
  const finance = await ouvrir(browser, RH, 'finance', '/validation?mois=2027-04');
  await expect(finance.getByText('Paie annulée : avril 2027')).toBeVisible();
});
