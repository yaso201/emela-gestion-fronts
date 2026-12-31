/* Réduire, arrêter, rendre : les six étudiants du contrat (gestion/G10), geste par geste, dans un vrai navigateur.
   Chaque montant se relit en base après le geste. Les étudiants viennent de `banc/ajustements.py`, relancé avant. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { adresse, attendreRefus, Base, ouvrir, RH } from './outils';
import type { Compte } from './outils';

test.describe.configure({ mode: 'serial', timeout: 60_000 });
const ROUTE = '/api/scolarite/ajustements/geste';
const API = 'university_finance.api';
const ANNEE = '2026-2027';
const DEMANDEUR: Compte = 'ajuste';
const COLLEGUE: Compte = 'ajuste2';

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('ajuste');
  const lus = await base.liste('Student Fee', { student_id: ['like', 'RF-G17-%'] });
  expect(lus.length, 'lancez d’abord tests/ecrans/banc/ajustements.py').toBeGreaterThan(9);
});
test.afterAll(() => base.fermer());

// ------------------------------------------------------------------ lire la base

const compteDe = (cle: string) => base.lire(`${API}.cash_desk.get_student_account`, { student_id: `RF-G17-${cle}` });
async function fraisDe(cle: string, annee = ANNEE): Promise<any> {
  const { fees } = await compteDe(cle);
  return fees.find(
    (f: any) => f.fee_category === 'Scolarite' && f.academic_year === annee && f.financial_status !== 'ANN',
  );
}
/** (dû, payé, reste, avoirs qui restent), comme au contrat. */
async function etat(cle: string, annee = ANNEE): Promise<number[]> {
  const f = await fraisDe(cle, annee);
  const somme = (l: any[], champ: string) => l.reduce((t, x) => t + x[champ], 0);
  return [f.grand_total, somme(f.instalments, 'paid_amount'), f.outstanding_amount, somme(f.credit_notes, 'available')];
}
const demandes = (cle: string, status?: string) =>
  base.lire(`${API}.fee_adjustments.list_adjustments`, { student_id: `RF-G17-${cle}`, ...(status ? { status } : {}) });
const remboursements = (cle: string) =>
  base.liste('Fee Refund', { student_id: `RF-G17-${cle}` }, [
    'name',
    'status',
    'refund_amount',
    'paid_by',
    'cashier',
    'return_authorized_by',
    'reversed_on',
    'reversal_cashier',
  ]);
const jourDans = (n: number) => new Date(Date.now() + 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

// ------------------------------------------------------------------ agir à l'écran

const page = async (b: Browser, compte: Compte, chemin: string): Promise<Page> => ouvrir(b, RH, compte, chemin);
const dansTiroir = (p: Page) => p.locator('.rh-drawer.is-open');
async function envoyer(p: Page, nom: string | RegExp): Promise<void> {
  await dansTiroir(p).getByRole('button', { name: nom, exact: true }).click();
}
/** Un appel forcé, depuis la page : la session part avec. `page.request` ne l'envoie pas en `http`, et tout paraît fermé. */
const forcer = (p: Page, chemin: string, corps?: object): Promise<{ code: number; texte: string; ou: string }> =>
  p.evaluate(
    async ([c, envoi]) => {
      const r = await fetch(
        c as string,
        envoi
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envoi) }
          : undefined,
      );
      return { code: r.status, texte: await r.text(), ou: new URL(r.url).pathname };
    },
    [chemin, corps] as const,
  );
/** Le geste a réussi : la page rechargée garde ce que le serveur a répondu. */
const suite = (p: Page, texte: RegExp) => expect(p.locator('[data-suite]')).toContainText(texte);
const franc = (n: number) => new RegExp(new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s') + '\\sF');

async function reduire(p: Page, montant: string, piece = 'PIECE-1'): Promise<void> {
  const frais = p.locator('[data-frais]').filter({ hasText: 'Scolarité' }).first();
  await frais.getByRole('button', { name: /^Réduire/ }).click();
  await dansTiroir(p).getByLabel('Une remise').check();
  await dansTiroir(p).getByLabel('Montant à retirer').fill(montant);
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Décision d’essai');
  await dansTiroir(p).getByLabel('Pièce').fill(piece);
}
async function approuver(b: Browser, cle: string, compte: Compte = 'direction', bouton = /^Approuver/): Promise<void> {
  const p = await page(b, compte, '/scolarite/a-approuver');
  await p
    .locator('[data-demande]')
    .filter({ hasText: `RF-G17-${cle}` })
    .getByRole('button', { name: bouton })
    .click();
  await envoyer(p, 'Approuver');
  await suite(p, /le frais baisse|est retirée/);
  await p.context().close();
}
async function arreter(b: Browser, cle: string, jours: number): Promise<void> {
  const p = await page(b, DEMANDEUR, `/scolarite/arrets?matricule=RF-G17-${cle}`);
  await p.getByRole('button', { name: /^Il s’en va/ }).click();
  await expect(dansTiroir(p).getByLabel('Son dernier jour')).toHaveValue('');
  await dansTiroir(p).getByLabel('Son dernier jour').fill(jourDans(jours));
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Il part');
  await dansTiroir(p).getByLabel('Pièce').fill('LETTRE-1');
  await envoyer(p, 'Proposer l’arrêt');
  await suite(p, /Rien n’a changé : une autre personne confirme/);
  // Qui a proposé ne confirme pas, et lit pourquoi.
  await expect(p.getByRole('button', { name: /^Confirmer/ })).toHaveCount(0);
  await expect(p.locator('[data-demande]')).toContainText('Vous l’avez demandé : une autre personne approuve.');
  await p.context().close();
  await approuver(b, cle, 'direction', /^Confirmer/);
}

// ------------------------------------------------------------------ G1 : les six étudiants

test('[S11] une remise de 100 000 F attend la direction, puis baisse le dû ; le surplus devient un avoir', async ({
  browser,
}) => {
  expect(await etat('A')).toEqual([600_000, 600_000, 0, 0]);
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-A');
  await reduire(p, '100 000');
  await envoyer(p, 'Réduire le frais');
  await suite(p, /la direction doit approuver\. Le frais n’a pas bougé/);
  expect(await etat('A')).toEqual([600_000, 600_000, 0, 0]);
  await p.goto(`${RH}/scolarite/a-approuver`);
  const ligne = p.locator('[data-demande]').filter({ hasText: 'RF-G17-A' });
  await expect(ligne).toContainText('Seuil de la direction');
  await expect(ligne.getByRole('button', { name: /^Approuver/ })).toHaveCount(0);
  await p.context().close();
  await approuver(browser, 'A');
  expect(await etat('A')).toEqual([500_000, 500_000, 0, 100_000]);
});

test('[S11] une bourse tardive : le serveur la calcule, plafond compris, et une autre personne la valide', async ({
  browser,
}) => {
  expect(await etat('B')).toEqual([420_000, 200_000, 220_000, 0]);
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-B');
  await p.getByRole('button', { name: /^Ajouter une bourse/ }).click();
  await dansTiroir(p).getByLabel('Bourse', { exact: true }).selectOption({ label: 'Rf-g Seconde bourse' });
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Dossier complet');
  await dansTiroir(p).getByLabel('Pièce').fill('PIECE-2');
  await envoyer(p, 'Demander la bourse');
  await suite(p, franc(120_000));
  expect((await etat('B'))[0]).toBe(420_000);
  await p.context().close();
  await approuver(browser, 'B');
  expect(await etat('B')).toEqual([300_000, 200_000, 100_000, 0]);
});

test('[S11] une pénalité s’applique tout de suite, puis se défait', async ({ browser }) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-C');
  await p.getByRole('button', { name: /^Ajouter une pénalité : Scolarité/ }).click();
  await dansTiroir(p).getByLabel('Montant à ajouter').fill('10000');
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Retard répété');
  await dansTiroir(p).getByLabel('Pièce').fill('PIECE-3');
  await envoyer(p, 'Ajouter la pénalité');
  await suite(p, franc(610_000));
  expect(await etat('C')).toEqual([610_000, 0, 610_000, 0]);
  await p.getByRole('button', { name: /^Défaire : Pénalité/ }).click();
  await expect(dansTiroir(p)).toContainText('L’étudiant ne doit plus cette pénalité');
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Erreur');
  await envoyer(p, 'Défaire');
  await suite(p, franc(600_000));
  expect(await etat('C')).toEqual([600_000, 0, 600_000, 0]);
  await p.context().close();
});

for (const [cle, jours, attendu, part] of [
  ['D1', -90, [0, 0, 0, 250_000], 'avant la rentrée'],
  ['D2', 0, [300_000, 300_000, 0, 100_000], 'au premier semestre'],
  ['D3', 90, [600_000, 400_000, 200_000, 0], 'au second semestre'],
] as const)
  test(`[S12] ${cle}, un départ ${part} : proposé, confirmé, et le dû devient la part du barème`, async ({
    browser,
  }) => {
    await arreter(browser, cle, jours);
    expect(await etat(cle)).toEqual(attendu);
    const p = await page(browser, DEMANDEUR, `/scolarite/arrets?matricule=RF-G17-${cle}`);
    await expect(p.locator('[data-ajustement]')).toContainText(part);
    await p.context().close();
  });

/** Demande le remboursement de tout ce qui reste à rendre à cet étudiant. */
async function demander(p: Page, cle: string, montant?: string): Promise<void> {
  await p.goto(`${RH}/scolarite/rembourser?matricule=RF-G17-${cle}`);
  await p
    .locator('[data-bloc="a-rendre"]')
    .getByRole('button', { name: /^Demander/ })
    .click();
  if (montant) await dansTiroir(p).getByLabel('Montant à rendre').fill(montant);
  await dansTiroir(p).getByLabel('Comment').selectOption('Especes');
  await envoyer(p, 'Demander');
}

test('[S13] rembourser : trois signatures, puis une erreur reprise en deux temps, sans jamais dire l’argent rentré avant', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await arreter(browser, 'E', 0);
  expect(await etat('E')).toEqual([300_000, 300_000, 0, 100_000]);
  const demandeur = await page(browser, DEMANDEUR, '/scolarite/rembourser');
  await demander(demandeur, 'E');
  await suite(demandeur, /la direction doit approuver\. Ne rendez rien encore/);

  const direction = await page(browser, 'direction', '/scolarite/a-approuver');
  const demande = direction.locator('[data-remboursement]').filter({ hasText: 'RF-G17-E' });
  await demande.getByRole('button', { name: /^Approuver/ }).click();
  await envoyer(direction, 'Approuver');
  await suite(direction, /L’argent n’est pas sorti/);
  expect(await etat('E')).toEqual([300_000, 300_000, 0, 0]);

  // Qui a demandé ne paie pas : pas de bouton, et l'appel forcé est refusé.
  await demandeur.reload();
  await expect(demandeur.getByRole('button', { name: /^Payer/ })).toHaveCount(0);
  await expect(demandeur.locator('[data-bloc="a-payer"]')).toContainText('une autre personne de la finance paie');
  const [r] = await remboursements('E');
  const force = await forcer(demandeur, ROUTE, { geste: 'payer_rendu', remboursement: r.name, reference: 'RECU-0' });
  expect(force.code).toBe(403);
  expect(JSON.parse(force.texte).error).toMatch(/^Ne remettez pas d’argent\./);

  const collegue = await page(browser, COLLEGUE, '/scolarite/rembourser?matricule=RF-G17-E');
  await collegue.getByRole('button', { name: /^Payer/ }).click();
  await expect(dansTiroir(collegue)).toContainText(/De votre caisse, à Essai Rf-g Ajuste E : 100\s000\sF/);
  // Sans le numéro du reçu signé, rien ne se note.
  await envoyer(collegue, 'Noter payé');
  await attendreRefus(collegue, /À remplir : Numéro du reçu/);
  await dansTiroir(collegue).getByLabel('Numéro du reçu').fill('RECU-0');
  await envoyer(collegue, 'Noter payé');
  await expect(collegue.locator('[data-bloc="payes"]')).toContainText('Reçu ou référence : RECU-0');
  await suite(collegue, /sortis de votre caisse, dans les comptes\. Remettez-les maintenant, une seule fois/);
  expect((await remboursements('E'))[0]).toMatchObject({
    status: 'Paid',
    paid_by: adresse(COLLEGUE),
    cashier: adresse(COLLEGUE),
  });

  // Un second envoi du même paiement n'écrit rien, et le dit sans faire remettre l'argent deux fois.
  const encore = await forcer(collegue, ROUTE, { geste: 'payer_rendu', remboursement: r.name, reference: 'RECU-0' });
  expect(JSON.parse(encore.texte).suite).toMatch(/ce clic n’a rien écrit.*Ne remettez pas d’argent/s);

  // Payé par erreur, premier temps : l'argent est dehors, et aucun écran ne dit le contraire.
  await direction.goto(`${RH}/scolarite/rembourser?matricule=RF-G17-E`);
  await direction.getByRole('button', { name: /^Payé par erreur/ }).click();
  await expect(dansTiroir(direction)).toContainText('L’argent est chez Essai Rf-g Ajuste E, remis en espèces.');
  await dansTiroir(direction).getByLabel('Pourquoi ?').fill('Erreur de guichet');
  await envoyer(direction, 'Autoriser le retour');
  await suite(direction, /L’argent n’est pas revenu : il est toujours dehors/);
  expect(await etat('E')).toEqual([300_000, 300_000, 0, 0]);
  for (const p of [direction, demandeur, collegue]) {
    await p.goto(`${RH}/scolarite/rembourser`);
    const dehors = p.locator('[data-bloc="retours"] [data-remboursement]').filter({ hasText: 'RF-G17-E' });
    await expect(dehors).toContainText('L’argent est chez Essai Rf-g Ajuste E');
    await expect(p.locator('main')).not.toContainText(/est revenu(?!\?)[,.]/);
  }

  const reste = await page(browser, 'compta2', '/scolarite/rembourser');
  // Second temps : dans la caisse de qui a les billets.
  await demandeur.getByRole('button', { name: /^L’argent est revenu/ }).click();
  await expect(dansTiroir(demandeur)).toContainText('Vous avez les billets en main');
  await dansTiroir(demandeur).getByLabel('Preuve du retour').fill('RECU-1');
  await envoyer(demandeur, 'Noter le retour');
  await suite(demandeur, /sont revenus, et comptés dans votre caisse/);
  expect((await remboursements('E'))[0]).toMatchObject({ status: 'Cancelled', reversal_cashier: adresse(DEMANDEUR) });
  expect(await etat('E')).toEqual([300_000, 300_000, 0, 100_000]);
  // La page ancienne d'un collègue : rien ne se range deux fois dans sa caisse.
  await reste.getByRole('button', { name: /^L’argent est revenu/ }).click();
  await dansTiroir(reste).getByLabel('Preuve du retour').fill('RECU-2');
  await envoyer(reste, 'Noter le retour');
  await suite(reste, /déjà noté : ce clic n’a rien écrit/);
  for (const p of [direction, demandeur, collegue, reste]) await p.context().close();
});

test('[S11] un avoir paie l’année suivante : ni caisse, ni reçu ; puis se défait', async ({ browser }) => {
  expect(await etat('F')).toEqual([600_000, 600_000, 0, 50_000]);
  const p = await page(browser, DEMANDEUR, '/scolarite/avoirs?matricule=RF-G17-F');
  await p.getByRole('button', { name: /^Payer Scolarité 2027-2028/ }).click();
  await dansTiroir(p).getByLabel('Montant à utiliser').fill('50 000');
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('À sa demande');
  await envoyer(p, 'Utiliser l’avoir');
  await suite(p, /550\s000\sF à payer\. Rien n’est entré en caisse/);
  expect(await etat('F')).toEqual([600_000, 600_000, 0, 0]);
  expect(await etat('F', '2027-2028')).toEqual([600_000, 50_000, 550_000, 0]);
  await p.getByRole('button', { name: /^Défaire/ }).click();
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Erreur');
  await envoyer(p, 'Défaire');
  await suite(p, franc(600_000));
  expect(await etat('F')).toEqual([600_000, 600_000, 0, 50_000]);
  expect(await etat('F', '2027-2028')).toEqual([600_000, 0, 600_000, 0]);
  await p.context().close();
});

// ------------------------------------------------------------------ depuis le compte de l'étudiant

test('le compte de l’étudiant mène à chaque geste, frais par frais, soldé ou non', async ({ browser }) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/etudiant?matricule=RF-G17-F');
  const solde = await fraisDe('F');
  expect(solde.outstanding_amount).toBe(0);
  const suivant = await fraisDe('F', '2027-2028');
  const gestes = (f: any) => p.locator(`[data-gestes-frais="${f.name}"]`);
  for (const f of [solde, suivant]) {
    await gestes(f).getByRole('link', { name: 'Réduire ou augmenter' }).click();
    await expect(p.locator('[data-frais]').first()).toHaveAttribute('data-frais', f.name);
    await p.goBack();
    await gestes(f).getByRole('link', { name: 'Il s’en va' }).click();
    await expect(p.locator(`[data-frais="${f.name}"]`).getByRole('button', { name: /^Il s’en va/ })).toBeVisible();
    await p.goBack();
  }
  // Il est toujours inscrit : son avoir s'utilise, il ne se rembourse pas.
  const [avoir] = solde.credit_notes.filter((a: any) => a.available > 0);
  const place = p.locator(`[data-gestes-avoir="${avoir.name}"]`);
  await expect(place.getByRole('link', { name: /^Rembourser/ })).toHaveCount(0);
  await place.getByRole('link', { name: /^Utiliser l’avoir/ }).click();
  await expect(p.locator(`[data-avoir="${avoir.name}"]`)).toBeVisible();
  // Un étudiant parti : il revient, et son argent en trop se rend.
  await p.goto(`${RH}/scolarite/etudiant?matricule=RF-G17-D1`);
  await p.getByRole('link', { name: /^Rembourser l’avoir/ }).click();
  await expect(p.locator('[data-bloc="a-rendre"]').getByRole('button', { name: /^Demander/ })).toBeVisible();
  await p.goBack();
  await p.getByRole('link', { name: /^Il revient/ }).click();
  await expect(p.getByRole('button', { name: /^Il revient/ })).toBeVisible();
  await p.context().close();
  // La direction lit : elle n'a aucun de ces gestes.
  const direction = await page(browser, 'direction', '/scolarite/etudiant?matricule=RF-G17-F');
  await expect(direction.locator('[data-gestes-frais]').first()).toBeAttached();
  await expect(direction.locator('[data-gestes-frais] a, [data-gestes-avoir] a')).toHaveCount(0);
  await direction.context().close();
});

// ------------------------------------------------------------------ il revient

test('[S12] il revient : la page nomme l’argent déjà rendu, sa date, et les demandes qui tombent', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await arreter(browser, 'H', 0);
  const demandeur = await page(browser, DEMANDEUR, '/scolarite/rembourser');
  const direction = await page(browser, 'direction', '/scolarite/a-approuver');
  const accorder = async () => {
    await direction.goto(`${RH}/scolarite/a-approuver`);
    const sien = direction.locator('[data-remboursement]').filter({ hasText: 'RF-G17-H' });
    if (!(await sien.count())) return;
    await sien.getByRole('button', { name: /^Approuver/ }).click();
    await envoyer(direction, 'Approuver');
    await suite(direction, /L’argent n’est pas sorti/);
  };
  await demander(demandeur, 'H', '30 000');
  await expect(demandeur.locator('[data-suite]')).toBeVisible();
  await accorder();
  const collegue = await page(browser, COLLEGUE, '/scolarite/rembourser?matricule=RF-G17-H');
  await expect(collegue.locator('[data-bloc="a-payer"] [data-depuis]')).toContainText('Demandé aujourd’hui');
  await collegue.getByRole('button', { name: /^Payer/ }).click();
  await dansTiroir(collegue).getByLabel('Numéro du reçu').fill('RECU-H');
  await envoyer(collegue, 'Noter payé');
  await suite(collegue, /30\s000\sF sont sortis/);
  await demander(demandeur, 'H', '20 000');
  await expect(demandeur.locator('[data-suite]')).toBeVisible();

  // Un troisième a remis ces 20 000 F, et ne l'a pas encore noté.
  const ancienne = await page(browser, 'compta2', '/scolarite/rembourser?matricule=RF-G17-H');
  await ancienne.getByRole('button', { name: /^Payer/ }).click();
  await dansTiroir(ancienne).getByLabel('Numéro du reçu').fill('RECU-H2');
  await collegue.goto(`${RH}/scolarite/arrets?matricule=RF-G17-H`);
  await collegue.getByRole('button', { name: /^Il revient/ }).click();
  const jour = jourDans(0).split('-').reverse().join('/');
  await expect(dansTiroir(collegue)).toContainText(new RegExp(`30\\s000\\sF rendus le ${jour}`));
  await expect(dansTiroir(collegue)).toContainText(/tomberont.*20\s000\sF/s);
  await dansTiroir(collegue).getByLabel('Pourquoi ?').fill('Il est revenu');
  await envoyer(collegue, 'Défaire');
  await suite(collegue, /Demandes de remboursement annulées : .*20\s000\sF\. Ne les payez pas.*déjà remise/);
  await envoyer(ancienne, 'Noter payé');
  await attendreRefus(
    ancienne,
    /Ne remettez pas d’argent\. Cette demande vient d’être annulée\. Déjà remis \? Dites-le tout de suite/,
  );
  const lus = await remboursements('H');
  expect(lus.map((r) => [r.refund_amount, r.status]).sort()).toEqual([
    [20_000, 'Cancelled'],
    [30_000, 'Paid'],
  ]);
  expect((await etat('H'))[0]).toBe(600_000);
  expect((await etat('H'))[2]).toBe(230_000); // 400 000 F versés, 30 000 F repartis
  for (const p of [direction, demandeur, collegue, ancienne]) await p.context().close();
});

// ------------------------------------------------------------------ G2 : deux clics, une réponse perdue, deux personnes

test('[G] double clic : une seule demande', async ({ browser }) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-G');
  await reduire(p, '5000', 'PIECE-DOUBLE');
  await dansTiroir(p).getByRole('button', { name: 'Réduire le frais' }).dblclick();
  await expect(p.locator('[data-suite]')).toBeVisible();
  expect((await demandes('G')).filter((d: any) => d.document === 'PIECE-DOUBLE')).toHaveLength(1);
  await p.context().close();
});

test('[G] réponse perdue : la page rechargée garde la clé, et le même envoi ne se fait pas deux fois', async ({
  browser,
}) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-G');
  const siennes = async () => (await demandes('G')).filter((d: any) => d.document === 'PIECE-PERDUE');
  await p.route('**' + ROUTE, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await reduire(p, '6000', 'PIECE-PERDUE');
  await envoyer(p, 'Réduire le frais');
  await attendreRefus(p, /Pas de réponse du serveur/);
  expect(await siennes()).toHaveLength(1);
  await p.unroute('**' + ROUTE);
  await p.reload();
  await p.getByRole('button', { name: /^Réduire/ }).click();
  await expect(dansTiroir(p).locator('[data-attente]')).toBeVisible();
  await expect(dansTiroir(p).getByLabel('Montant à retirer')).toHaveValue('6000');
  // Un poste se partage : le motif n'est pas resté dans l'onglet.
  expect(await p.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toMatch(/motif/);
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Geste commercial, redit');
  await envoyer(p, 'Réduire le frais');
  await expect(p.locator('[data-suite]')).toBeVisible();
  expect(await siennes()).toHaveLength(1);
  // La réponse est venue : le prochain geste est un autre geste.
  await p.getByRole('button', { name: /^Réduire/ }).click();
  await expect(dansTiroir(p).locator('[data-attente]')).toBeHidden();
  await expect(dansTiroir(p).getByLabel('Montant à retirer')).toHaveValue('');
  await p.context().close();
});

test('[G] deux personnes sur la même demande : la seconde n’applique rien deux fois', async ({ browser }) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/ajuster?matricule=RF-G17-G');
  await reduire(p, '80000', 'PIECE-DEUX');
  await envoyer(p, 'Réduire le frais');
  await suite(p, /la direction doit approuver/);
  const [avant] = await etat('G');
  const direction = await page(browser, 'direction', '/scolarite/a-approuver');
  const ligne = direction.locator('[data-demande]').filter({ hasText: 'PIECE-DEUX' });
  await ligne.getByRole('button', { name: /^Refuser/ }).click();
  // Pendant ce temps, le demandeur la retire.
  await p.goto(`${RH}/scolarite/a-approuver`);
  await p
    .locator('[data-demande]')
    .filter({ hasText: 'PIECE-DEUX' })
    .getByRole('button', { name: /^Retirer/ })
    .click();
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Je me suis trompé');
  await envoyer(p, 'Refuser la demande');
  await suite(p, /Le frais n’a pas bougé/);
  await dansTiroir(direction).getByLabel('Pourquoi ?').fill('Pas justifié');
  await envoyer(direction, 'Refuser la demande');
  await attendreRefus(direction, /au statut « Refusé »/);
  expect((await etat('G'))[0]).toBe(avant);
  await p.context().close();
  await direction.context().close();
});

test('[G] la même remise posée par deux personnes, chacune sur sa page : la seconde relit', async ({ browser }) => {
  const [une, deux] = await Promise.all(
    ([DEMANDEUR, COLLEGUE] as const).map((c) => page(browser, c, '/scolarite/ajuster?matricule=RF-G17-G')),
  );
  await reduire(une, '70000', 'PIECE-CROISEE');
  await reduire(deux, '70000', 'PIECE-CROISEE');
  await envoyer(une, 'Réduire le frais');
  await suite(une, /la direction doit approuver/);
  await envoyer(deux, 'Réduire le frais');
  await attendreRefus(deux, /quelqu’un y a peut-être déjà fait ce geste\. Rien n’est parti/);
  expect((await demandes('G')).filter((d: any) => d.document === 'PIECE-CROISEE')).toHaveLength(1);
  await une.context().close();
  await deux.context().close();
});

test('[G] la date de départ a changé depuis la lecture : qui confirme la relit', async ({ browser }) => {
  const proposer = async (jours: number) => {
    const p = await page(browser, DEMANDEUR, '/scolarite/arrets?matricule=RF-G17-B');
    await p.getByRole('button', { name: /^(Il s’en va|Corriger la date)/ }).click();
    await dansTiroir(p).getByLabel('Son dernier jour').fill(jourDans(jours));
    await dansTiroir(p).getByLabel('Pourquoi ?').fill('Il part');
    await dansTiroir(p).getByLabel('Pièce').fill('LETTRE-3');
    await envoyer(p, 'Proposer l’arrêt');
    await suite(p, /une autre personne confirme/);
    await p.context().close();
  };
  await proposer(-2);
  const direction = await page(browser, 'direction', '/scolarite/arrets?matricule=RF-G17-B');
  await direction.getByRole('button', { name: /^Confirmer/ }).click();
  await proposer(-1); // même période, même montant : seule la date change
  await envoyer(direction, 'Approuver');
  await attendreRefus(direction, /La date de départ a changé : c’est maintenant le .*Rien n’est confirmé/);
  expect((await demandes('B', 'À approuver'))[0]).toMatchObject({ kind: 'Arrêt', stop_date: jourDans(-1) });
  await direction.context().close();
});

test('[L8] la direction lit ce qui s’est fait sans elle, avec un total par personne', async ({ browser }) => {
  const p = await page(browser, 'direction', '/scolarite/a-approuver');
  const bloc = p.locator('[data-bloc="sans-vous"]');
  const siennes = (await base.lire(`${API}.fee_adjustments.list_adjustments`, { status: 'Appliqué' })).filter(
    (d: any) => d.kind === 'Remise' && !d.approved_by && d.requested_by === adresse(DEMANDEUR),
  );
  const total = siennes.reduce((t: number, d: any) => t + d.amount, 0);
  expect(total).toBeGreaterThan(0);
  const sien = bloc.locator(`[data-personne="${adresse(DEMANDEUR)}"]`);
  await expect(sien.locator('[data-sorte="Remise"]')).toContainText(franc(total));
  await expect(sien.locator('[data-sorte="Remboursement"]')).toContainText(franc(30_000));
  await expect(bloc.locator(`[data-personne="${adresse(COLLEGUE)}"]`)).toContainText('Arrêt, défait');
  await sien.getByText('Voir chaque geste').click();
  await expect(sien.locator('details')).toContainText('Essai Rf-g Ajuste');
  // Un versement annulé, un frais refait et la remise qu'il emporte : la direction ne les a pas vus passer.
  const collegue = bloc.locator(`[data-personne="${adresse(COLLEGUE)}"]`);
  await expect(collegue.locator('[data-sorte="Versement annulé"]')).toContainText(franc(45_000));
  await expect(collegue.locator('[data-sorte="Frais refait"]')).toContainText(franc(590_000));
  await collegue.getByText('Voir chaque geste').click();
  await expect(collegue.locator('details')).toContainText('Posé au mauvais étudiant');
  await expect(collegue.locator('[data-precision]').filter({ hasText: 'perdu avec l’ancien frais' })).toContainText(
    `accordée par ${adresse(COLLEGUE)}`,
  );
  // Rien de ce que la direction a approuvé, rien de ce qu'elle a fait, rien sans auteur.
  await expect(bloc.locator('details li').filter({ hasText: adresse('direction') })).toHaveCount(0);
  await expect(bloc.locator('[data-personne=""], [data-personne*="direction"]')).toHaveCount(0);
  await p.context().close();
  const finance = await page(browser, DEMANDEUR, '/scolarite/a-approuver');
  await expect(finance.locator('[data-bloc="sans-vous"]')).toHaveCount(0);
  await finance.context().close();
});

test('[G] le montant a changé depuis la lecture : rien ne s’applique, la page se relit', async ({ browser }) => {
  const p = await page(browser, DEMANDEUR, '/scolarite/arrets?matricule=RF-G17-C');
  await p.getByRole('button', { name: /^Il s’en va/ }).click();
  await dansTiroir(p).getByLabel('Son dernier jour').fill(jourDans(0));
  await dansTiroir(p).getByLabel('Pourquoi ?').fill('Il part');
  await dansTiroir(p).getByLabel('Pièce').fill('LETTRE-2');
  await envoyer(p, 'Proposer l’arrêt');
  await suite(p, franc(300_000));
  const direction = await page(browser, 'direction', '/scolarite/arrets');
  await direction
    .locator('[data-demande]')
    .filter({ hasText: 'RF-G17-C' })
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  const { name } = await fraisDe('C');
  await base.appeler(`${API}.fee_adjustments.request_adjustment`, {
    fee_name: name,
    kind: 'Remise',
    amount: 20_000,
    reason: 'Entre deux',
    document: 'PIECE-4',
    request_key: `essai-${Date.now()}`,
  });
  await envoyer(direction, 'Approuver');
  await attendreRefus(direction, /Rien n’est fait\. Le montant a changé/);
  expect((await fraisDe('C')).grand_total).toBe(580_000);
  await p.context().close();
  await direction.context().close();
});

// ------------------------------------------------------------------ G3 et G5 : qui peut, qui ne voit rien

test('[G3] la direction lit tout, et n’a aucun bouton de la finance', async ({ browser }) => {
  const p = await page(browser, 'direction', '/scolarite/ajuster?matricule=RF-G17-G');
  await expect(p.locator('[data-frais]').first()).toBeVisible();
  await expect(p.getByRole('button', { name: /^(Réduire|Ajouter|Défaire)/ })).toHaveCount(0);
  await p.goto(`${RH}/scolarite/arrets?matricule=RF-G17-G`);
  await expect(p.getByRole('button', { name: /^(Il s’en va|Il revient)/ })).toHaveCount(0);
  await p.goto(`${RH}/scolarite/rembourser`);
  await expect(p.getByRole('button', { name: /^(Demander|Payer|L’argent est revenu)/ })).toHaveCount(0);
  await p.goto(`${RH}/scolarite/candidats`);
  await expect(p.locator('[data-paiement]').first()).toBeVisible();
  await expect(p.getByRole('button', { name: /^Annuler/ })).toHaveCount(0);
  await p.context().close();
});

test('[G5] un salarié, la RH, un responsable de filière : aucune de ces pages, aucun nom d’étudiant', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const PAGES = ['ajuster', 'arrets', 'a-approuver', 'rembourser', 'avoirs', 'candidats'];
  for (const compte of ['salarie', 'gestrh', 'filiere', 'paie'] as const) {
    const p = await ouvrir(browser, RH, compte);
    for (const nom of PAGES) {
      const rep = await forcer(p, `/scolarite/${nom}?matricule=RF-G17-A`);
      expect.soft(rep.ou, `${compte}, ${nom}`).not.toMatch(/scolarite|connexion/); // ramené chez lui, session ouverte
      expect.soft(rep.texte, `${compte}, ${nom}`).not.toMatch(/Ajuste|RF-G17/);
    }
    const geste = await forcer(p, ROUTE, { geste: 'payer_rendu', remboursement: 'x' });
    expect.soft(geste.code, `${compte}, geste`).toBe(403);
    await p.context().close();
  }
});

// ------------------------------------------------------------------ les candidats

test('[L7] un paiement de candidat s’annule, par une autre personne que celle qui l’a saisi', async ({ browser }) => {
  const ancienne = await page(browser, 'compta2', '/scolarite/candidats?dossier=RF-G17');
  const p = await page(browser, DEMANDEUR, '/scolarite/candidats?dossier=RF-G17');
  const sien = p.locator('[data-paiement]').filter({ hasText: 'RF-G17-K1' });
  await expect(sien).toContainText('Vous l’avez saisi ou validé');
  await expect(sien.getByRole('button')).toHaveCount(0);
  await p
    .locator('[data-paiement]')
    .filter({ hasText: 'RF-G17-K2' })
    .getByRole('button', { name: /^Annuler/ })
    .click();
  await dansTiroir(p).getByLabel('Précisez').fill('Saisi deux fois');
  await envoyer(p, 'Annuler le paiement');
  await attendreRefus(p, /À choisir : où est l’argent/);
  await dansTiroir(p).getByLabel('L’argent n’est jamais entré').check();
  await envoyer(p, 'Annuler le paiement');
  await suite(p, /25\s000\sF.*Rien n’est à rendre/s);
  const [du] = await base.liste('Applicant Fee', { applicant_id: 'RF-G17-K2' }, ['name', 'outstanding_amount']);
  expect(du.outstanding_amount).toBe(25_000);
  await p.context().close();
  // Une page ancienne, chez une autre personne : l'écran ne dit pas de rendre l'argent une seconde fois.
  await ancienne
    .locator('[data-paiement]')
    .filter({ hasText: 'RF-G17-K2' })
    .getByRole('button', { name: /^Annuler/ })
    .click();
  await dansTiroir(ancienne).getByLabel('Le candidat reprend son argent').check();
  await dansTiroir(ancienne).getByLabel('Précisez').fill('Il se retire');
  await envoyer(ancienne, 'Annuler le paiement');
  await suite(ancienne, /déjà annulé par rf-g-ajuste.*Ne rendez rien au candidat sans parler/s);
  await expect(ancienne.locator('[data-suite]')).not.toContainText('Rendez-lui');
  await ancienne.context().close();
});

// ------------------------------------------------------------------ téléphone, clavier, chaque rôle seul

test('[360] toutes les pages tiennent sur un téléphone, pour chaque rôle seul ; un tiroir s’ouvre et se ferme au clavier', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const PAGES = [
    'ajuster?matricule=RF-G17-G',
    'arrets?matricule=RF-G17-D2',
    'arrets',
    'a-approuver',
    'rembourser',
    'avoirs?matricule=RF-G17-F',
    'candidats',
  ];
  for (const compte of ['compta', 'rolechef', 'direction'] as const) {
    const p = await ouvrir(browser, RH, compte);
    await p.setViewportSize({ width: 360, height: 780 });
    for (const nom of PAGES) {
      await p.goto(`${RH}/scolarite/${nom}`);
      await expect.soft(p.locator('h1'), `${compte}, ${nom}`).toBeVisible();
      const largeur = await p.evaluate(() => document.documentElement.scrollWidth);
      expect.soft(largeur, `${compte}, ${nom}`).toBe(360);
      await expect
        .soft(p.getByText('Rien à lire pour l’instant'), `${compte}, ${nom}`)
        .toHaveCount(compte === 'rolechef' && nom === 'candidats' ? 1 : 0);
    }
    if (compte === 'compta') {
      await p.goto(`${RH}/scolarite/ajuster?matricule=RF-G17-G`);
      await p.getByRole('button', { name: /^Réduire/ }).focus();
      await p.keyboard.press('Enter');
      await expect(dansTiroir(p)).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(dansTiroir(p)).toHaveCount(0);
    }
    await p.context().close();
  }
});
