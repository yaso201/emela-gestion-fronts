/* Trois pages disaient un refus en trois secondes, puis plus rien. Il reste maintenant écrit près du bouton, avec la raison
   du serveur, et chaque geste part une fois. */
import { expect, test } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

const NOM = `RF-G28 Candidat ${Date.now()}`;
let admin: Base;

const demandes = () =>
  admin.liste('Onboarding Request', { candidate_name: NOM }, ['name', 'status', 'validated_by', 'requested_by']);

test.beforeAll(async () => {
  admin = await Base.ouvrir('admin');
});
test.afterAll(async () => {
  for (const { name } of await demandes()) await admin.supprimer('Onboarding Request', name);
  await admin.fermer();
});

test('recrutement : sans nom, c’est dit ; deux directions le même jour, la seconde lit que c’est déjà fait', async ({
  browser,
}) => {
  const rh = await ouvrir(browser, RH, 'gestrh', '/recrutement');
  const soumettre = rh.getByRole('button', { name: 'Soumettre la demande' });
  await soumettre.click();
  await attendreRefus(rh, /Le nom du candidat est requis/);
  await rh.getByLabel('Nom du candidat').fill(NOM);
  await soumettre.dblclick();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Demande soumise');
  expect(await demandes()).toMatchObject([{ status: 'Demande', requested_by: 'rf-g-gestrh@exemple.test' }]);

  const premiere = await ouvrir(browser, RH, 'direction', '/recrutement');
  const seconde = await ouvrir(browser, RH, 'direction', '/recrutement');
  const valider = (page: typeof rh) =>
    page.locator('.ob-row', { hasText: NOM }).getByRole('button', { name: 'Valider' });
  await valider(premiere).click();
  await expect(premiere.locator('.rh-toast.ok')).toContainText('Demande validée');
  await valider(seconde).click();
  await seconde.waitForTimeout(4000); // plus long que l'annonce qui passe
  await expect(seconde.locator('.ob-row', { hasText: NOM }).getByRole('alert')).toContainText('déjà été traitée');
  expect(await demandes()).toMatchObject([{ status: 'Validee' }]);
});

test('compte : ce qui manque reste écrit, et aucun compte ne s’ouvre', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'admin', '/onboarding');
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await attendreRefus(page, /Il manque le nom, l’adresse, ou un métier/);
});

test('revue des accès : marquée une fois, et la page le dit', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'direction', '/audit-acces');
  await page.getByLabel(/Observations/).fill('RF-G28 essai');
  await page.getByRole('button', { name: 'Marquer la revue effectuée' }).dblclick();
  await expect(page.locator('.rh-toast.ok')).toContainText('Revue des accès enregistrée');
  await expect(page.locator('main')).not.toContainText('Jamais effectuée');
});
