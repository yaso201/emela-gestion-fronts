/* La scolarité au guichet. Chaque geste se relit en base, par une session à part. Données : banc/donnees.py, « ETU-RFG-… ».
   Les parcours se suivent et partagent la caisse du jour : ils partent de données neuves. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';
import type { Compte } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const LIRE = 'university_finance.api.scolarite_lecture';
/** Chaque page, et ce qu'on doit y lire : une page cassée n'a pas de bouton non plus. */
const LUES: Record<string, RegExp> = {
  '/scolarite': /Matricule, nom ou téléphone/,
  '/scolarite/etudiant?matricule=ETU-RFG-01': /Scolarité 2026-2027/,
  '/scolarite/caisse': /Restées ouvertes/,
  '/scolarite/a-traiter': /Candidat Rf-g/,
  '/scolarite/retards': /Fifa Rf-g Essai/,
  '/scolarite/grille': /600.000.F/,
  '/scolarite/mauvais-prix?annee=2026-2027': /prix/,
  '/scolarite/banque': /À porter : espèces/,
  '/scolarite/reprise': /Prosper Rf-g Repris/,
  '/scolarite/inscrits': /La liste du campus, en fichier CSV/,
};
const PAGES = Object.keys(LUES);
const compteDe = (rang: string) => `/scolarite/etudiant?matricule=ETU-RFG-${rang}`;
const nombre = (texte: string | null): number => Number((texte ?? '').replace(/[^\d-]/g, ''));

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

const SCOLARITE = ['Scolarite', 'Scolarité 2026-2027'] as const;
const DROITS = ["Droits d'inscription", 'Droits d’inscription 2026-2027'] as const;
type Sorte = typeof SCOLARITE | typeof DROITS;
const scolarite = async (rang: string, [categorie]: Sorte = SCOLARITE): Promise<any> => {
  const { fees } = await base.lire(`${LIRE}.read_account`, { student_id: `ETU-RFG-${rang}` });
  return fees.find((f: any) => f.fee_category === categorie && f.financial_status !== 'ANN');
};
const bloc = (page: Page, [, titre]: Sorte = SCOLARITE) =>
  page.locator('section[data-frais]').filter({ hasText: titre });

/** Dû = payé + reste, et les échéances font le dû : à l'écran, puis en base, au franc près. */
async function egalites(page: Page, rang: string, sorte: Sorte = SCOLARITE): Promise<void> {
  const b = bloc(page, sorte);
  const [du, paye, reste] = await Promise.all(
    ['du', 'paye', 'reste'].map(async (s) => nombre(await b.locator(`[data-somme="${s}"]`).textContent())),
  );
  const parts = await b.locator('[data-echeance] .combien').allTextContents();
  expect(du).toBe(paye + reste);
  expect(parts.map(nombre).reduce((a, n) => a + n, 0)).toBe(du);
  const f = await scolarite(rang, sorte);
  expect(f.instalments.reduce((a: number, e: any) => a + e.amount, 0)).toBe(f.grand_total);
  expect([f.grand_total, f.paid_amount, f.outstanding_amount]).toEqual([du, paye, reste]);
}

type Saisie = { montant: string; mode: string; piece?: string };
async function saisir(page: Page, { montant, mode, piece }: Saisie): Promise<void> {
  await page.waitForLoadState();
  await bloc(page)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  const tiroir = page.getByRole('dialog', { name: 'Encaisser' });
  await tiroir.getByLabel('Montant reçu, en francs').fill(montant);
  await tiroir.getByLabel(mode, { exact: true }).check();
  if (piece) await tiroir.locator('#v-piece').fill(piece);
  await tiroir.getByRole('button', { name: 'Relire avant d’encaisser' }).click();
}
const valider = (page: Page) =>
  page.getByRole('dialog', { name: 'Encaisser' }).getByRole('button', { name: /^Encaisser / });
async function encaisser(page: Page, saisie: Saisie): Promise<string> {
  const recu = page.locator('[data-recu]');
  const avant = (await recu.count()) ? await recu.getAttribute('data-recu') : null;
  await saisir(page, saisie);
  await valider(page).click();
  // Le reçu d'avant se voit encore tant que la page n'est pas revenue : on attend le sien.
  await expect(recu).toBeVisible();
  if (avant) await expect(recu).not.toHaveAttribute('data-recu', avant);
  return (await page.locator('[data-recu]').getAttribute('data-recu'))!;
}
async function mode(caissier: Page | string, nom: string, jour = ''): Promise<any> {
  const params: Record<string, string> = typeof caissier === 'string' ? { cashier: caissier } : {};
  if (jour) params.day = jour;
  const { modes } = await base.lire(`${LIRE}.read_cash_day`, params);
  return modes.find((m: any) => m.payment_mode === nom);
}
/** Une demande faite depuis la page, avec sa session, sans passer par un bouton. */
const demander = (page: Page, chemin: string, corps?: Record<string, unknown>) =>
  page.evaluate(
    async ([url, envoi]) => {
      const r = await fetch(
        url as string,
        envoi
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envoi) }
          : undefined,
      );
      return { status: r.status, url: r.url, texte: await r.text() };
    },
    [chemin, corps] as const,
  );
const texteRecu = async (page: Page, versement: string): Promise<string> => {
  const r = await demander(page, `/api/scolarite/recu?versement=${versement}`);
  expect(r.status).toBe(200);
  return r.texte;
};

test('[S05 S06] une journée de caisse, du premier versement à la clôture', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite');

  // Trouver l'étudiant, puis encaisser : l'écran redit qui, combien, comment.
  await page.getByLabel('Matricule, nom ou téléphone').fill('afi rf-g');
  await page.getByRole('button', { name: 'Chercher' }).click();
  await expect(page.getByRole('link', { name: /Ouvrir le compte : Afi/ })).toBeVisible();
  expect(page.url()).toBe(`${RH}/scolarite`); // ni nom ni téléphone dans l'adresse
  await page.getByLabel('Matricule, nom ou téléphone').fill('rf-g');
  await page.getByRole('button', { name: 'Chercher' }).click();
  await page.getByRole('button', { name: 'Page suivante' }).click();
  await expect(page.getByText(/Page 2 sur/)).toBeVisible();
  await page.getByLabel('Matricule, nom ou téléphone').fill('afi rf-g');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: /Ouvrir le compte : Afi/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Afi Rf-g Essai');
  await saisir(page, { montant: '200 000', mode: 'Espèces' });
  await expect(page.locator('[data-recap]')).toHaveText(
    /200.000.F\s*en espèces, de Afi Rf-g Essai, pour sa scolarité 2026-2027\./,
  );
  await expect(page.locator('[data-surplus]')).toBeHidden();
  await valider(page).click();
  await expect(page.locator('[data-recu]')).toContainText(/Reçu REC-/);
  await expect(page.locator('[data-recu]')).toContainText(/Il reste 400.000.F à payer/);
  await egalites(page, '01');
  const afi = await scolarite('01');
  expect(afi.payments.map((v: any) => [v.amount, v.payment_mode, v.payment_status])).toEqual([
    [200000, 'Especes', 'Confirmed'],
  ]);
  expect(afi.payments[0].reference).toMatch(/^ESP-\d{6}-[A-Z2-9]{8}$/);

  // Le reçu s'ouvre et s'imprime ; il ne charge rien de l'extérieur.
  const [recu] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('link', { name: 'Imprimer le reçu' }).click(),
  ]);
  await expect(recu.getByText('Afi Rf-g Essai (ETU-RFG-01)')).toBeVisible();
  await recu.close();
  expect(await texteRecu(page, afi.payments[0].name)).toMatch(
    /<script nonce="[\w-]{36}">addEventListener\('load', \(\) => print\(\)\)/,
  );

  // Un chèque, un mobile money, un virement.
  await page.goto(RH + compteDe('01'));
  await encaisser(page, { montant: '150000', mode: 'Chèque', piece: 'RFG-CHQ-1' });
  await egalites(page, '01');
  await page.goto(RH + compteDe('02'));
  await encaisser(page, { montant: '180000', mode: 'Mobile Money MTN', piece: 'RFG-MTN-1' });
  await encaisser(page, { montant: '100000', mode: 'Virement', piece: 'RFG-VIR-1' });
  await egalites(page, '02');

  // Un trop-versé : dit au caissier avant, dit pour l'étudiant après, écrit sur le reçu.
  await page.goto(RH + compteDe('03'));
  await saisir(page, { montant: '650 000', mode: 'Espèces' });
  await expect(page.locator('[data-surplus]')).toBeVisible();
  await valider(page).click();
  await expect(page.locator('[data-recu]')).toContainText(/50.000.F de plus que son dû : dites-lui/);
  await egalites(page, '03');
  const chabi = await scolarite('03');
  expect([chabi.outstanding_amount, chabi.credit_notes[0].credit_amount]).toEqual([0, 50000]);
  expect(await texteRecu(page, chabi.payments[0].name)).toContain('trop-versé');
  await expect(bloc(page).getByRole('button', { name: /^Encaisser/ })).toHaveCount(0);

  // Saisi deux fois : un collègue annule le second. Aucun billet ne sort, et la caisse tombe juste.
  await page.goto(RH + compteDe('02'));
  await encaisser(page, { montant: '70000', mode: 'Espèces' });
  await saisir(page, { montant: '70000', mode: 'Espèces' });
  await expect(page.locator('[data-pareil]')).toContainText(/même montant.*n’encaissez pas une seconde fois/);
  const premier = await page.locator('[data-recu]').getAttribute('data-recu');
  await valider(page).click();
  await expect(page.locator('[data-recu]')).not.toHaveAttribute('data-recu', premier!);
  const double = (await page.locator('[data-recu]').getAttribute('data-recu'))!;
  const mien = page.locator(`[data-versement="${double}"]`);
  await expect(mien.getByRole('button', { name: /^Annuler/ })).toHaveCount(0);
  await expect(mien).toContainText('un collègue peut l’annuler');
  const collegue = await ouvrir(browser, RH, 'compta2', compteDe('02'));
  await collegue
    .locator(`[data-versement="${double}"]`)
    .getByRole('button', { name: /^Annuler/ })
    .click();
  const tiroir = collegue.getByRole('dialog', { name: 'Annuler un versement' });
  const autreChef = await ouvrir(browser, RH, 'chefcompta', compteDe('02')); // la même page, avant l'annulation
  await expect(tiroir.getByText('Il est revenu impayé')).toBeHidden(); // des espèces ne reviennent pas impayées
  await tiroir.getByLabel('Précisez').fill('Le bouton a été cliqué deux fois');
  await tiroir.getByRole('button', { name: 'Annuler le versement' }).click();
  await attendreRefus(collegue, /À choisir : ce qui s’est passé/);
  await tiroir.getByLabel(/Saisi par erreur, ou deux fois/).check();
  await tiroir.getByRole('button', { name: 'Annuler le versement' }).click();
  await expect(collegue.locator('[data-suite]')).toContainText(
    /aucun argent n’est à rendre.*dans la caisse de qui l’a reçu : que cette personne l’encaisse maintenant au bon endroit/,
  );
  await egalites(collegue, '02');
  const annule = (await scolarite('02')).payments.find((v: any) => v.name === double);
  expect([annule.payment_status, annule.is_unpaid]).toEqual(['Cancelled', 0]);
  expect(annule.cancellation_reason).toBe('Saisi par erreur ou deux fois : Le bouton a été cliqué deux fois');
  expect(await texteRecu(page, double)).toContain('ANNULÉ');

  // La page d'avant ne fait pas rendre l'argent une seconde fois : elle dit qui a annulé, et pourquoi.
  await autreChef
    .locator(`[data-versement="${double}"]`)
    .getByRole('button', { name: /^Annuler/ })
    .click();
  const sien = autreChef.getByRole('dialog', { name: 'Annuler un versement' });
  await sien.getByLabel(/L’étudiant reprend son argent/).check();
  await sien.getByLabel('Précisez').fill('Il le réclame');
  await sien.getByRole('button', { name: 'Annuler le versement' }).click();
  await attendreRefus(
    autreChef,
    /Déjà annulé par Rf-g Comptable Deux : « Saisi par erreur.*Ne rendez rien sans lui parler/,
  );

  // Un chèque revient impayé.
  await collegue.goto(RH + compteDe('01'));
  await collegue
    .locator('[data-versement]')
    .filter({ hasText: 'RFG-CHQ-1' })
    .getByRole('button', { name: /^Annuler/ })
    .click();
  await expect(tiroir.getByText('L’étudiant reprend son argent')).toBeHidden(); // un chèque se rend, pas des billets
  await expect(tiroir.getByText('L’étudiant reprend son chèque')).toBeVisible();
  await tiroir.getByLabel(/Il est revenu impayé/).check();
  await tiroir.getByLabel('Précisez').fill('Sans provision');
  await tiroir.getByRole('button', { name: 'Annuler le versement' }).click();
  await expect(collegue.locator('[data-suite]')).toContainText('revenu impayé');
  await egalites(collegue, '01');
  expect((await scolarite('01')).payments.find((v: any) => v.reference === 'RFG-CHQ-1').is_unpaid).toBe(1);

  // La caisse : 200 000 + 650 000 + 70 000 en espèces. L'attendu se tait jusqu'au compte ; l'écart s'explique.
  await page.goto(`${RH}/scolarite/caisse`);
  const especes = page.locator('[data-mode="Especes"]');
  await expect(especes).toContainText('Comptez d’abord ce que vous avez');
  await expect(especes).not.toContainText(/920.000/);
  await especes.getByRole('button', { name: /^Compter/ }).click();
  const compter = page.getByRole('dialog', { name: 'Compter ma caisse' });
  await compter.getByLabel('Ce que vous comptez, en francs').fill('919 500');
  await compter.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(page.locator('[data-suite]')).toContainText(
    /Écart de -500.F : 920.000.F attendus.*sans lui, la caisse ne se clôt pas/,
  );
  await expect(especes.locator('[data-somme="ecart"]')).toHaveText(/-500.F/);
  await expect(especes.getByRole('button', { name: /^Clore/ })).toHaveCount(0);
  await especes.getByRole('button', { name: /^Recompter/ }).click();
  await expect(compter.getByLabel(/pourquoi/)).toHaveValue('');
  await compter.getByLabel('Ce que vous comptez, en francs').fill('919500');
  await compter.getByLabel(/pourquoi/).fill('Une pièce de 500 F rendue en trop');
  await compter.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(page.locator('[data-suite]')).toContainText('Son motif est noté');
  expect((await mode(page, 'Especes')).closing).toMatchObject({
    counted_amount: 919500,
    difference: -500,
    status: 'Ouvert',
  });

  // Le mobile money se compte et se clôt pareil. Un virement n'est dans aucune caisse.
  const mtn = page.locator('[data-mode="Mobile Money MTN"]');
  await mtn.getByRole('button', { name: /^Compter/ }).click();
  await compter.getByLabel('Ce que vous comptez, en francs').fill('180000');
  await compter.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(page.locator('[data-suite]')).toContainText('Le compte est juste');
  expect(await mode(page, 'Virement')).toBeUndefined();

  // Un collègue la clôt. Plus rien n'y entre ensuite : ni d'une page ouverte avant, ni d'une neuve, qui le dit.
  const avant = await ouvrir(browser, RH, 'compta', compteDe('04'));
  await collegue.goto(`${RH}/scolarite/caisse`);
  await collegue.getByRole('link', { name: /^Voir la caisse de Rf-g Comptable$/ }).click();
  await collegue
    .locator('[data-mode="Especes"]')
    .getByRole('button', { name: /^Clore/ })
    .click();
  const clore = collegue.getByRole('dialog', { name: 'Clore la caisse d’un collègue' });
  await expect(clore).toContainText(/920.000.F/);
  await expect(clore).toContainText('Une pièce de 500 F rendue en trop');
  // 5 000 F deux soirs, 500 ce soir : chaque motif passe seul, leur somme se lit avant de clore.
  await expect(clore).toContainText(/Ses écarts sur 30 jours : 3. Il manquait 10.500.F/);
  await expect(clore).toContainText('Vous avez vu l’argent');
  await clore.getByRole('button', { name: 'Clore la caisse' }).click();
  await expect(collegue.locator('[data-mode="Especes"]')).toContainText('Close par Rf-g Comptable Deux');
  expect((await mode(page, 'Especes')).closing.status).toBe('Clos');
  await collegue
    .locator('[data-mode="Mobile Money MTN"]')
    .getByRole('button', { name: /^Clore/ })
    .click();
  await expect(clore).toContainText('Vous avez vu chaque transaction sur le téléphone ou le relevé');
  await expect(clore.getByText('Vous avez vu l’argent')).toBeHidden();
  await clore.getByRole('button', { name: 'Clore la caisse' }).click();
  await expect(collegue.locator('[data-mode="Mobile Money MTN"]')).toContainText('Close par');
  expect((await mode(page, 'Mobile Money MTN')).closing).toMatchObject({ status: 'Clos', difference: 0 });
  await saisir(avant, { montant: '1000', mode: 'Espèces' });
  await valider(avant).click();
  await attendreRefus(
    avant,
    /close.*Rien n’est enregistré.*Rendez l’argent, ou remettez-le à un collègue contre son reçu/,
  );
  expect((await scolarite('04')).payments).toEqual([]);
  await page.goto(RH + compteDe('04'));
  await expect(page.locator('[data-closes]')).toContainText(
    /Votre caisse du jour est close : espèces.*mobile money mtn/i,
  );
  await bloc(page)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await expect(page.getByLabel('Chèque', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Espèces', { exact: true })).toHaveCount(0);
});

test('un versement d’un autre jour, rendu aujourd’hui : la caisse se compte en moins', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await ouvrir(browser, RH, 'compta', compteDe('13'));
  const ligne = page.locator('[data-versement]').filter({ hasText: /80.000.F/ });
  await ligne.getByRole('button', { name: /^Annuler/ }).click();
  const tiroir = page.getByRole('dialog', { name: 'Annuler un versement' });
  await tiroir.getByLabel(/L’étudiant reprend son argent/).check();
  await tiroir.getByLabel('Précisez').fill('Il quitte l’école');
  await tiroir.getByRole('button', { name: 'Annuler le versement' }).click();
  await expect(page.locator('[data-suite]')).toContainText(/la personne qui l’a encaissé : c’est elle qui le rend/);
  await egalites(page, '13');

  // Rien d'autre n'est entré ce jour-là chez elle : il en est sorti 80 000.
  const chef = await ouvrir(browser, RH, 'chefcompta', '/scolarite/caisse');
  const especes = chef.locator('[data-mode="Especes"]');
  await expect(especes.locator('[data-en-moins]')).toContainText('avec un signe moins');
  await especes.getByRole('button', { name: /^Compter/ }).click();
  await chef.locator('.rh-drawer.is-open').getByLabel('Ce que vous comptez, en francs').fill('- 80 000');
  await chef.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(chef.locator('[data-suite]')).toContainText('Le compte est juste');
  expect(await mode('rf-g-chefcompta@exemple.test', 'Especes')).toMatchObject({
    expected: -80000,
    closing: { counted_amount: -80000, difference: 0 },
  });
  // Un versement, lui, ne se saisit jamais en moins.
  await chef.goto(RH + compteDe('13'));
  const f = await scolarite('13');
  const corps = { frais: f.name, montant: '-5000', mode: 'Especes', reference: 'x' };
  expect(await forcer(chef, { geste: 'encaisser', ...corps })).toMatchObject({ status: 400 });
});

test('un double clic, une réponse perdue, deux caissiers : un seul versement', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await ouvrir(browser, RH, 'compta2', compteDe('04'));
  // Double clic.
  await saisir(page, { montant: '10000', mode: 'Espèces' });
  await valider(page).dblclick();
  await expect(page.locator('[data-recu]')).toBeVisible();
  expect((await scolarite('04')).payments).toHaveLength(1);

  // La réponse se perd, le serveur a tout fait : la page le retrouve, et montre son reçu.
  await page.route('**/api/scolarite/geste', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await saisir(page, { montant: '20000', mode: 'Mobile Money Moov', piece: 'RFG-MOOV-1' });
  await valider(page).click();
  await attendreRefus(page, /Pas de réponse du serveur/);
  await page.unroute('**/api/scolarite/geste');
  // Dans le doute, on renvoie la même chose, ou rien : le montant et la pièce ne se changent plus.
  await expect(page.getByRole('button', { name: 'Corriger', exact: true })).toBeHidden();
  await valider(page).click();
  await expect(page.locator('[data-recu]')).toContainText(/20.000.F/);
  expect((await scolarite('04')).payments).toHaveLength(2);
  await expect(page.locator('[data-attente]:visible')).toHaveCount(0);

  await page.route('**/api/scolarite/geste', async (route) => {
    await route.fetch();
    await route.fulfill({ status: 502, contentType: 'text/html', body: 'panne' });
  });
  await saisir(page, { montant: '30000', mode: 'Espèces' });
  await valider(page).click();
  await attendreRefus(page, /n’a pas confirmé/);
  await page.unroute('**/api/scolarite/geste');
  await page.goto(RH + compteDe('04'));
  await expect(page.locator('[data-recu]')).toContainText(/30.000.F/);
  expect((await scolarite('04')).payments).toHaveLength(3);

  // La demande n'est jamais partie : la page le dit, et la reprise garde montant, mode et référence.
  await page.route('**/api/scolarite/geste', (route) => route.abort());
  await saisir(page, { montant: '40 000', mode: 'Espèces' });
  const reference = await page.locator('[name="reference"]').inputValue();
  await valider(page).click();
  await attendreRefus(page, /Pas de réponse/);
  await page.unroute('**/api/scolarite/geste');
  await page.goto(RH + compteDe('04'));
  await expect(bloc(page).locator('[data-attente]')).toContainText(/40.000.F n’est pas enregistré/);
  // Un autre se connecte sur ce poste : il lit le doute, sans pouvoir le reprendre à son compte.
  const [moi, lui] = [await page.context().cookies(), await ouvrir(browser, RH, 'compta', '/')];
  await page.context().addCookies(await lui.context().cookies());
  await page.goto(RH + compteDe('04'));
  await expect(bloc(page).locator('[data-attente-autre]')).toContainText(
    /40.000.F\s+ici[\s\S]*c’est elle qui a\s+l’argent/,
  );
  await expect(bloc(page).locator('[data-attente]')).toBeHidden();
  await page.context().clearCookies();
  await page.context().addCookies(moi);
  await page.goto(RH + compteDe('04'));
  await expect(bloc(page).locator('[data-attente-autre]')).toBeHidden();
  await bloc(page)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await expect(page.getByLabel('Montant reçu, en francs')).toHaveValue('40 000');
  await page.getByRole('button', { name: 'Relire avant d’encaisser' }).click();
  await valider(page).click();
  await expect(page.locator('[data-recu]')).toBeVisible();
  const { payments } = await scolarite('04');
  expect(payments).toHaveLength(4);
  expect(payments.filter((v: any) => v.reference === reference)).toHaveLength(1);

  // Deux caissiers, la même pièce, au même instant.
  const [un, deux] = [
    await ouvrir(browser, RH, 'compta', compteDe('05')),
    await ouvrir(browser, RH, 'compta2', compteDe('05')),
  ];
  for (const p of [un, deux]) await saisir(p, { montant: '60000', mode: 'Chèque', piece: 'RFG-CHQ-5' });
  await Promise.all([valider(un).click(), valider(deux).click()]);
  await expect.poll(async () => (await scolarite('05')).payments.length).toBe(1);
  await un.waitForTimeout(1500);
  expect((await scolarite('05')).payments).toHaveLength(1);

  // Un autre se connecte sur le même poste : l'argent n'entre pas dans sa caisse à lui.
  const poste = await ouvrir(browser, RH, 'compta', compteDe('05'));
  await saisir(poste, { montant: '3000', mode: 'Virement', piece: 'RFG-VIR-3' });
  await poste.context().clearCookies();
  await poste.context().addCookies(await deux.context().cookies());
  await valider(poste).click();
  await attendreRefus(poste, /Un autre compte s’est connecté sur ce poste/);
  expect((await scolarite('05')).payments).toHaveLength(1);

  // Une page restée ouverte : le compte a bougé, rien ne part.
  const vieille = await ouvrir(browser, RH, 'compta', compteDe('05'));
  await deux.goto(RH + compteDe('05'));
  await encaisser(deux, { montant: '5000', mode: 'Espèces' });
  await saisir(vieille, { montant: '7000', mode: 'Virement', piece: 'RFG-VIR-5' });
  await valider(vieille).click();
  await attendreRefus(vieille, /a changé pendant que vous le lisiez. Rien n’est parti/);
  expect((await scolarite('05')).payments).toHaveLength(2);
});

/** Le prix de la grille, tel que la page l'aurait lu pour ce frais. */
const prixDe = async (rang: string): Promise<Record<string, string>> => {
  const { name } = await scolarite(rang);
  const fee_names = JSON.stringify([name]);
  const { rows } = await base.lire(`${LIRE}.list_mispriced_fees`, { academic_year: '2026-2027', fee_names });
  return { [name]: String(rows[0]?.grid_price) };
};
const forcer = async (page: Page, corps: Record<string, unknown>) => {
  const r = await demander(page, '/api/scolarite/geste', corps);
  return { status: r.status, dit: JSON.parse(r.texte).error as string };
};

test('un caissier ne clôt pas sa caisse, n’annule pas le sien, ne change pas un prix', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'compta2', compteDe('04'));
  const sien = (await scolarite('04')).payments[0];
  await expect(page.getByRole('button', { name: /^Annuler le versement/ })).toHaveCount(0);
  const annuler = {
    geste: 'annuler_versement',
    versement: sien.name,
    matricule: 'ETU-RFG-04',
    cause: 'erreur',
    motif: 'essai',
  };
  expect(await forcer(page, annuler)).toMatchObject({ status: 403 });

  await page.goto(`${RH}/scolarite/caisse`);
  const especes = page.locator('[data-mode="Especes"]');
  await especes.getByRole('button', { name: /^Compter/ }).click();
  await page.locator('.rh-drawer.is-open').getByLabel('Ce que vous comptez, en francs').fill('85000');
  await page.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(page.locator('[data-suite]')).toContainText('Le compte est juste');
  await expect(especes.getByRole('button', { name: /^Clore/ })).toHaveCount(0);
  await expect(especes).toContainText('un collègue la clôt');
  const autre = await Base.ouvrir('compta2');
  const { modes } = await autre.lire(`${LIRE}.read_cash_day`);
  const arrete = modes.find((m: any) => m.payment_mode === 'Especes').closing.name;
  expect(await forcer(page, { geste: 'clore', arrete })).toMatchObject({
    status: 403,
    dit: expect.stringContaining('sa propre caisse'),
  });
  expect(
    (await autre.lire(`${LIRE}.read_cash_day`)).modes.find((m: any) => m.payment_mode === 'Especes').closing.status,
  ).toBe('Ouvert');
  await autre.fermer();

  await page.goto(`${RH}/scolarite/grille`);
  await expect(page.locator('[data-tarif]').filter({ hasText: 'Licence d’essai' })).toContainText(/600.000.F/);
  await expect(page.locator('main button[data-ouvre]')).toHaveCount(0);
  const { rows } = await base.lire(`${LIRE}.list_tariffs`);
  const t = rows[0];
  for (const corps of [
    {
      geste: 'corriger_tarif',
      tarif: t.name,
      lu: t.modified,
      debut: t.effective_from,
      scolarite: '1',
      droits: '1',
      vu: true,
    },
    { geste: 'retirer_tarif', tarif: t.name, lu: t.modified },
    { geste: 'activer_tarif', tarif: t.name, lu: t.modified },
    { geste: 'ajouter_tarif', programme: 'RFG', annee: '2027-2028', debut: '2027-09-01', scolarite: '1', droits: '1' },
    { geste: 'preremplir', annee: '2027-2028', debut: '2027-09-01' },
    {
      geste: 'refacturer',
      annee: '2026-2027',
      liste: [(await scolarite('07')).name],
      prix: await prixDe('07'),
      motif: 'essai',
    },
  ])
    expect(await forcer(page, corps), corps.geste).toMatchObject({
      status: 403,
      dit: 'Ce geste revient au responsable de la finance.',
    });
  const apres = await base.lire(`${LIRE}.list_tariffs`);
  expect([apres.count, apres.rows[0].tuition_fee]).toEqual([rows.length, 600000]);
});

test('la direction lit tout et n’écrit rien ; les autres n’entrent pas, et aucun nom ne leur arrive', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const direction = await ouvrir(browser, RH, 'direction', '/scolarite');
  for (const chemin of PAGES) {
    await direction.goto(RH + chemin);
    await expect(direction.locator('main'), chemin).toContainText(LUES[chemin]);
    expect(new URL(direction.url()).pathname).toBe(chemin.split('?')[0]);
    await expect(direction.locator('main [data-ouvre], main [data-refaire], main [data-choisi]'), chemin).toHaveCount(
      0,
    );
  }
  await direction.goto(`${RH}/scolarite`);
  await direction.getByLabel('Matricule, nom ou téléphone').fill('ETU-RFG-01');
  await direction.keyboard.press('Enter');
  await expect(direction.locator('[data-etudiant="ETU-RFG-01"]')).toContainText('Afi Rf-g Essai');
  await direction.goto(`${RH}/scolarite/caisse?caissier=rf-g-compta@exemple.test`);
  await expect(direction.locator('[data-ecarts]')).toContainText(/Il manquait/);
  await direction.goto(RH + compteDe('01'));
  await expect(bloc(direction).locator('[data-somme="reste"]')).toHaveText(/400.000.F/);
  const { name } = await scolarite('01');
  expect(
    await forcer(direction, { geste: 'encaisser', frais: name, montant: '1', mode: 'Especes', reference: 'x' }),
  ).toMatchObject({
    status: 403,
  });
  // Sans la page non plus : c'est le serveur qui refuse.
  const seule = await Base.ouvrir('direction');
  const GUICHET = 'university_finance.api.cash_desk';
  const versement = (await scolarite('01')).payments[0].name;
  for (const [methode, corps] of [
    [`${GUICHET}.record_payment`, { fee_name: name, amount: 1, payment_mode: 'Especes', reference: 'x' }],
    [`${GUICHET}.cancel_payment`, { payment_name: versement, reason: 'essai' }],
    [`${GUICHET}.count_cash`, { payment_mode: 'Especes', counted_amount: 1 }],
    ['university_finance.api.student_fees.rebill_fees', { fee_names: [name], reason: 'essai' }],
    ['university_finance.api.accounting_bridge.replay_failed_entries', {}],
  ] as const)
    expect(await seule.essayer(methode, corps), methode).toBe(403);
  await seule.fermer();

  for (const compte of ['salarie', 'rh', 'responsable', 'paie', 'admin'] as Compte[]) {
    const page = await ouvrir(browser, RH, compte, '/');
    await expect(page.locator('nav a[href^="/scolarite"]'), compte).toHaveCount(0);
    for (const chemin of [
      ...PAGES,
      '/api/scolarite/recu?versement=SFPAY-2026-00001',
      '/scolarite/etudiant/?matricule=ETU-RFG-01',
    ]) {
      const r = await demander(page, chemin);
      expect(r.url.includes('/acces-refuse') || r.status === 403, `${compte} ${chemin}`).toBeTruthy();
      expect(r.texte, `${compte} ${chemin}`).not.toMatch(/Rf-g Essai|ETU-RFG/);
    }
    const cherche = await page.evaluate(async () => {
      const r = await fetch('/scolarite', { method: 'POST', body: new URLSearchParams({ q: 'Rf-g' }) });
      return r.text();
    });
    expect(cherche, `${compte} cherche`).not.toMatch(/Rf-g Essai|ETU-RFG/);
    expect((await forcer(page, { geste: 'rejouer_ecritures' })).status, compte).toBe(403);
    await page.context().close();
  }
});

/** Nos lignes d'« À traiter » : un banc peut en porter d'autres. */
const tache = (page: Page, sorte: string) => page.locator(`[data-tache="${sorte}"]`).filter({ hasText: /rf-g/i });

test('à traiter : chaque ligne dit quoi faire, et son geste la règle', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite/a-traiter');
  const ligne = (sorte: string, ou = page) => tache(ou, sorte);
  await expect(ligne('ecriture')).toContainText('Le compte de caisse était fermé.');
  await ligne('ecriture').getByRole('button').click();
  await page
    .getByRole('dialog', { name: 'Repasser une écriture' })
    .getByRole('button', { name: 'Repasser l’écriture' })
    .click();
  await expect(ligne('ecriture')).toHaveCount(0);

  // Rattacher : on lit le nom avant. Un autre matricule redemande.
  await ligne('non_impute').getByRole('button').click();
  const rattacher = page.getByRole('dialog', { name: 'Rattacher à un étudiant' });
  const envoyer = rattacher.getByRole('button', { name: 'Rattacher le paiement' });
  await rattacher.getByLabel('Son matricule').fill('ETU-RFG-07');
  await envoyer.click();
  await attendreRefus(page, /Étudiant ETU-RFG-07, nom inconnu/);
  await rattacher.getByLabel('C’est bien cette personne.').check();
  await rattacher.getByLabel('Son matricule').fill('ETU-RFG-13'); // déjà payés : la somme entière irait en avoir
  await envoyer.click();
  await attendreRefus(page, /irait à Lidia Rf-g Essai.*déjà payés : toute la somme sera gardée à son compte/);
  await rattacher.getByLabel('Son matricule').fill('ETU-RFG-10');
  await expect(rattacher.getByLabel('C’est bien cette personne.')).toBeHidden();
  await envoyer.click();
  await attendreRefus(page, /irait à Ismael Rf-g Essai/);
  await rattacher.getByLabel('C’est bien cette personne.').check();
  await rattacher.getByLabel(/L’année/).fill('2026-2027'); // une autre année, d'autres droits : on relit
  await expect(rattacher.getByLabel('C’est bien cette personne.')).toBeHidden();
  await envoyer.click();
  await attendreRefus(page, /irait à Ismael Rf-g Essai/);
  await rattacher.getByLabel('C’est bien cette personne.').check();
  await envoyer.click();
  await expect(ligne('non_impute')).toHaveCount(0);
  expect((await scolarite('10', DROITS)).outstanding_amount).toBe(0);
  // Il vient de l'admission : un collègue ne l'annule pas ici, il reviendrait « à rattacher » comme s'il était encore là.
  const collegue = await ouvrir(browser, RH, 'compta2', compteDe('10'));
  await egalites(collegue, '10', DROITS);
  await expect(bloc(collegue, DROITS)).toContainText('il s’annule sur le dossier du candidat');
  await expect(bloc(collegue, DROITS).getByRole('button', { name: /^Annuler/ })).toHaveCount(0);

  // L'acompte retrouvé au relevé.
  await ligne('acompte').getByRole('button').click();
  await page.getByLabel('La pièce qui le prouve').fill('RELEVE-12');
  await page.getByRole('button', { name: 'Noter la pièce' }).click();
  await expect(ligne('acompte')).toHaveCount(0);

  // Un virement écrit au guichet, que la banque n'a jamais montré : qui, quand, quel numéro. Une autre personne le voit au relevé.
  const jamaisVu = (ou = page) => ligne('banque', ou).filter({ hasText: 'RFG-VIR-JAMAIS-VU' }); // un autre jeu d'essai a les siens, dès le lendemain
  await expect(jamaisVu()).toContainText(
    /Rf-g Chef comptable l’a écrit au guichet il y a \d+ jours?, n° RFG-VIR-JAMAIS-VU/,
  );
  const auteur = await ouvrir(browser, RH, 'chefcompta', '/scolarite/a-traiter');
  await expect(jamaisVu(auteur)).toContainText('C’est vous qui l’avez écrit');
  await expect(jamaisVu(auteur).getByRole('button')).toHaveCount(0);
  await jamaisVu().getByRole('button').click();
  const vu = page.getByRole('dialog', { name: 'Vu au relevé' });
  await expect(vu).toContainText(/25.000.F, n° RFG-VIR-JAMAIS-VU/);
  await vu.getByRole('button', { name: 'Je l’ai vu' }).click();
  await attendreRefus(page, /À remplir : Où l’avez-vous lu/);
  await vu.getByLabel('Où l’avez-vous lu ?').fill('Relevé du 30/12, ligne 4');
  await vu.getByRole('button', { name: 'Je l’ai vu' }).click();
  await expect(jamaisVu()).toHaveCount(0);

  // Pas le bon étudiant : un responsable le détache ; il revient « à rattacher », et rien ne se rend.
  await auteur.goto(RH + compteDe('10'));
  await bloc(auteur, DROITS)
    .getByRole('button', { name: /^Ce n’est pas le bon étudiant/ })
    .click();
  const detacher = auteur.getByRole('dialog', { name: 'Ce n’est pas le bon étudiant' });
  await expect(detacher).toContainText('ne rendez rien');
  await detacher.getByLabel('Comment le savez-vous ?').fill('Le candidat est un autre');
  await detacher.getByRole('button', { name: 'Détacher ce paiement' }).click();
  await expect(auteur.locator('[data-suite]')).toContainText('l’argent est toujours à l’admission');
  expect((await scolarite('10', DROITS)).outstanding_amount).toBe(50000);
  await auteur.getByRole('link', { name: /Le rattacher maintenant/ }).click();
  await expect(ligne('non_impute', auteur)).toHaveCount(1);

  // L'inscription refusée le reste tant que la grille est vide : rien ne se dit fait.
  await expect(ligne('inscription')).not.toContainText('C7 (');
  await ligne('inscription').getByRole('button').click();
  await page
    .getByRole('dialog', { name: 'Rejouer une inscription' })
    .getByRole('button', { name: 'Rejouer la demande' })
    .click();
  await attendreRefus(page, /aucun tarif en vigueur/);
});

test('[S01] la grille : ajouter, activer, corriger, puis refaire les frais au nouveau prix', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'rolechef', '/scolarite/grille');
  await page.getByRole('button', { name: 'Ajouter un prix : Rf-g Licence sans prix' }).click();
  const ajouter = page.getByRole('dialog', { name: 'Ajouter un prix' });
  await ajouter.getByLabel('Droits d’inscription, en francs').fill('30 000');
  await ajouter.getByLabel('Scolarité de l’année, en francs').fill('450 000');
  await ajouter.getByLabel('À partir du').fill('2026-09-01');
  await ajouter.getByLabel('Ce programme n’a pas de droits d’inscription').check();
  await ajouter.getByRole('button', { name: 'Ajouter la ligne' }).click();
  await attendreRefus(page, /est coché, mais un montant est saisi/);
  await ajouter.getByLabel('Ce programme n’a pas de droits d’inscription').uncheck();
  await ajouter.getByRole('button', { name: 'Ajouter la ligne' }).click();
  const neuve = page.locator('[data-tarif]').filter({ hasText: 'Rf-g Licence sans prix' });
  await expect(neuve).toContainText('À activer');
  await neuve.getByRole('button', { name: /^Activer/ }).click();
  await page.getByRole('dialog', { name: 'Activer un prix' }).getByRole('button', { name: 'Activer ce prix' }).click();
  await expect(neuve).toContainText('En vigueur');
  // Un programme qui a déjà son prix en reçoit un autre, pour un niveau.
  await neuve.getByRole('button', { name: /^Ajouter un autre prix/ }).click();
  await ajouter.getByLabel(/^Niveau/).fill('L2');
  await ajouter.getByLabel('Droits d’inscription, en francs').fill('30000');
  await ajouter.getByLabel('Scolarité de l’année, en francs').fill('470000');
  await ajouter.getByLabel('À partir du').fill('2026-09-01');
  await ajouter.getByRole('button', { name: 'Ajouter la ligne' }).click();
  await expect(neuve.filter({ hasText: 'sans prix, L2' })).toContainText('À activer');

  // L'inscription refusée passe, au prix d'aujourd'hui.
  await page.goto(`${RH}/scolarite/a-traiter`);
  await tache(page, 'inscription').getByRole('button').click();
  await page
    .getByRole('dialog', { name: 'Rejouer une inscription' })
    .getByRole('button', { name: 'Rejouer la demande' })
    .click();
  await expect(tache(page, 'inscription')).toHaveCount(0);
  expect((await scolarite('09')).grand_total).toBe(450000);

  // Corriger un prix ne touche aucun frais ; une fiche changée entre-temps ne s'écrase pas.
  await page.goto(`${RH}/scolarite/grille`);
  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/grille');
  const corriger = async (p: Page, somme: string) => {
    await p
      .locator('[data-tarif]')
      .filter({ hasText: 'Rf-g Licence d’essai' })
      .getByRole('button', { name: /^Corriger/ })
      .click();
    const tiroir = p.getByRole('dialog', { name: 'Corriger un prix' });
    await expect(tiroir.getByLabel('Droits d’inscription, en francs')).toHaveValue('50000');
    await tiroir.getByLabel('Scolarité de l’année, en francs').fill(somme);
    await tiroir.getByRole('button', { name: 'Corriger le prix' }).click();
    // Il sert déjà : un zéro oublié vaudrait aussitôt. L'ancien et le nouveau se relisent.
    await attendreRefus(p, /Scolarité : 6[05]0.000.F devient [\d\s]+F\. Tout de suite/);
    await tiroir.getByLabel('C’est bien le nouveau prix.').check();
    await tiroir.getByRole('button', { name: 'Corriger le prix' }).click();
  };
  await corriger(page, '650000');
  await expect(page.locator('[data-suite]')).toContainText('Les frais déjà facturés n’ont pas bougé');
  await corriger(autre, '1');
  await attendreRefus(autre, /Rien n’a été enregistré : rechargez/);
  expect((await scolarite('07')).grand_total).toBe(600000);

  // Une remise accordée ne suit pas un frais refait : la suite la nomme, avec l'étudiant et le chemin.
  const API = 'university_finance.api';
  await base.appeler(`${API}.fee_adjustments.request_adjustment`, {
    fee_name: (await scolarite('07')).name,
    kind: 'Remise',
    amount: 10000,
    reason: 'Essai',
    document: 'RFG-LETTRE-1',
    request_key: `rfg-${Date.now()}`,
  });

  // Les frais à l'ancien prix : celui qui a reçu de l'argent est bloqué, les autres se refont.
  await page.getByRole('link', { name: 'Frais à un autre prix' }).click();
  await expect(page.getByText(/Page 1 sur/)).toBeVisible();
  const { name } = await scolarite('07');
  const paye = page.locator('[data-frais-prix]').filter({ hasText: 'ETU-RFG-01' });
  await expect(paye).toContainText('Un versement est déjà confirmé');
  await expect(paye.getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Refaire les frais choisis' }).click();
  await attendreRefus(page, /Cochez d’abord/);
  await page.locator(`[data-choisi="${name}"]`).check();
  await page.getByRole('button', { name: 'Refaire les frais choisis' }).click();
  const refaire = page.getByRole('dialog', { name: 'Refaire au prix d’aujourd’hui' });
  await expect(refaire).toContainText('1 frais à refaire');
  await refaire.getByLabel('Pourquoi ?').fill('Prix corrigé');
  await refaire.getByRole('button', { name: 'Refaire ces frais' }).click();
  await expect(page.locator(`[data-frais-prix="${name}"]`)).toHaveCount(0);
  await expect(page.locator('[data-suite] a')).toHaveText(
    /ETU-RFG-07, SFEE-.*accorder de nouveau.*« Remise » de 10.000.F/,
  );
  await expect(page.locator('[data-suite] a')).toHaveAttribute('href', /matricule=ETU-RFG-07/);
  // Un prix que la page n'a pas montré ne part pas.
  const { name: autreFrais } = await scolarite('04');
  const vieux = {
    geste: 'refacturer',
    annee: '2026-2027',
    liste: [autreFrais],
    prix: { [autreFrais]: '1' },
    motif: 'essai',
  };
  expect(await forcer(page, vieux)).toMatchObject({ status: 400, dit: expect.stringContaining('Rien n’est refait') });
  expect((await scolarite('07')).grand_total).toBe(650000);
  await page.goto(RH + compteDe('07'));
  await egalites(page, '07');

  // De l'argent déjà reçu : un collègue annule, le frais se refait, et l'argent s'encaisse sur le nouveau.
  const collegue = await ouvrir(browser, RH, 'compta', compteDe('12'));
  await bloc(collegue)
    .getByRole('button', { name: /^Annuler/ })
    .click();
  const tiroir = collegue.getByRole('dialog', { name: 'Annuler un versement' });
  await tiroir.getByLabel(/Saisi par erreur, ou deux fois/).check();
  await tiroir.getByLabel('Précisez').fill('Le prix était faux');
  await tiroir.getByRole('button', { name: 'Annuler le versement' }).click();
  await expect(collegue.locator('[data-suite]')).toBeVisible();
  await page.goto(`${RH}/scolarite/mauvais-prix?annee=2026-2027`);
  await page.locator(`[data-choisi="${(await scolarite('12')).name}"]`).check();
  await page.getByRole('button', { name: 'Refaire les frais choisis' }).click();
  await refaire.getByLabel('Pourquoi ?').fill('Prix corrigé');
  await refaire.getByRole('button', { name: 'Refaire ces frais' }).click();
  await expect(page.locator('[data-suite]')).toContainText('l’encaisse maintenant sur le nouveau frais');
  const caissier = await ouvrir(browser, RH, 'compta2', compteDe('12'));
  await encaisser(caissier, { montant: '120000', mode: 'Espèces' });
  await egalites(caissier, '12');
  expect((await scolarite('12')).outstanding_amount).toBe(530000);
  // L'ancien frais reste lisible, et son reçu, marqué annulé, se redonne.
  await caissier.getByText(/^Comptes annulés/).click();
  const [ancien] = await Promise.all([
    caissier.context().waitForEvent('page'),
    caissier.locator('details [data-versement]').getByRole('link', { name: /^Reçu/ }).click(),
  ]);
  await expect(ancien.getByText('ANNULÉ').first()).toBeVisible();
});

test('[S08] les retards : qui, combien, depuis quand, par programme et par échéance', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'compta', '/scolarite/retards');
  const lu = await base.lire(`${LIRE}.list_overdue`);
  expect(nombre(await page.locator('[data-total] b').textContent())).toBe(lu.late_total);
  await expect(page.locator('[data-retard]')).toHaveCount(20);
  await page.getByRole('link', { name: 'Page suivante' }).click();
  await expect(page.locator('[data-retard]')).toHaveCount(Math.min(20, lu.count - 20)); // d'autres jeux d'essai ont leurs retards
  await page.getByLabel('Programme').selectOption('RFG');
  await page.getByLabel('Échéance du').selectOption('2026-11-30');
  await page.getByRole('button', { name: 'Filtrer' }).click();
  await expect(page.locator('[data-retard]').first()).toContainText('Depuis le 30/11/2026');
  await page.getByRole('link', { name: /Ouvrir le compte : Fifa/ }).click();
  await expect(bloc(page)).toContainText('En retard');
});

test('le guichet au clavier, et le téléphone', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite');
  await page.setViewportSize({ width: 360, height: 740 });
  for (const chemin of PAGES) {
    await page.goto(RH + chemin);
    const deborde = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(deborde, chemin).toBeLessThanOrEqual(0);
  }
  await page.goto(RH + compteDe('06'));
  // Qui écrit déjà plus loin n'est pas ramené au premier champ : son montant finirait dans la mauvaise case.
  const ouTape = await bloc(page)
    .getByRole('button', { name: /^Encaisser/ })
    .evaluate(async (bouton: HTMLElement) => {
      bouton.click();
      const suivant = [...document.querySelectorAll<HTMLInputElement>('.rh-drawer.is-open input[type="radio"]')].find(
        (c) => !c.disabled,
      )!;
      suivant.focus();
      await new Promise((fini) => setTimeout(fini, 200));
      return document.activeElement === suivant;
    });
  expect(ouTape).toBe(true);
  await page.reload();
  await bloc(page)
    .getByRole('button', { name: /^Encaisser/ })
    .focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150); // le curseur se pose après l’ouverture, et n’en bouge plus
  await expect(page.locator('#v-montant')).toBeFocused();
  await page.keyboard.type('12000');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space'); // la caisse des espèces est close : le chèque vient en tête
  await page.keyboard.press('Tab');
  await page.keyboard.type('RFG-CHQ-6');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-recap]')).toBeFocused();
  await expect(page.locator('[data-recap]')).toContainText('par chèque, n° RFG-CHQ-6');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-recu]')).toBeVisible();
  expect((await scolarite('06')).payments).toHaveLength(1);
});

test('l’argent des caisses à la banque : l’un le porte, l’autre lit le relevé, un responsable explique l’écart', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const lire = () => base.lire('university_finance.api.bank_deposit.read_bank_deposits');
  const page = await ouvrir(browser, RH, 'compta', '/scolarite/a-traiter');
  const retenue = tache(page, 'remise').first();
  await expect(retenue).toContainText(/caisse de Rf-g Comptable Deux est close depuis/);
  await retenue.getByRole('link', { name: /page Banque/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('L’argent des caisses à la banque');
  const especes = page.locator('[data-a-porter="Especes"]');
  await expect(especes.locator('[data-total]')).toHaveText(/\d.F/);
  await especes.getByRole('button', { name: 'Je les porte à la banque' }).click();
  await attendreRefus(page, /Cochez d’abord les caisses/);
  await especes.getByLabel('Porter la caisse de Rf-g Comptable Deux du 25/12/2026').check();
  await especes.getByLabel('Porter la caisse de Rf-g Comptable Deux du 26/12/2026').check();
  await especes.getByRole('button', { name: 'Je les porte à la banque' }).click();
  const porter = page.getByRole('dialog', { name: 'Porter à la banque' });
  await expect(porter).toContainText(/240.000.F, 2 caisses/);
  await porter.getByLabel('Numéro du bordereau').fill('RFG-BORD-1');
  await porter.getByRole('button', { name: 'Noter le dépôt' }).click();
  const mien = page.locator('[data-remise]').filter({ hasText: 'RFG-BORD-1' });
  await expect(mien).toContainText('C’est vous qui l’avez porté');
  await expect(mien.getByRole('button', { name: /^Je le vois/ })).toHaveCount(0);

  // Un bordereau noté par erreur se retire, tant que personne ne l'a vu.
  const cheques = page.locator('[data-a-porter="Cheque"]');
  await cheques.getByRole('button', { name: 'Tout choisir' }).click();
  await cheques.getByRole('button', { name: 'Je les porte à la banque' }).click();
  await porter.getByLabel('Numéro du bordereau').fill('RFG-BORD-FAUX');
  await porter.getByRole('button', { name: 'Noter le dépôt' }).click();
  await expect(page.locator('[data-a-porter="Cheque"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retirer le bordereau RFG-BORD-FAUX' })).toHaveCount(0); // un autre le fait
  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/banque');
  await autre.getByRole('button', { name: 'Retirer le bordereau RFG-BORD-FAUX' }).click();
  const retirer = autre.getByRole('dialog', { name: 'Retirer un bordereau' });
  await retirer.getByLabel('Pourquoi ?').fill('Mauvais numéro');
  await retirer.getByRole('button', { name: 'Retirer le bordereau' }).click();
  await expect(autre.locator('[data-retires]')).toContainText('Mauvais numéro');
  await page.reload();
  await expect(cheques).toContainText(/40.000.F/);

  // L'autre personne ne lit nulle part le montant attendu. Le relevé dit 5 000 F de moins : elle relit, puis confirme.
  const sien = autre.locator('[data-remise]').filter({ hasText: 'RFG-BORD-1' });
  await expect(sien).toBeVisible();
  await expect(sien).not.toContainText(/240.000|150.000|90.000/);
  await sien.getByRole('button', { name: /^Je le vois/ }).click();
  const voir = autre.getByRole('dialog', { name: 'Vu à la banque' });
  await expect(voir).not.toContainText(/240.000/);
  await voir.getByLabel(/Le montant que vous lisez/).fill('235 000');
  await voir.getByRole('button', { name: 'C’est bien ce montant' }).click();
  await attendreRefus(autre, /Ce n’est pas la somme.*première lecture, 235.000.F, est gardée avec votre nom/);
  await expect(voir).not.toContainText(/240.000/); // la somme attendue ne se souffle jamais
  await voir.getByLabel(/J’ai relu/).check();
  await voir.getByRole('button', { name: 'C’est bien ce montant' }).click();
  await expect(autre.locator('[data-suite]')).toContainText(/L’écart de 5.000.F reste à expliquer/);
  const [ecart] = (await lire()).gaps.filter((r: any) => r.reference === 'RFG-BORD-1');
  expect([ecart.amount, ecart.credited_amount, ecart.gap]).toEqual([240000, 235000, -5000]);

  // Ni qui l'a porté, ni qui l'a lu au relevé n'explique l'écart. Un autre responsable le fait.
  await page.reload();
  await expect(page.locator('[data-ecart]')).toContainText('s’il n’a ni porté l’argent');
  await expect(page.locator('[data-ecart]').getByRole('button')).toHaveCount(0);
  await expect(autre.locator('[data-ecart]')).toContainText('ni lu ce montant au relevé');
  await expect(autre.locator('[data-ecart]').getByRole('button')).toHaveCount(0);
  const tiers = await ouvrir(browser, RH, 'rolechef', '/scolarite/banque');
  await tiers.getByRole('button', { name: 'Expliquer l’écart du bordereau RFG-BORD-1' }).click();
  const expliquer = tiers.getByRole('dialog', { name: 'Expliquer un écart' });
  await expect(expliquer.getByText('Il est à nous')).toBeHidden(); // il en manque : ce n'est pas un gain
  await expliquer.getByLabel(/Il ne reviendra pas/).check();
  await expliquer.getByLabel('Expliquez').fill('Un faux billet, gardé par la banque');
  await expliquer.getByRole('button', { name: 'Enregistrer l’explication' }).click();
  await expect(tiers.locator('[data-ecart]')).toHaveCount(0);
  expect((await lire()).gaps.filter((r: any) => r.reference === 'RFG-BORD-1')).toEqual([]);

  // Taper autre chose, puis tomber juste : le compte est bon, et la première lecture reste, à expliquer par un autre.
  await page.reload();
  await cheques.getByRole('button', { name: 'Tout choisir' }).click();
  await cheques.getByRole('button', { name: 'Je les porte à la banque' }).click();
  await porter.getByLabel('Numéro du bordereau').fill('RFG-BORD-2');
  await porter.getByRole('button', { name: 'Noter le dépôt' }).click();
  await expect(cheques).toHaveCount(0);
  await autre.reload();
  await autre.getByRole('button', { name: 'Je le vois au relevé : bordereau RFG-BORD-2' }).click();
  await voir.getByLabel(/Le montant que vous lisez/).fill('4 000');
  await voir.getByRole('button', { name: 'C’est bien ce montant' }).click();
  await attendreRefus(autre, /première lecture, 4.000.F/);
  await voir.getByLabel(/Le montant que vous lisez/).fill('40 000');
  await voir.getByRole('button', { name: 'C’est bien ce montant' }).click();
  await expect(autre.locator('[data-suite]')).toContainText(/Vous aviez d’abord lu 4.000.F/);
  await expect(autre.locator('[data-lu-d-abord]')).toHaveText(/Rf-g Chef comptable a d’abord lu 4.000.F/);
  await expect(autre.locator('[data-ecart]').getByRole('button')).toHaveCount(0); // il ne se donne pas raison seul
  await tiers.reload();
  await tiers.getByRole('button', { name: 'Expliquer l’écart du bordereau RFG-BORD-2' }).click();
  await expect(expliquer.getByText('Il ne reviendra pas', { exact: true })).toBeHidden();
  await expliquer.getByLabel(/La première lecture était fausse/).check();
  await expliquer.getByLabel('Expliquez').fill('Un zéro oublié');
  await expliquer.getByRole('button', { name: 'Enregistrer l’explication' }).click();
  await expect(tiers.locator('[data-ecart]')).toHaveCount(0);
});

test('un étudiant a un nom : écrit d’après sa carte, sans la copier, et ses homonymes se distinguent', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const identite = async (rang: string) =>
    (await base.lire(`${LIRE}.read_account`, { student_id: `ETU-RFG-${rang}` })).identity;
  const page = await ouvrir(browser, RH, 'compta', compteDe('16'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nom inconnu');
  await page.getByRole('button', { name: 'Écrire son nom' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Le nom de l’étudiant' });
  const enregistrer = tiroir.getByRole('button', { name: 'Enregistrer le nom' });
  await expect(tiroir).toContainText('n’en garde ni copie, ni numéro');
  await tiroir.getByLabel('Nom', { exact: true }).fill('Rf-g Homonyme');
  await tiroir.getByLabel('Prénoms').fill('Nadia');
  await tiroir.getByLabel('Date de naissance').fill('2004-03-05');
  await enregistrer.click();
  await attendreRefus(page, /À choisir : la pièce que vous avez lue/);
  await tiroir.getByLabel('Passeport').check();
  await enregistrer.click();
  // Même nom, même jour : peut-être deux matricules pour une seule personne. Rien ne s'écrit avant la réponse.
  await attendreRefus(page, /Même nom, même jour de naissance : ETU-RFG-14, RFG.*n’écrivez rien ici/);
  expect((await identite('16')).is_named).toBe(false);
  await tiroir.getByLabel('Ce sont bien deux personnes différentes.').check();
  await tiroir.getByLabel('Date de naissance').fill('2005-07-01'); // la faute était là : la question se repose
  await expect(tiroir.getByLabel('Ce sont bien deux personnes différentes.')).toBeHidden();
  await enregistrer.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nadia Rf-g Homonyme');
  await expect(page.locator('.rh-pagehead')).toContainText(/Nom écrit par Rf-g Comptable, d’après : passeport/);
  await expect(page.locator('[data-homonymes]')).toContainText(/3 personnes portent ce nom.*ETU-RFG-14.*05\/03\/2004/s);
  expect(await identite('16')).toMatchObject({ is_named: true, is_confirmed: false, date_of_birth: '2005-07-01' });

  // À la recherche, la date de naissance ne paraît qu'entre homonymes.
  await page.goto(`${RH}/scolarite`);
  await page.getByLabel('Matricule, nom ou téléphone').fill('Rf-g Homonyme');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-etudiant="ETU-RFG-15"]')).toContainText('naissance le 20/11/2006');
  await expect(page.locator('[data-meme-nom]')).toBeVisible();
  await page.getByLabel('Matricule, nom ou téléphone').fill('Rf-g Repris');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-etudiant="ETU-RFG-18"]')).toBeVisible();
  await expect(page.locator('[data-etudiant]').filter({ hasText: 'naissance' })).toHaveCount(0);

  // Ce que le campus a dit ne se corrige pas d'ici.
  await page.goto(RH + compteDe('01'));
  await expect(page.getByRole('button', { name: /son nom$/ })).toHaveCount(0);
  const forcee = { geste: 'nommer', matricule: 'ETU-RFG-01', nom: 'X', prenoms: 'Y', naissance: '2004-01-01' };
  expect(await forcer(page, { ...forcee, papier: 'Passeport' })).toMatchObject({
    status: 403,
    dit: expect.stringContaining('il se corrige là-bas'),
  });
});

test('[S14] la reprise : relus un par un par un autre que l’importateur, puis annoncés au campus', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite/reprise');
  await expect(page.locator('[data-protection]')).toContainText('de vrais noms et de vrais montants');
  const debut = nombre(await page.locator('[data-somme="relus"]').textContent());
  const prosper = page.locator('[data-repris="ETU-RFG-18"]');
  await expect(prosper).toContainText(/500.000.F/);
  await prosper.getByRole('link', { name: /^Lire le compte/ }).click();
  await egalites(page, '18');
  await expect(page.locator('[data-repris]')).toContainText('ni caisse, ni écriture');
  expect(await texteRecu(page, (await scolarite('18')).payments[0].name)).toContain('REPRIS');
  await page.goBack();
  await prosper.getByRole('button', { name: /^Conforme/ }).click();
  const relire = page.getByRole('dialog', { name: 'Conforme à l’ancien registre' });
  await expect(relire.locator('[data-dit="reste"]')).toHaveText(/500.000.F/);
  await relire.getByRole('button', { name: /Je l’ai relu/ }).click();
  await expect(prosper).toHaveCount(0);
  expect(nombre(await page.locator('[data-somme="relus"]').textContent())).toBe(debut + 1);
  await page.getByRole('link', { name: 'Voir aussi les comptes relus' }).click();
  await expect(prosper).toContainText('Relu');
  await expect(prosper.getByRole('button', { name: /^Conforme/ })).toHaveCount(0);
  // Un compte qui a bougé depuis la lecture ne se dit pas conforme.
  expect(await forcer(page, { geste: 'relire_repris', matricule: 'ETU-RFG-17', lu: '1' })).toMatchObject({
    status: 400,
    dit: expect.stringContaining('relisez-le'),
  });

  // Un versement repris était faux : il s'annule sans que rien ne se rende, et sans choix d'argent à rendre.
  await page.goto(RH + compteDe('17'));
  await bloc(page)
    .getByRole('button', { name: /^Annuler/ })
    .click();
  const annuler = page.getByRole('dialog', { name: 'Annuler un versement' });
  await expect(annuler.getByText('L’étudiant reprend son chèque')).toBeHidden();
  await annuler.getByLabel(/Il était faux dans l’ancien suivi/).check();
  await annuler.getByLabel('Précisez').fill('Recopié deux fois');
  await annuler.getByRole('button', { name: 'Annuler le versement' }).click();
  await expect(page.locator('[data-suite]')).toContainText('aucune caisse d’ici ne l’a reçu');
  await egalites(page, '17');
  expect((await scolarite('17')).outstanding_amount).toBe(600000);

  // L'annonce : combien il en verrait en retard, avant le bouton. Un caissier n'annonce pas.
  const annonces = () => base.lire('university_finance.api.takeover.read_campus_announcement');
  const attendaient = (await annonces()).students;
  const chef = await ouvrir(browser, RH, 'rolechef', '/scolarite/reprise?voir=tous');
  // Un seul d'abord : il est relu, il vient de payer, et le campus le retient.
  await chef.getByRole('button', { name: /^Annoncer au campus : Prosper/ }).click();
  const seul = chef.getByRole('dialog', { name: 'Annoncer au campus' });
  await seul.getByRole('button', { name: 'L’annoncer' }).click();
  await expect(chef.getByRole('button', { name: /^Annoncer au campus : Prosper/ })).toHaveCount(0);
  const lue = await annonces();
  expect(lue.students).toBe(attendaient - 1);
  await page.goto(`${RH}/scolarite/reprise`);
  await expect(page.locator('[data-annonce]').getByRole('button')).toHaveCount(0);
  expect((await forcer(page, { geste: 'annoncer', lu: String(lue.students) })).status).toBe(403);
  const annonce = chef.locator('[data-annonce]');
  await expect(annonce.locator('[data-retards]')).toContainText(`Il en verrait ${lue.late} en retard`);
  await annonce.getByRole('button', { name: 'Annoncer au campus' }).click();
  const tiroir = chef.getByRole('dialog', { name: 'Annoncer au campus' });
  await expect(tiroir).toContainText(new RegExp(`${lue.students} étudiants.*${lue.late} en retard`, 's'));
  await expect(tiroir).toContainText(/encore été relus? par personne/);
  await tiroir.getByRole('button', { name: 'Annoncer', exact: true }).click();
  await expect(annonce).toHaveCount(0);
  expect((await annonces()).students).toBe(0);
});

test('[S14] un compte repris est faux : il sort de la reprise à deux, sans la caisse ; puis la reprise se ferme', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite/reprise');
  const chef = await ouvrir(browser, RH, 'rolechef', '/scolarite/reprise');
  const rachel = page.locator('[data-repris="ETU-RFG-19"]');
  await rachel.getByRole('button', { name: /^C’est faux/ }).click();
  const demande = page.getByRole('dialog', { name: 'Retirer de la reprise' });
  await demande.getByRole('button', { name: 'Demander le retrait' }).click();
  await attendreRefus(page, /Qu’est-ce qui est faux/);
  await demande.getByLabel('Qu’est-ce qui est faux ?').fill('Remise de 40 000 au registre');
  await demande.getByRole('button', { name: 'Demander le retrait' }).click();
  await expect(rachel.locator('[data-retrait]')).toContainText(
    'Vous demandez son retrait : « Remise de 40 000 au registre »',
  );
  await expect(rachel.getByRole('button', { name: /^(Conforme|Confirmer)/ })).toHaveCount(0);
  expect((await forcer(page, { geste: 'confirmer_retrait', matricule: 'ETU-RFG-19' })).status).toBe(403);
  // Fermer la reprise attend que chaque retrait soit réglé.
  const fin = chef.locator('[data-fin]');
  await fin.getByRole('button', { name: 'Terminer la reprise' }).click();
  const fermer = chef.getByRole('dialog', { name: 'La fin de la reprise' });
  await expect(fermer).toContainText(/encore été relus? par personne/);
  await fermer.getByRole('button', { name: 'Confirmer' }).click();
  await attendreRefus(chef, /attendent d'être retirés/);
  await chef.reload();
  await chef
    .locator('[data-repris="ETU-RFG-19"]')
    .getByRole('button', { name: /^Confirmer le retrait/ })
    .click();
  const confirmer = chef.getByRole('dialog', { name: 'Confirmer le retrait' });
  await expect(confirmer).toContainText('Remise de 40 000 au registre');
  await confirmer.getByRole('button', { name: 'Le retirer' }).click();
  await expect(chef.locator('[data-suite]')).toContainText('Corrigez sa ligne dans le classeur');
  await expect(chef.locator('[data-repris="ETU-RFG-19"]')).toHaveCount(0);
  // La fin se demande, puis attend un autre responsable.
  await fin.getByRole('button', { name: 'Terminer la reprise' }).click();
  await fermer.getByRole('button', { name: 'Confirmer' }).click();
  await expect(fin.locator('[data-demandee]')).toContainText('Un autre responsable de la finance le confirme');
  await expect(page.locator('[data-fin]').getByRole('button')).toHaveCount(0);
  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/reprise');
  await autre.locator('[data-fin]').getByRole('button', { name: 'Confirmer' }).click();
  const accord = autre.getByRole('dialog', { name: 'La fin de la reprise' });
  await accord.getByRole('button', { name: 'Confirmer' }).click();
  await expect(autre.locator('[data-fin]')).toHaveAttribute('data-fin', 'ended');
  await expect(autre.getByRole('button', { name: /^C’est faux/ })).toHaveCount(0);
  // Rouverte de même, pour qui passe ensuite.
  for (const qui of [autre, chef]) {
    await qui.reload();
    await qui
      .locator('[data-fin]')
      .getByRole('button', { name: /^(Rouvrir la reprise|Confirmer)$/ })
      .click();
    await qui.getByRole('dialog', { name: 'La fin de la reprise' }).getByRole('button', { name: 'Confirmer' }).click();
    await expect(qui.locator('#rh-scrim.open, .rh-scrim.is-open')).toHaveCount(0);
  }
  await expect(fin).toHaveAttribute('data-fin', 'open');
});

test('[S19] aucun inscrit sans facture : la liste du campus se compare, et chaque manque a son geste', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const page = await ouvrir(browser, RH, 'rolechef', '/scolarite/inscrits');
  const liste = 'matricule;programme\nETU-RFG-01;RFG\nETU-RFG-02;RFH\nETU-RFG-97;RFG\nETU-RFG-98;ZZZ\nETU-RFG-99\n';
  await page
    .locator('#fichier')
    .setInputFiles({ name: 'x.xlsx', mimeType: 'text/csv', buffer: Buffer.from('PK\u0003') });
  await attendreRefus(page, /n’est pas un CSV/);
  await page.locator('#fichier').setInputFiles({ name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from(liste) });
  await expect(page.locator('#lignes')).toHaveValue(/ETU-RFG-97/);
  await page.getByLabel('La liste est du').fill('2026-12-20');
  await page.getByRole('button', { name: 'Comparer' }).click();
  await expect(page.locator('[data-du]')).toContainText('20/12/2026');
  await expect(page.locator('[data-somme="sans"]')).toHaveText('2');
  await expect(page.locator('#resultat')).not.toContainText(/[A-Z]\d \(/);
  await expect(page.locator('[data-illisibles]')).toContainText(/ligne 6, il faut un matricule et un programme/);
  await expect(page.locator('[data-autre="ETU-RFG-02"]')).toContainText('Le campus dit RFH, sa facture dit RFG');
  await expect(page.locator('[data-manque="ETU-RFG-98"]')).toContainText('ne connaît pas ce programme');
  await expect(page.locator('[data-manque="ETU-RFG-98"]').getByRole('button')).toHaveCount(0);
  await expect(page.locator('[data-hors-liste]')).toContainText('absents de la liste');
  await page.getByRole('button', { name: 'Facturer : ETU-RFG-97' }).click();
  const facturer = page.getByRole('dialog', { name: 'Facturer un inscrit' });
  await facturer.getByRole('button', { name: 'Facturer', exact: true }).click();
  // La page se recharge, et compare de nouveau la même liste.
  await expect(page.locator('[data-somme="sans"]')).toHaveText('1');
  expect((await scolarite('97')).outstanding_amount).toBeGreaterThan(0);
  expect((await scolarite('97', DROITS)).outstanding_amount).toBeGreaterThan(0);
  // Un caissier compare, il ne facture pas.
  const caissier = await ouvrir(browser, RH, 'compta', '/scolarite/inscrits');
  await caissier.locator('#lignes').fill('ETU-RFG-96;RFG');
  await caissier.getByLabel('La liste est du').fill('2026-12-20');
  await caissier.getByRole('button', { name: 'Comparer' }).click();
  await expect(caissier.locator('[data-manque="ETU-RFG-96"]')).toBeVisible();
  await expect(caissier.locator('#resultat').getByRole('button')).toHaveCount(0);
});
