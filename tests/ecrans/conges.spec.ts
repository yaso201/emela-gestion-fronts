/* Congé : la demande part de l'accueil ou du calendrier, le responsable la trouve et
   tranche, le salarié voit la décision. Chaque effet est relu dans la base. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ESS, ouvrir, RH } from './outils';

const ESSAI = 'Parcours d’écran';
const CHAMPS = ['name', 'status', 'docstatus', 'from_date', 'to_date', 'total_leave_days'];
let rh: Base;

const VIVANTES = { description: ESSAI, docstatus: ['<', 2] };

/** Libère les dates des essais : une demande tranchée s'annule, une demande ouverte se supprime. */
async function nettoyer(): Promise<void> {
  // Relue à chaque fois : annuler une part d'un congé à cheval sur deux années annule l'autre.
  for (let d; ([d] = await rh.liste('Leave Application', VIVANTES, ['name', 'docstatus'])), d; ) {
    if (d.docstatus === 1) await rh.modifier('Leave Application', d.name, { docstatus: 2 });
    else await rh.supprimer('Leave Application', d.name);
  }
}
const demandes = (du: string) => rh.liste('Leave Application', { ...VIVANTES, from_date: du }, CHAMPS);

test.beforeAll(async () => {
  rh = await Base.ouvrir('gestrh');
  await nettoyer();
});
test.afterAll(async () => {
  await nettoyer();
  await rh.fermer();
});

async function demander(page: Page, du: string, au: string): Promise<void> {
  await page.locator('[data-drawer-open="drawer-conge"]').first().click();
  await page.getByLabel('Du', { exact: true }).fill(du);
  await page.getByLabel('Au', { exact: true }).fill(au);
  await page.getByLabel(/Motif/).fill(ESSAI);
  // Double clic : le bouton ne doit partir qu'une fois.
  await page.getByRole('button', { name: 'Envoyer la demande' }).dblclick();
}

const DEPARTS = [
  { nom: 'accueil', page: '/', du: '2027-04-12', au: '2027-04-14' },
  { nom: 'calendrier', page: '/calendrier', du: '2027-06-07', au: '2027-06-08' },
];
for (const depart of DEPARTS) {
  test(`[P04] ${depart.nom} → décision : la demande est en base, le responsable accepte, le salarié le voit`, async ({
    browser,
  }) => {
    const salarie = await ouvrir(browser, ESS, 'salarie', depart.page);
    await demander(salarie, depart.du, depart.au);
    await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande de congé transmise');

    const [posee, ...doublons] = await demandes(depart.du);
    expect(doublons).toHaveLength(0);
    expect(posee).toMatchObject({ status: 'Open', docstatus: 0, to_date: depart.au });

    const responsable = await ouvrir(browser, RH, 'responsable', '/validation');
    const ligne = responsable.locator(`[data-demande="${posee.name}"]`);
    await expect(ligne).toBeVisible();
    await ligne.getByRole('button', { name: /^Approuver/ }).click();
    await expect(ligne).toContainText('Congé approuvé');
    expect((await demandes(depart.du))[0]).toMatchObject({ status: 'Approved', docstatus: 1 });

    await salarie.goto(`${ESS}/conges`);
    await expect(salarie.locator(`[data-conge="${posee.name}"]`)).toContainText(/Approuvé|Validé|Accordé/i);
  });
}

test('[G28] « Demandes à valider » : le premier clic relit, le second décide, et des jours recomptés restent à lire', async ({
  browser,
}) => {
  const salarie = await ouvrir(browser, ESS, 'salarie', '/calendrier');
  await demander(salarie, '2027-09-06', '2027-09-08');
  await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande de congé transmise');
  const [posee] = await demandes('2027-09-06');

  const page = await ouvrir(browser, RH, 'rh', '/demandes');
  let envois = 0;
  const phrase = 'Jours recomptés à l’accord, d’après le calendrier : 2 au lieu de 3.';
  // La vraie réponse du serveur, et la phrase qu'il y joint quand un férié s'est ajouté depuis la demande.
  await page.route('**/api/validations/conge', async (route) => {
    envois += 1;
    const reponse = await route.fetch();
    await route.fulfill({ response: reponse, json: { ...(await reponse.json()), recounted: phrase } });
  });
  await page.locator(`[data-name="${posee.name}"][data-approve="true"]`).click();
  const relire = page.getByRole('dialog', { name: 'Accorder cette demande' });
  await expect(relire).toContainText('du 06/09/2027 au 08/09/2027, 3 j');
  await expect(relire.locator('[data-envoyer]')).toHaveText('Approuver');
  await relire.getByRole('button', { name: 'Revenir' }).click();
  await expect(relire).toBeHidden();
  expect(envois).toBe(0);
  expect((await demandes('2027-09-06'))[0]).toMatchObject({ status: 'Open', docstatus: 0 });

  await page.locator(`[data-name="${posee.name}"][data-approve="true"]`).click();
  await relire.locator('[data-envoyer]').dblclick();
  await expect(page.locator('main [data-suite]')).toHaveText(phrase);
  await expect(page.locator(`[data-name="${posee.name}"]`)).toHaveCount(0);
  expect(envois).toBe(1);
  expect((await demandes('2027-09-06'))[0]).toMatchObject({ status: 'Approved', docstatus: 1 });
});

test('[P04] calendrier → décision : la demande est en base, le responsable refuse, le salarié le voit', async ({
  browser,
}) => {
  const salarie = await ouvrir(browser, ESS, 'salarie', '/calendrier');
  await demander(salarie, '2027-04-19', '2027-04-20');
  await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande de congé transmise');
  const [posee, ...doublons] = await demandes('2027-04-19');
  expect(doublons).toHaveLength(0);
  expect(posee.status).toBe('Open');

  const responsable = await ouvrir(browser, RH, 'responsable', '/validation');
  const ligne = responsable.locator(`[data-demande="${posee.name}"]`);
  await ligne.getByRole('button', { name: /^Refuser/ }).click();
  await expect(ligne).toContainText('Congé refusé');
  expect((await demandes('2027-04-19'))[0]).toMatchObject({ status: 'Rejected', docstatus: 1 });

  await salarie.goto(`${ESS}/conges`);
  await expect(salarie.locator(`[data-conge="${posee.name}"]`)).toContainText(/Refusé/i);
});

test('[P04] refus au salarié : des dates déjà demandées, dit en français, sans seconde demande en base', async ({
  browser,
}) => {
  const salarie = await ouvrir(browser, ESS, 'salarie');
  await demander(salarie, '2027-04-26', '2027-04-27');
  await expect(salarie.locator('.hr-toast.ok')).toBeVisible();
  await salarie.goto(`${ESS}/calendrier`);
  await demander(salarie, '2027-04-26', '2027-04-27');
  await attendreRefus(salarie, /déjà une demande de congé/);
  expect(await demandes('2027-04-26')).toHaveLength(1);
});

test('[P04] refus au responsable : au-delà de son seuil, la raison s’affiche et la demande reste ouverte', async ({
  browser,
}) => {
  const salarie = await ouvrir(browser, ESS, 'salarie');
  await demander(salarie, '2027-05-03', '2027-05-14');
  await expect(salarie.locator('.hr-toast.ok')).toBeVisible();
  const [longue] = await demandes('2027-05-03');

  const responsable = await ouvrir(browser, RH, 'responsable', '/validation');
  const ligne = responsable.locator(`[data-demande="${longue.name}"]`);
  await ligne.getByRole('button', { name: /^Approuver/ }).click();
  await attendreRefus(responsable, /\S/);
  await expect(ligne.getByRole('button', { name: /^Approuver/ })).toBeEnabled();
  expect((await demandes('2027-05-03'))[0]).toMatchObject({ status: 'Open', docstatus: 0 });
});

test('[P04] refus au responsable : une demande déjà tranchée ailleurs ne se refuse pas une seconde fois', async ({
  browser,
}) => {
  const salarie = await ouvrir(browser, ESS, 'salarie');
  await demander(salarie, '2027-05-24', '2027-05-25');
  await expect(salarie.locator('.hr-toast.ok')).toBeVisible();
  const [demande] = await demandes('2027-05-24');

  // La page reste ouverte pendant que la demande est acceptée par une autre voie.
  const responsable = await ouvrir(browser, RH, 'responsable', '/validation');
  const ligne = responsable.locator(`[data-demande="${demande.name}"]`);
  await expect(ligne).toBeVisible();
  const autreVoie = await Base.ouvrir('responsable');
  await autreVoie.appeler('benin_hr.api.self_requests.decide_conge', { name: demande.name, approve: 1 });
  await autreVoie.fermer();

  await ligne.getByRole('button', { name: /^Refuser/ }).click();
  await attendreRefus(responsable, /déjà été traité/);
  expect((await demandes('2027-05-24'))[0]).toMatchObject({ status: 'Approved', docstatus: 1 });
});

test('[P25] un congé à cheval sur deux années : une demande, une décision, une ligne', async ({ browser }) => {
  const salarie = await ouvrir(browser, ESS, 'salarie', '/conges');
  // Le compte se lit en entier : ce qui est acquis, et ce que l'année d'avant a laissé ou fait perdre.
  await expect(salarie.locator('.lb-note').first()).toContainText(/Acquis \d+ j/);
  await demander(salarie, '2026-12-31', '2027-01-04');
  await expect(salarie.locator('.hr-toast.ok')).toContainText('Demande de congé transmise');
  // HRMS veut une demande par année : deux en base, une seule pour les personnes.
  const parts = async () => [...(await demandes('2026-12-31')), ...(await demandes('2027-01-01'))];
  expect(await parts()).toMatchObject([
    { status: 'Open', to_date: '2026-12-31', total_leave_days: 1 },
    { status: 'Open', to_date: '2027-01-04', total_leave_days: 4 },
  ]);
  const [{ name: demande }, { name: suite }] = await parts();
  await salarie.goto(`${ESS}/conges`);
  await expect(salarie.locator(`[data-conge="${demande}"]`)).toContainText('5');
  await expect(salarie.locator(`[data-conge="${suite}"]`)).toHaveCount(0);
  // G28 : une ligne aussi dans « Mes demandes », que l'accueil lit. En attente : celle d'un passage d'avant y reste, annulée.
  const entiere = 'Du 31/12/2026 au 04/01/2027 — 5 j';
  await salarie.goto(`${ESS}/demandes`);
  await expect(
    salarie.locator('tr[data-categorie="leave"][data-statut="pending"]').filter({ hasText: entiere }),
  ).toHaveCount(1);

  const responsable = await ouvrir(browser, RH, 'responsable', '/validation');
  const ligne = responsable.locator(`[data-demande="${demande}"]`);
  await expect(responsable.locator(`[data-demande="${suite}"]`)).toHaveCount(0);
  await ligne.getByRole('button', { name: /^Approuver/ }).dblclick();
  await expect(ligne).toContainText('Congé approuvé');
  expect((await parts()).map((d) => [d.status, d.docstatus])).toEqual([
    ['Approved', 1],
    ['Approved', 1],
  ]);
});
