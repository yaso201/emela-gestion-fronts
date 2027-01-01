/* Un départ : demandé, accordé, soldé, payé, puis ses documents. Quatre personnes, et la base relue à chaque pas.
   Contrat : corpus, gestion/G19/CONTRAT-API-DEPARTS.md. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  aller,
  amenerMois,
  attendreRefus,
  Base,
  CAISSE,
  libererPaiements,
  ouvrir,
  PDF,
  RH,
  tiroirPose,
} from './outils';
import type { Periode } from './outils';

const API = 'benin_hr.api.departs';
const MOTIF = 'Parcours d’écran';
const NOM = 'Rf-g Sortant';
const JOUR = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' });
const MOIS: Periode = { period_year: JOUR.slice(0, 4), period_month: JOUR.slice(5, 7) };
const piece = (name: string) => ({ name, mimeType: 'application/pdf', buffer: PDF });
let rh: Base;
let paie: Base;
let sortant: string;

const departs = async (): Promise<any[]> =>
  (await rh.lire(`${API}.list_departures`)).departures.filter((d: any) => d.employee === sortant);
const vivant = async () => (await departs()).find((d) => ['Demande', 'Approuve'].includes(d.status));
const lu = async (nom: string) => paie.lire(`${API}.get_departure`, { depart: nom });

/** La personne revient par les gestes du serveur : le mois est annulé, puis le départ, à deux. */
async function nettoyer(): Promise<void> {
  await libererPaiements(MOIS);
  // Un autre parcours a pu émettre un mois d'après : il tient ce départ, et l'accord du solde demande alors pourquoi il ne se reprend pas.
  const cle = (m: Periode) => `${m.period_year}-${m.period_month.padStart(2, '0')}`;
  for (const m of await paie.liste('Payroll Run', { status: ['not in', ['Annulee', 'Preparation']] }, [
    'period_year',
    'period_month',
  ]))
    if (cle(m) > cle(MOIS)) await libererPaiements({ period_year: m.period_year, period_month: m.period_month });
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
  [{ name: sortant }] = await rh.liste('Employee', { last_name: 'Sortant' });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(async () => {
  await rh.fermer();
  await paie.fermer();
});

/** Le net de cette personne, versé par la personne qui paie. */
async function payer(payroll_run: string): Promise<void> {
  const finance = await Base.ouvrir('finance');
  const { groups } = await finance.appeler('benin_hr.api.payroll_payment.get_net_payment_list', { payroll_run });
  const g = groups.find((x: any) => x.lines.some((l: any) => l.employee === sortant));
  await finance.appeler('benin_hr.api.payroll_payment.record_payroll_payment', {
    payroll_run,
    payment_mode: g.payment_mode,
    bank_name: g.bank_name,
    fingerprint: g.fingerprint,
    reference: `ESSAI-${payroll_run}`,
    cash_drawer: CAISSE,
  });
  await finance.fermer();
}

const page = (nom: string) => `/separations?depart=${nom}`;
async function agir(
  ecran: Page,
  bouton: string,
  tiroir: string,
  remplir?: (t: ReturnType<Page['getByRole']>) => Promise<void>,
) {
  await ecran.getByRole('button', { name: bouton, exact: true }).click();
  const t = await tiroirPose(ecran.getByRole('dialog', { name: tiroir }));
  await remplir?.(t);
  return t;
}

test('[P22] un départ : demandé, accordé, soldé, payé, et le certificat remis', async ({ browser }) => {
  test.setTimeout(180_000);
  const gestrh = await ouvrir(browser, RH, 'gestrh', '/separations');
  let tiroir = await agir(gestrh, 'Enregistrer un départ', 'Enregistrer un départ', async (t) => {
    await t.getByLabel('Qui part ?').fill(NOM);
    await t.getByRole('button', { name: new RegExp(sortant) }).click();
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
  await expect(tiroir).toBeHidden(); // l'écran se recharge de lui-même : partir avant lui couperait son chargement
  await gestrh.goto(RH + page(nom));
  await expect(gestrh.getByRole('heading', { name: NOM })).toBeVisible();
  await expect(gestrh.getByRole('button', { name: 'Accorder ce départ' })).toHaveCount(0);
  const direction = await ouvrir(browser, RH, 'direction', page(nom));
  await expect(direction.locator('main')).toContainText('À régler avant son dernier jour');
  tiroir = await agir(direction, 'Accorder ce départ', 'Accorder ce départ');
  await tiroir.getByRole('button', { name: 'Accorder ce départ' }).dblclick();
  await expect.poll(async () => (await vivant())?.status).toBe('Approuve');
  const { contract } = await lu(nom);
  expect((await rh.document('Localized Contract', contract)).termination_date).toBe(JOUR);

  // Le solde : le logiciel ne calcule rien, la pièce le dit, une autre personne l'approuve.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie', page(nom));
  tiroir = await agir(gestpaie, 'Saisir le solde', 'Saisir le solde de tout compte', async (t) => {
    await expect(t).toContainText('Ce logiciel ne calcule aucun de ces montants');
    const conges = t.getByRole('group', { name: /ongés/ });
    await conges.getByLabel('Montant brut, en francs').fill('90 000');
    await conges.getByLabel('Nombre de jours payés').fill('9');
  });
  // Un oubli n'est pas un « non » : la somme ne part pas tant que les deux questions n'ont pas leur réponse.
  const conges = tiroir.getByRole('group', { name: /ongés/ });
  await tiroir.getByRole('button', { name: 'Saisir ce solde' }).click();
  await attendreRefus(gestpaie, /imposé ou non/);
  await conges.getByLabel('Imposé ?').selectOption('oui');
  await tiroir.getByRole('button', { name: 'Saisir ce solde' }).click();
  await attendreRefus(gestpaie, /soumis à la CNSS ou non/);
  await conges.getByLabel('Soumis à la CNSS ?').selectOption('oui');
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
  const campagne = await amenerMois(MOIS, 'Transmise ERPNext');
  const [{ name: bulletin }] = await paie.liste('Payroll Slip', { payroll_run: campagne, employee: sortant });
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
  // Le reçu se signe quand l'argent est là : avant, il ne se fait pas.
  await gestpaie.reload();
  await expect(gestpaie.locator('main')).toContainText('Il se fait quand chaque net de ce départ est payé');
  await expect(gestpaie.getByRole('button', { name: /Reçu pour solde/ })).toHaveCount(0);
  await payer(campagne);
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
    // Par la page : le témoin de session ne part que d'elle.
    const r = await ecran.evaluate(async (adresse) => {
      const rendu = await fetch(adresse);
      return { status: rendu.status, debut: (await rendu.text()).slice(0, 5) };
    }, `/api/separations/piece?depart=${nom}&sorte=${sorte}`);
    expect(r.status, sorte).toBe(status);
    if (status === 200) expect(r.debut).toBe('%PDF-');
  }
});

test('la direction refuse avec un motif ; un départ accordé s’annule à deux', async ({ browser }) => {
  test.setTimeout(120_000);
  const demander = async () => {
    await rh.appeler(`${API}.request_departure`, {
      employee: sortant,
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
  await expect(tiroir).toBeHidden(); // l'écran se recharge de lui-même : partir avant lui couperait son chargement
  await aller(direction, RH + page(second));
  tiroir = await agir(direction, 'Accorder ce départ', 'Accorder ce départ');
  await tiroir.getByRole('button', { name: 'Accorder ce départ' }).click();
  await expect.poll(async () => (await vivant())?.status).toBe('Approuve');
  const { contract } = await lu(second);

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

test('après un décès, le nom à qui verser se corrige à deux, et rien ne se paie en attendant', async ({ browser }) => {
  test.setTimeout(120_000);
  await rh.appeler(`${API}.request_departure`, {
    employee: sortant,
    departure_type: 'Deces',
    last_day: JOUR,
    reason: MOTIF,
    document: await rh.deposer('acte-essai.pdf'),
  });
  const { name: nom, modified } = await vivant();
  const chef = await Base.ouvrir('direction');
  await chef.appeler(`${API}.decide_departure`, { depart: nom, decision: 'approve', seen: modified });
  await chef.fermer();
  await paie.appeler(`${API}.save_settlement`, {
    depart: nom,
    lines: [],
    seen: (await lu(nom)).modified,
    payee_name: 'Persone mal écrite',
    payee_document: await paie.deposer('heritiers-essai.pdf'),
  });
  const argent = await Base.ouvrir('finance');
  await argent.appeler(`${API}.decide_settlement`, {
    depart: nom,
    decision: 'approve',
    seen: (await lu(nom)).modified,
  });
  await argent.fermer();

  const gestpaie = await ouvrir(browser, RH, 'gestpaie', page(nom));
  await expect(gestpaie.locator('main')).toContainText('À verser à Persone mal écrite.');
  let tiroir = await agir(gestpaie, 'Corriger à qui verser', 'Corriger à qui verser', (t) =>
    t.getByLabel('À qui verser').fill('Personne bien écrite'),
  );
  await tiroir.getByRole('button', { name: 'Demander cette correction' }).click();
  await attendreRefus(gestpaie, /pièce/);
  await tiroir.getByLabel('Pièce qui le prouve').setInputFiles(piece('heritiers.pdf'));
  await tiroir.getByRole('button', { name: 'Demander cette correction' }).click();
  await expect(gestpaie.locator('main')).toContainText('Rien ne se paie avant');
  await expect(gestpaie.getByRole('button', { name: 'Accorder ce nom' })).toHaveCount(0);

  const finance = await ouvrir(browser, RH, 'finance', page(nom));
  tiroir = await agir(finance, 'Accorder ce nom', 'Accorder ce nom');
  await expect(tiroir).toContainText('Personne bien écrite');
  await tiroir.getByRole('button', { name: 'Accorder ce nom' }).click();
  await expect(finance.locator('main')).toContainText('À verser à Personne bien écrite.');
  expect(await lu(nom)).toMatchObject({ payee_name: 'Personne bien écrite', new_payee_by: null });
});

test('les départs sont fermés à qui n’y a pas droit', async ({ browser }) => {
  for (const compte of ['salarie', 'compta'] as const) {
    const ecran = await ouvrir(browser, RH, compte, '/separations');
    await expect(ecran.getByRole('heading', { name: 'Départs', exact: true })).toHaveCount(0);
    const status = await ecran.evaluate(async () => {
      const r = await fetch('/api/separations/geste', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ geste: 'accorder', depart: 'X', vu: 'X' }),
      });
      return r.redirected ? 303 : r.status;
    });
    expect([303, 401, 403], compte).toContain(status);
  }
});
