/* Embaucher jusqu'au bout, à l'écran : une demande, l'accord de la direction, le dossier et le contrat en une fois, le contrat
   approuvé par une autre personne, puis le premier bulletin. Aucun campus ne répond ici : la paie ne l'attend pas. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererMois, ouvrir, RH } from './outils';
import type { Periode } from './outils';

const PASSAGE = Date.now();
const NOM = `Rf-g Recrue ${PASSAGE}`;
const NOVEMBRE: Periode = { period_year: '2027', period_month: '11' };
let rh: Base;

const demandes = () =>
  rh.liste('Onboarding Request', { candidate_name: NOM }, ['name', 'status', 'validated_by', 'created_employee']);
const dossiers = () => rh.liste('Employee', { first_name: NOM }, ['name', 'status', 'custom_identity_pending']);
const contrats = (employee: string) =>
  rh.liste('Localized Contract', { employee }, ['name', 'status', 'base_salary', 'start_date', 'end_date']);
const ligne = (ecran: Page) => ecran.locator('[data-embauche]', { hasText: NOM });

test.beforeAll(async () => {
  rh = await Base.ouvrir('gestrh');
});
// Resté actif, ce dossier compterait dans les contrôles de paie des autres parcours. Son contrat ne court qu'en novembre.
test.afterAll(async () => {
  await libererMois(NOVEMBRE);
  for (const { name } of await dossiers())
    await rh.modifier('Employee', name, {
      status: 'Left',
      relieving_date: '2027-12-01',
    });
  await rh.fermer();
});

test('[P02 salarié] demandé, accepté, embauché, son contrat approuvé par une autre personne, puis payé', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const ressources = await ouvrir(browser, RH, 'gestrh', '/recrutement');
  await ressources.getByLabel('Nom du candidat').fill(NOM);
  await ressources.getByRole('button', { name: 'Soumettre la demande' }).click();
  await expect.poll(async () => (await demandes()).map((d) => d.status)).toEqual(['Demande']);
  await expect(ressources.locator('.rh-toast.ok')).toContainText('Demande soumise'); // la page s’est rechargée seule
  const mienne = ressources.locator('.ob-row', { hasText: NOM });
  await expect(mienne).toContainText('Vous avez initié cette demande');
  await expect(mienne.getByRole('button')).toHaveCount(0);

  const direction = await ouvrir(browser, RH, 'direction', '/recrutement');
  await direction.locator('.ob-row', { hasText: NOM }).getByRole('button', { name: 'Valider' }).click();
  await expect.poll(async () => (await demandes())[0].status).toBe('Validee');
  await expect(direction.locator('.rh-toast.ok')).toContainText('Demande validée');

  // Une seule porte pour créer le dossier : la page Recrutement y mène.
  await ressources.reload();
  await mienne.getByRole('link', { name: 'Créer le dossier' }).click();
  await ressources.waitForURL('**/onboarding');
  await ressources.getByRole('button', { name: `Créer le dossier de ${NOM}` }).click();
  let tiroir = ressources.getByRole('dialog', { name: 'Créer le dossier' });
  await tiroir.getByLabel('Genre').selectOption({ label: 'Femme' });
  await tiroir.getByLabel('Date de naissance').fill('1990-05-12');
  await tiroir.getByLabel('Sa fonction').selectOption({ index: 1 });
  await tiroir.getByLabel('Sorte de contrat').selectOption('CDD');
  await tiroir.getByLabel('Premier jour').fill('2027-11-01');
  await tiroir.getByLabel('Salaire de base par mois, en francs').fill('300 000');
  await tiroir.getByLabel('Comment la payer').selectOption('Cash');
  const creer = tiroir.getByRole('button', { name: 'Créer le dossier' });
  // Un CDD sans fin est refusé, et rien ne reste à moitié : ni fiche, ni contrat.
  await creer.click();
  await attendreRefus(ressources, /dernier jour/);
  expect(await dossiers()).toHaveLength(0);
  await tiroir.getByLabel(/^Dernier jour/).fill('2027-11-30');
  await creer.dblclick();
  await expect.poll(async () => (await demandes())[0].status).toBe('Creee');
  const [dossier, ...doublons] = await dossiers();
  expect(doublons).toHaveLength(0);
  expect(dossier).toMatchObject({ status: 'Active', custom_identity_pending: 1 });
  expect((await demandes())[0].created_employee).toBe(dossier.name);
  expect(await contrats(dossier.name)).toMatchObject([{ status: 'Brouillon', base_salary: 300000 }]);

  // Qui l'a écrit ne l'approuve pas ; la page dit ce qui manque, et qui l'attend.
  await expect(ligne(ressources)).toContainText('attend l’accord d’une autre personne');
  await expect(ligne(ressources)).toContainText('Son numéro CNSS');
  await expect(ligne(ressources).getByRole('button', { name: /^Approuver/ })).toHaveCount(0);

  await direction.goto(`${RH}/onboarding`);
  await ligne(direction)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  tiroir = direction.getByRole('dialog', { name: 'Approuver le contrat' });
  await expect(tiroir).toContainText(/300\s000\sF par mois/);
  await expect(tiroir).toContainText('du 01/11/2027 au 30/11/2027');
  await tiroir.getByRole('button', { name: 'Approuver ce contrat' }).dblclick();
  await expect.poll(async () => (await contrats(dossier.name)).map((c) => c.status)).toEqual(['Actif']);

  // Le campus n'a rien répondu : la page le dit, et la paie se fait.
  await expect(ligne(direction)).toContainText('Son numéro du campus n’est pas encore arrivé');
  const campagne = await amenerMois(NOVEMBRE, 'Generee');
  const paie = await Base.ouvrir('gestpaie');
  const bulletins = await paie.liste('Payroll Slip', { payroll_run: campagne, employee: dossier.name }, [
    'gross_salary',
    'net_salary',
  ]);
  await paie.fermer();
  // 300 000 F : CNSS 10 800, ITS 31 448 (mandat G04), et rien d'autre en novembre.
  expect(bulletins).toEqual([{ gross_salary: 300000, net_salary: 257752 }]);
});
