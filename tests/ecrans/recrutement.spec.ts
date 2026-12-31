/* Un salarié entre au dossier : une demande, l'accord de la direction, puis le dossier créé par les ressources humaines. */
import { expect, test } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';

const NOM = `Rf-g Recrue ${Date.now()}`;
let MATRICULE = '';
let rh: Base;

const demandes = () =>
  rh.liste('Onboarding Request', { candidate_name: NOM }, [
    'name',
    'status',
    'requested_by',
    'validated_by',
    'created_employee',
  ]);
const dossiers = () => rh.liste('Employee', { custom_person_id: MATRICULE }, ['name', 'first_name', 'status']);

test.beforeAll(async () => {
  rh = await Base.ouvrir('gestrh');
  // Un matricule libre : les passages d'avant laissent leurs dossiers, et l'horloge retombait parfois sur l'un d'eux.
  do MATRICULE = `PERS-8${String(Math.floor(Math.random() * 1e4)).padStart(4, '0')}`;
  while ((await dossiers()).length);
});
// Resté actif sans contrat, ce dossier compterait dans les contrôles de paie des autres parcours.
test.afterAll(async () => {
  for (const { name } of await dossiers())
    await rh.modifier('Employee', name, {
      status: 'Left',
      relieving_date: new Date(Date.now() + 36e5).toISOString().slice(0, 10),
    });
  await rh.fermer();
});

test('[P02 salarié] demandé, accepté par la direction, puis créé : un seul dossier', async ({ browser }) => {
  const ressources = await ouvrir(browser, RH, 'gestrh', '/recrutement');
  await ressources.getByLabel('Nom du candidat').fill(NOM);
  await ressources.getByRole('button', { name: 'Soumettre la demande' }).click();
  await expect.poll(async () => (await demandes()).map((d) => d.status)).toEqual(['Demande']);
  await ressources.reload();
  const mienne = ressources.locator('.ob-row', { hasText: NOM });
  await expect(mienne).toContainText('Vous avez initié cette demande');
  await expect(mienne.getByRole('button')).toHaveCount(0);

  const direction = await ouvrir(browser, RH, 'direction', '/recrutement');
  await direction.locator('.ob-row', { hasText: NOM }).getByRole('button', { name: 'Valider' }).click();
  await expect.poll(async () => (await demandes())[0].status).toBe('Validee');

  await ressources.reload();
  await mienne.getByRole('button', { name: 'Créer le dossier' }).click();
  const tiroir = ressources.locator('#drawer-create');
  await tiroir.getByLabel(/^Matricule/).fill(MATRICULE);
  await tiroir.getByLabel('Genre').selectOption({ index: 1 });
  await tiroir.getByLabel('Date de naissance').fill('1990-05-12');
  await tiroir.getByRole('button', { name: 'Créer le dossier' }).dblclick();
  await expect.poll(async () => (await demandes())[0].status).toBe('Creee');
  const [dossier, ...doublons] = await dossiers();
  expect(doublons).toHaveLength(0);
  expect(dossier).toMatchObject({ first_name: NOM, status: 'Active' });
  expect((await demandes())[0].created_employee).toBe(dossier.name);
  await direction.reload();
  await expect(direction.locator('.ob-row', { hasText: NOM })).toContainText(`dossier ${dossier.name}`);
});
