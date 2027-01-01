/* Le métier « Caisse » : son compte s'ouvre à l'écran, sans le bureau ; il encaisse, compte son tiroir, et rien d'autre ne
   s'ouvre. Données : banc/donnees.py, « Rf-g Guichet » et ETU-RFG-47. L'invitation part pour de vrai : voir comptes.spec.ts. */
import { expect, test } from '@playwright/test';
import { adresse, aller, Base, motDePasse, ouvrir, RH } from './outils';
import { ouvrirBoite } from './boite';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const COMPTE = '/scolarite/etudiant?matricule=ETU-RFG-47';
const qui = adresse('guichet');
const PANNE = /n['’]a pas répondu|Rechargez la page|Réessayez|Internal Server Error/;

test('l’administrateur ouvre le compte de qui tient la caisse : l’invitation part, la personne choisit son mot de passe', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const boite = await ouvrirBoite();
  const admin = await Base.ouvrir('admin');
  try {
    // Rejoué sans données neuves, le compte est déjà ouvert, avec le même mot de passe : il se relit.
    if ((await admin.liste('User', { name: qui }, ['name'])).length) return;
    await admin.modifier('Email Account', 'Parcours', { enable_outgoing: 1, default_outgoing: 1 });
    const page = await ouvrir(browser, RH, 'admin', '/onboarding');
    await page.getByLabel('Nom complet').fill('Rf-g Guichet');
    await page.getByLabel('E-mail (identifiant)').fill(qui);
    await page.getByLabel(/Son matricule/).fill('RFG-GUICHET');
    await page.getByRole('checkbox', { name: /^Tient la caisse du guichet/ }).check();
    await page.getByRole('button', { name: 'Créer le compte' }).click();
    await expect(page.getByText(`Compte créé : ${qui}`)).toBeVisible();

    const venu = () => boite.courriels.find((c) => c.pour === qui);
    await expect.poll(() => Boolean(venu()), { message: 'l’invitation n’arrive pas', timeout: 90_000 }).toBe(true);
    const [, lien] = /href="([^"]+#[^"]+)"/.exec(venu()!.texte) ?? [];
    expect(Boolean(lien), 'l’invitation porte un lien').toBe(true);
    const sienne = await (await browser.newContext()).newPage();
    await sienne.goto(lien.replace(/&amp;/g, '&'));
    await sienne.getByLabel('Nouveau mot de passe').fill(motDePasse('guichet'));
    await sienne.getByLabel('Le même, encore une fois').fill(motDePasse('guichet'));
    await sienne.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(sienne.getByRole('status').last()).toContainText('Votre mot de passe est changé');
  } finally {
    await admin.fermer();
    await boite.fermer();
  }
});

test('le compte ouvert ne porte que son métier', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'admin', '/comptes');
  await page.getByLabel('Son nom, ou son adresse').fill('Guichet');
  await page.getByRole('button', { name: 'Chercher' }).click();
  await page
    .locator('#trouves')
    .getByRole('link', { name: /Guichet/ })
    .click();
  const metiers = page.locator('[data-metier]');
  await expect(metiers).toHaveCount(2);
  await expect(metiers.filter({ hasText: 'Tient la caisse du guichet' })).toHaveCount(1);
  await expect(metiers.filter({ hasText: 'Salarié' })).toHaveCount(1);
});

test('au guichet : trouver, encaisser, donner le reçu, compter son tiroir ; un collègue le clôt', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await ouvrir(browser, RH, 'guichet', '/');
  await expect(page).toHaveURL(/\/scolarite$/);
  const liens = await page
    .locator('nav a[href^="/"]')
    .evaluateAll((a) => [...new Set(a.map((l) => l.getAttribute('href')))]);
  expect(liens).toEqual(['/scolarite', '/scolarite/caisse']);

  await page.getByLabel('Matricule, nom ou téléphone').fill('solange rf-g');
  await page.getByRole('button', { name: 'Chercher' }).click();
  await page.getByRole('link', { name: /Ouvrir le compte : Solange/ }).click();
  const bloc = page.locator('section[data-frais]').filter({ hasText: 'Scolarité 2026-2027' });
  // Il encaisse, et c'est tout : ni réduire, ni arrêter, ni changer, ni papier de la comptabilité.
  await expect(page.locator('main').getByRole('button')).toHaveText([/Encaisser/, /Encaisser/]);
  await expect(page.locator('main [data-autres-gestes], main [data-gestes-frais] a')).toHaveCount(0);

  await bloc.getByRole('button', { name: /^Encaisser/ }).click();
  const tiroir = page.getByRole('dialog', { name: 'Encaisser' });
  await tiroir.getByLabel('Montant reçu, en francs').fill('10 000');
  await expect(tiroir.getByRole('radio')).toHaveCount(2); // espèces, chèque
  await expect(tiroir.locator('[data-ailleurs]')).toContainText('À écrire à la comptabilité, avec la preuve');
  await tiroir.getByLabel('Espèces', { exact: true }).check();
  await tiroir.getByRole('button', { name: 'Relire avant d’encaisser' }).click();
  await tiroir.getByRole('button', { name: /^Encaisser / }).click();
  await expect(page.locator('[data-recu]')).toContainText(/Reçu REC-/);
  const versement = (await page.locator('[data-recu]').getAttribute('data-recu'))!;
  const recu = await page.evaluate(async (v) => (await fetch(`/api/scolarite/recu?versement=${v}`)).text(), versement);
  expect(recu.includes('Solange Rf-g Essai (ETU-RFG-47)'), 'le reçu porte son nom').toBe(true);
  await expect(page.locator(`[data-versement="${versement}"]`).getByRole('button')).toHaveCount(0); // ni « Annuler »

  // Son tiroir : il compte sans voir l'attendu, et ne le clôt pas. Ni la caisse des autres, ni la boîte.
  await aller(page, `${RH}/scolarite/caisse`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ma caisse');
  await expect(page.locator('[data-boite], [data-ouvertes], [aria-label="Les autres caisses de ce jour"]')).toHaveCount(
    0,
  );
  const especes = page.locator('[data-mode="Especes"]');
  // Rejoué le même jour, le tiroir a déjà été compté : il se recompte.
  const deja = await especes.getByRole('button', { name: /^Recompter/ }).count();
  if (!deja) await expect(especes).toContainText('Comptez d’abord ce que vous avez');
  const compta = await Base.ouvrir('compta');
  const attendu = async () =>
    (await compta.lire('university_finance.api.scolarite_lecture.read_cash_day', { cashier: qui })).modes.find(
      (m: any) => m.payment_mode === 'Especes',
    );
  const somme = (await attendu()).expected;
  await especes.getByRole('button', { name: /^(Compter|Recompter)/ }).click();
  const compter = page.getByRole('dialog', { name: 'Compter ma caisse' });
  await compter.getByLabel('Ce que vous comptez, en francs').fill(String(somme));
  await compter.getByRole('button', { name: 'Enregistrer le compte' }).click();
  await expect(page.locator('[data-suite]')).toBeVisible();
  await expect(especes.locator('[data-somme="ecart"]')).toHaveText(/^\s*0\sF/);
  await expect(especes).toContainText('un collègue la clôt');
  await expect(especes.getByRole('button', { name: /^Clore/ })).toHaveCount(0);
  const { closing } = await attendu();
  expect([closing.counted_amount, closing.status]).toEqual([somme, 'Ouvert']);
  await compta.fermer();

  // Un collègue la voit, prête à clore. Il ne clôt pas ici : le parcours doit pouvoir repartir dans la journée.
  const collegue = await ouvrir(browser, RH, 'compta', `/scolarite/caisse?caissier=${encodeURIComponent(qui)}`);
  await expect(collegue.locator('[data-mode="Especes"]').getByRole('button', { name: /^Clore/ })).toBeVisible();
});

test('les autres portes : la page renvoie, et le serveur refuse le geste forcé', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await ouvrir(browser, RH, 'guichet', COMPTE);
  const versement = await page.locator('[data-versement]').first().getAttribute('data-versement');
  const geste = (corps: Record<string, unknown>) =>
    page.evaluate(async (envoi) => {
      const r = await fetch('/api/scolarite/geste', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envoi),
      });
      return { statut: r.status, texte: await r.text() };
    }, corps);
  const base = await Base.ouvrir('compta');
  const avant = await base.lire('university_finance.api.scolarite_lecture.read_account', { student_id: 'ETU-RFG-47' });
  const { name: frais, outstanding_amount: reste } = avant.fees[0];
  for (const corps of [
    {
      geste: 'encaisser',
      frais,
      montant: '1000',
      mode: 'Virement',
      reference: 'RFG-GUICHET-VIR',
      lu: String(reste),
      matricule: 'ETU-RFG-47',
    },
    { geste: 'annuler_versement', versement, matricule: 'ETU-RFG-47', motif: 'Essai', cause: 'erreur' },
    { geste: 'vu_au_releve', versement, piece: 'Essai' },
    { geste: 'compter', mode: 'Menues dépenses', montant: '1000', jour: '2026-12-31' },
  ]) {
    const r = await geste(corps);
    expect(r.statut, `${corps.geste} : ${r.texte}`).toBe(403);
  }
  const { fees } = await base.lire('university_finance.api.scolarite_lecture.read_account', {
    student_id: 'ETU-RFG-47',
  });
  expect(fees.flatMap((f: any) => f.payments).find((v: any) => v.name === versement).payment_status).toBe('Confirmed');
  await base.fermer();

  for (const chemin of [
    '/scolarite/banque',
    '/scolarite/retards',
    '/scolarite/grille',
    '/scolarite/rembourser',
    '/paie',
    '/personnel',
    '/comptes',
    '/parametres',
    '/declarations',
  ]) {
    await page.goto(RH + chemin);
    await expect(page, chemin).toHaveURL(/\/acces-refuse/);
  }
  // La caisse d'un autre, écrite dans l'adresse : elle se refuse, et ce n'est pas une panne.
  await page.goto(`${RH}/scolarite/caisse?caissier=${encodeURIComponent(adresse('compta'))}`);
  await expect(page.locator('main')).toContainText('ne lit pas cette page');
  expect(await page.locator('main').innerText()).not.toMatch(PANNE);
});
