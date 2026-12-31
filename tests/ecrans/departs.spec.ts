/* Un départ : demandé, accordé, soldé, payé, puis ses documents. Quatre personnes, et la base relue à chaque pas.
   Contrat : corpus, gestion/G19/CONTRAT-API-DEPARTS.md. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererMois, ouvrir, PDF, RH } from './outils';
import type { Periode } from './outils';

const API = 'benin_hr.api.departs';
const MOTIF = 'Parcours d’écran';
const NOM = 'Rf-g Partant';
const JOUR = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' });
const MOIS: Periode = { period_year: JOUR.slice(0, 4), period_month: JOUR.slice(5, 7) };
const piece = (name: string) => ({ name, mimeType: 'application/pdf', buffer: PDF });
let rh: Base;
let paie: Base;
let partant: string;

const departs = async (): Promise<any[]> =>
  (await rh.lire(`${API}.list_departures`)).departures.filter((d: any) => d.employee === partant);
const vivant = async () => (await departs()).find((d) => ['Demande', 'Approuve'].includes(d.status));
const lu = async (nom: string) => paie.lire(`${API}.get_departure`, { depart: nom });

/** La personne revient par les gestes du serveur : le mois est annulé, puis le départ, à deux. */
async function nettoyer(): Promise<void> {
  await libererMois(MOIS);
  const d = await vivant();
  if (!d) return;
  if (!d.cancel_requested_by)
    await rh.appeler(`${API}.request_cancellation`, { depart: d.name, reason: MOTIF, seen: d.modified });
  const reste = await vivant();
  if (!reste) return;
  const direction = await Base.ouvrir('direction');
  await direction.appeler(`${API}.decide_cancellation`, {
    depart: reste.name,
    decision: 'approve',
    seen: reste.modified,
    reason: MOTIF,
  });
  await direction.fermer();
}
test.beforeAll(async () => {
  [rh, paie] = [await Base.ouvrir('gestrh'), await Base.ouvrir('gestpaie')];
  [{ name: partant }] = await rh.liste('Employee', { last_name: 'Partant' });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(async () => {
  await rh.fermer();
  await paie.fermer();
});

const page = (nom: string) => `/separations?depart=${nom}`;
async function agir(
  ecran: Page,
  bouton: string,
  tiroir: string,
  remplir?: (t: ReturnType<Page['getByRole']>) => Promise<void>,
) {
  await ecran.getByRole('button', { name: bouton, exact: true }).click();
  const t = ecran.getByRole('dialog', { name: tiroir });
  await remplir?.(t);
  return t;
}

test('[P22] un départ : demandé, accordé, soldé, payé, et le certificat remis', async ({ browser }) => {
  test.setTimeout(180_000);
  const gestrh = await ouvrir(browser, RH, 'gestrh', '/separations');
  let tiroir = await agir(gestrh, 'Enregistrer un départ', 'Enregistrer un départ', async (t) => {
    await t.getByLabel('Qui part ?').fill(NOM);
    await t.getByRole('button', { name: new RegExp(partant) }).click();
    await t.getByLabel('Sorte de départ').selectOption('Demission');
    await t.getByLabel('Dernier jour de travail').fill(JOUR);
    await t.getByLabel('Motif', { exact: true }).fill(MOTIF);
  });
  // Ce qui attend la personne se lit avant d'envoyer, et rien ne part sans la lettre.
  await expect(tiroir.locator('#depart-avant')).toContainText(/congé/i);
  await tiroir.getByRole('button', { name: 'Enregistrer ce départ' }).click();
  await attendreRefus(gestrh, /[Pp]ièce/);
  await tiroir.getByLabel('Pièce du départ').setInputFiles(piece('lettre.pdf'));
  await tiroir.getByRole('button', { name: 'Enregistrer ce départ' }).dblclick();
  await expect.poll(async () => (await vivant())?.status).toBe('Demande');
  const { name: nom } = await vivant();
  expect((await departs()).filter((d) => d.status === 'Demande')).toHaveLength(1);

  // Qui demande ne décide pas.
  await gestrh.goto(RH + page(nom));
  await expect(gestrh.getByRole('heading', { name: NOM })).toBeVisible();
  await expect(gestrh.getByRole('button', { name: 'Accorder ce départ' })).toHaveCount(0);
  const direction = await ouvrir(browser, RH, 'direction', page(nom));
  await expect(direction.locator('main')).toContainText('À régler avant son dernier jour');
  tiroir = await agir(direction, 'Accorder ce départ', 'Accorder ce départ');
  await tiroir.getByRole('button', { name: 'Accorder ce départ' }).dblclick();
  await expect.poll(async () => (await vivant())?.status).toBe('Approuve');
  const { contract } = await rh.document('Depart Salarie', nom);
  expect((await rh.document('Localized Contract', contract)).termination_date).toBe(JOUR);

  // Le solde : le logiciel ne calcule rien, la pièce le dit, une autre personne l'approuve.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie', page(nom));
  tiroir = await agir(gestpaie, 'Saisir le solde', 'Saisir le solde de tout compte', async (t) => {
    await expect(t).toContainText('Ce logiciel ne calcule aucun de ces montants');
    const conges = t.getByRole('group', { name: /ongés/ });
    await conges.getByLabel('Montant brut, en francs').fill('90 000');
    await conges.getByLabel('Nombre de jours payés').fill('9');
    await conges.getByRole('checkbox', { name: /Imposé/ }).check();
    await conges.getByRole('checkbox', { name: /Soumis à la CNSS/ }).check();
  });
  await tiroir.getByRole('button', { name: 'Saisir ce solde' }).click();
  await attendreRefus(gestpaie, /calcul|règle|source/i);
  expect((await lu(nom)).settlement_status).toBe('A saisir');
  await tiroir.getByLabel(/D’après quoi/).fill('Neuf jours à dix mille francs');
  await tiroir.getByLabel('Votre calcul').setInputFiles(piece('calcul.pdf'));
  await tiroir.getByRole('button', { name: 'Saisir ce solde' }).dblclick();
  await expect.poll(async () => (await lu(nom)).settlement_status).toBe('Demande');
  expect((await lu(nom)).lines).toMatchObject([{ kind: 'Conges', amount: 90000, days: 9, taxable: 1, social: 1 }]);
  await gestpaie.reload();
  await expect(gestpaie.getByRole('button', { name: 'Approuver ce solde' })).toHaveCount(0);

  // Le gestionnaire RH voit qu'un solde attend, jamais ses montants.
  await gestrh.reload();
  await expect(gestrh.locator('main')).toContainText('Solde de tout compte');
  await expect(gestrh.locator('main')).not.toContainText(/90\s000/);

  const finance = await ouvrir(browser, RH, 'finance', page(nom));
  await expect(finance.locator('main')).toContainText(/90\s000\sF/);
  tiroir = await agir(finance, 'Approuver ce solde', 'Approuver ce solde');
  await tiroir.getByRole('button', { name: 'Approuver ce solde' }).dblclick();
  await expect.poll(async () => (await lu(nom)).settlement_status).toBe('Approuve');

  // La paie du mois porte le solde, ligne à ligne.
  const campagne = await amenerMois(MOIS, 'Generee');
  const [{ name: bulletin }] = await paie.liste('Payroll Slip', { payroll_run: campagne, employee: partant });
  const { components, gross_salary } = await paie.document('Payroll Slip', bulletin);
  expect(components.filter((c: any) => c.amount === 90000)).toHaveLength(1);
  expect(gross_salary).toBeGreaterThan(90000);

  // Payé, il ne s'annule plus ; ses documents se font, une seule fois.
  await gestrh.reload();
  await expect(gestrh.getByRole('button', { name: 'La personne reste : annuler' })).toHaveCount(0);
  await gestrh.getByRole('button', { name: /Certificat de travail/ }).click();
  tiroir = gestrh.getByRole('dialog', { name: 'Faire ce document' });
  await tiroir.getByRole('button', { name: 'Faire ce document' }).click();
  await expect.poll(async () => Boolean((await lu(nom)).certificate_on)).toBe(true);
  await gestpaie.reload();
  await gestpaie.getByRole('button', { name: /Reçu pour solde/ }).click();
  tiroir = gestpaie.getByRole('dialog', { name: 'Faire ce document' });
  await tiroir.getByRole('button', { name: 'Faire ce document' }).click();
  await expect.poll(async () => Boolean((await lu(nom)).receipt_on)).toBe(true);
  await gestpaie.reload();
  for (const [ecran, sorte, status] of [
    [gestrh, 'certificate', 200],
    [gestpaie, 'receipt', 200],
    [gestrh, 'receipt', 403],
  ] as const) {
    const r = await ecran.request.get(`${RH}/api/separations/piece?depart=${nom}&sorte=${sorte}`);
    expect(r.status(), sorte).toBe(status);
    if (status === 200) expect((await r.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }
});

test('la direction refuse avec un motif ; un départ accordé s’annule à deux', async ({ browser }) => {
  test.setTimeout(120_000);
  const demander = async () => {
    await rh.appeler(`${API}.request_departure`, {
      employee: partant,
      departure_type: 'Demission',
      last_day: JOUR,
      reason: MOTIF,
      document: await rh.deposer('lettre-essai.pdf'),
    });
    return (await vivant()).name;
  };
  const premier = await demander();
  const direction = await ouvrir(browser, RH, 'direction', page(premier));
  let tiroir = await agir(direction, 'Refuser', 'Refuser ce départ');
  await tiroir.getByRole('button', { name: 'Refuser ce départ' }).click();
  await attendreRefus(direction, /[Pp]ourquoi/);
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Refuser ce départ' }).click();
  await expect.poll(async () => (await departs()).find((d) => d.name === premier)?.status).toBe('Rejete');

  const second = await demander();
  await direction.goto(RH + page(second));
  tiroir = await agir(direction, 'Accorder ce départ', 'Accorder ce départ');
  await tiroir.getByRole('button', { name: 'Accorder ce départ' }).click();
  await expect.poll(async () => (await vivant())?.status).toBe('Approuve');
  const { contract } = await rh.document('Depart Salarie', second);

  const gestrh = await ouvrir(browser, RH, 'gestrh', page(second));
  tiroir = await agir(gestrh, 'La personne reste : annuler', 'Annuler ce départ', (t) =>
    t.getByLabel('Pourquoi ?').fill(MOTIF),
  );
  await tiroir.getByRole('button', { name: 'Demander l’annulation' }).click();
  await expect.poll(async () => Boolean((await vivant())?.cancel_requested_by)).toBe(true);
  await direction.reload();
  tiroir = await agir(direction, 'Annuler ce départ', 'Garder la personne');
  await tiroir.getByRole('button', { name: 'Annuler ce départ' }).click();
  await expect.poll(async () => (await departs()).find((d) => d.name === second)?.status).toBe('Annule');
  expect((await rh.document('Localized Contract', contract)).termination_date).toBeFalsy();
});

test('les départs sont fermés à qui n’y a pas droit', async ({ browser }) => {
  for (const compte of ['salarie', 'compta'] as const) {
    const ecran = await ouvrir(browser, RH, compte, '/separations');
    await expect(ecran.getByRole('heading', { name: 'Départs', exact: true })).toHaveCount(0);
    const r = await ecran.request.post(`${RH}/api/separations/geste`, {
      data: { geste: 'accorder', depart: 'X', vu: 'X' },
      headers: { Origin: RH },
    });
    expect(r.status()).toBeGreaterThanOrEqual(400);
  }
});
