/* Le bulletin égal au calcul fait à la main : le mois plein, l'entrée, la sortie, l'absence, le mois refait, le départ, le taux changé.
   Chaque montant attendu est posé ici avec son calcul. Barème : corpus, gestion/G03/REGLES-PRORATA.md.
     CNSS du salarié 3,6 % · impôt par tranches 0 % jusqu'à 60 000, 10 % jusqu'à 150 000, 15 % jusqu'à 250 000, 19 % jusqu'à 500 000.
     Un mois compte trente jours. Pas de redevance de télévision en août ni en octobre. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import {
  aller,
  amenerMois,
  Base,
  ESS,
  libererMois,
  libererPaiements,
  mois,
  ouvrir,
  PDF,
  RH,
  tiroirPose,
} from './outils';
import type { Compte, Periode } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });

const AOUT: Periode = { period_year: '2027', period_month: '08' };
const OCTOBRE: Periode = { period_year: '2027', period_month: '10' };
const PASSE: Periode = { period_year: '2026', period_month: '08' };
const DEPARTS = 'benin_hr.api.departs';
const MOTIF = 'RF-G26 Parcours d’écran';
const TAUX = 'PAYROLL.CNSS.SALARIE_RATE';
const paieDe = (p: Periode) => `/paie?mois=${p.period_year}-${p.period_month}`;
const lisible = (texte: string | null) => (texte ?? '').replace(/\s+/g, ' ').trim();

let paie: Base;
let rh: Base;
const fiches: Partial<Record<Compte, string>> = {};

/** Le départ d'un passage précédent s'annule à deux, une fois son mois rendu. */
async function rendreLeDepart(): Promise<void> {
  const vivant = async () =>
    (await rh.lire(`${DEPARTS}.list_departures`)).departures.find(
      (d: any) => d.employee === fiches.partante && ['Demande', 'Approuve'].includes(d.status),
    );
  const d = await vivant();
  if (!d) return;
  if (!d.cancel_requested_by)
    await rh.appeler(`${DEPARTS}.request_cancellation`, { depart: d.name, reason: MOTIF, seen: d.modified });
  const reste = await vivant();
  if (!reste) return;
  const direction = await Base.ouvrir('direction');
  await direction.appeler(`${DEPARTS}.decide_cancellation`, {
    depart: reste.name,
    decision: 'approve',
    seen: reste.modified,
    reason: MOTIF,
  });
  await direction.fermer();
}
/** Le taux d'avant court de nouveau, sans ligne de plus. */
async function rendreLeTaux(): Promise<void> {
  const admin = await Base.ouvrir('admin');
  const lignes = await admin.liste('Payroll Parameter', { parameter_key: TAUX, is_active: 1 }, [
    'name',
    'effective_from',
    'effective_to',
  ]);
  lignes.sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const [premiere, ...ajoutees] = lignes;
  if (premiere.effective_to) await admin.modifier('Payroll Parameter', premiere.name, { effective_to: null });
  for (const { name } of ajoutees) await admin.supprimer('Payroll Parameter', name);
  await admin.fermer();
}
/** La prime que `P11` affecte après l'accord. */
async function rendreLaPrime(): Promise<void> {
  const admin = await Base.ouvrir('admin'); // la paie ne supprime rien
  for (const { name } of await admin.liste('Prime Assignment', {
    target_employee: fiches.paye,
    effective_from: '2027-10-01',
  }))
    await admin.supprimer('Prime Assignment', name);
  await admin.fermer();
}
async function nettoyer(): Promise<void> {
  for (const p of [AOUT, OCTOBRE, PASSE]) await libererMois(p);
  await rendreLeDepart();
  await rendreLeTaux();
  await rendreLaPrime();
}

test.beforeAll(async () => {
  [paie, rh] = [await Base.ouvrir('gestpaie'), await Base.ouvrir('gestrh')];
  for (const compte of ['paye', 'entree', 'sortie', 'absente', 'partante'] as const)
    [{ name: fiches[compte] }] = await paie.liste('Employee', { user_id: `rf-g-${compte}@exemple.test` });
  await nettoyer();
});
test.afterAll(async () => {
  await nettoyer();
  await Promise.all([paie.fermer(), rh.fermer()]);
});

const confirmer = async (ecran: Page, geste: string, bouton: RegExp): Promise<void> => {
  await ecran.locator(`[data-geste="${geste}"]`).click();
  await ecran.getByRole('dialog').getByRole('button', { name: bouton }).click();
};
const statut = (p: Periode, attendu: string) =>
  expect.poll(async () => (await mois(p)).status, { timeout: 20_000 }).toBe(attendu);
/** La paie ouvre le mois et le génère, à l'écran. */
async function generer(ecran: Page, p: Periode): Promise<void> {
  await aller(ecran, RH + paieDe(p));
  await ecran.locator('[data-geste="open"]').click();
  await statut(p, 'Preparation');
  await ecran.locator('[data-geste="generate"]').click();
  await expect(ecran.getByRole('heading', { name: 'Compte rendu de la génération' })).toBeVisible({ timeout: 20_000 });
}
/** La ligne d'une personne dans les bulletins du mois : ses jours, son brut, son net. */
async function ligneDe(ecran: Page, nom: string): Promise<string[]> {
  const bouton = ecran.getByRole('button', { name: 'Afficher les montants' });
  if (await bouton.isVisible()) await bouton.click();
  const ligne = ecran.locator('[data-bulletins] tbody tr').filter({ hasText: nom });
  await expect(ligne).toHaveCount(1);
  return (await ligne.locator('td').allTextContents()).slice(1, 4).map(lisible);
}
/** Le bulletin tel que la personne le lit chez elle : chaque ligne, puis les deux totaux. */
async function monBulletin(browser: Browser, compte: Compte, campagne: string) {
  const [{ name }] = await paie.liste('Payroll Slip', { payroll_run: campagne, employee: fiches[compte] });
  const ecran = await ouvrir(browser, ESS, compte, `/bulletin?id=${name}`);
  const cases = async (titre: string): Promise<Record<string, string[]>> => {
    const lignes = ecran.locator('.slip-sec').filter({ hasText: titre }).first().locator('tbody tr');
    const lues = await Promise.all((await lignes.all()).map((l) => l.locator('td').allTextContents()));
    return Object.fromEntries(lues.map(([nom, ...reste]) => [lisible(nom), reste.map(lisible)]));
  };
  await expect(ecran.getByRole('heading', { name: /Bulletin de paie/ })).toBeVisible();
  const lu = {
    gains: await cases('Rémunération brute'),
    retenues: await cases('Cotisations sociales'),
    recap: (await ecran.locator('.recap .v').allTextContents()).map(lisible),
  };
  await ecran.context().close();
  return lu;
}

test('[P08 montants] août : le mois passe par quatre comptes, et le bulletin d’un mois plein est juste, ligne à ligne', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  // Quatre comptes, quatre gestes, au navigateur.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie');
  await generer(gestpaie, AOUT);
  const finance = await ouvrir(browser, RH, 'finance', '/validation?mois=2027-08');
  await confirmer(finance, 'validate_finance', /^Valider pour la finance/);
  await statut(AOUT, 'Validee finance');
  const direction = await ouvrir(browser, RH, 'direction', '/validation?mois=2027-08');
  await confirmer(direction, 'validate_direction', /^Valider pour la direction/);
  await statut(AOUT, 'Validee direction');
  await gestpaie.goto(RH + paieDe(AOUT));
  await confirmer(gestpaie, 'issue', /^Émettre/);
  await statut(AOUT, 'Generee');

  // Le mois plein, lu par la personne. 300 000 x 3,6 % = 10 800 ; imposable 289 200 ;
  // impôt 9 000 + 15 000 + 19 % de 39 200 = 7 448, soit 31 448. Net 300 000 - 10 800 - 31 448 = 257 752.
  // L'employeur : vieillesse 6,4 % 19 200, famille 9 % 27 000, risques 2 % 6 000, versement patronal 2 % 6 000 : 58 200. Coût 358 200.
  const { payroll_run } = await mois(AOUT);
  const { gains, retenues, recap } = await monBulletin(browser, 'paye', payroll_run);
  expect(gains['Salaire brut'].at(-1)).toBe('300 000');
  expect(Object.keys(gains)).toHaveLength(2); // le salaire de base, et le total : rien d'autre
  expect(retenues['CNSS vieillesse'].slice(2)).toEqual(['10 800', '19 200']);
  expect(retenues['Prestations familiales'].at(-1)).toBe('27 000');
  expect(retenues['Risques professionnels'].at(-1)).toBe('6 000');
  expect(retenues['VPS (versement patronal sur salaires)'].at(-1)).toBe('6 000');
  expect(retenues['ITS'][2]).toBe('31 448');
  expect(retenues['Totaux'].slice(2)).toEqual(['42 248', '58 200']);
  expect(recap).toEqual(['300 000 F', '−42 248 F', '257 752 F', '358 200 F']);
});

// Le même mois d'août, déjà émis : ce que la paie voit, et ce que la personne lit chez elle, sont le même calcul.
for (const [geste, compte, nom, dit, attendu, ligneCnss, ligneImpot] of [
  // 30 - 12 + 1 = 19 jours. 300 000 x 19 / 30 = 190 000. CNSS 6 840 ; imposable 183 160 ;
  // impôt 9 000 + 15 % de 33 160 = 4 974, soit 13 974. Net 190 000 - 6 840 - 13 974 = 169 186.
  [
    'entrée',
    'entree',
    'Rf-g Entree',
    'arrivée le 12 : dix-neuf jours',
    ['19 sur 30', '190 000 F', '169 186 F'],
    '6 840',
    '13 974',
  ],
  // 20 jours, 200 000. CNSS 7 200 ; imposable 192 800 ; impôt 9 000 + 15 % de 42 800 = 6 420, soit 15 420.
  // Net 200 000 - 7 200 - 15 420 = 177 380.
  [
    'sortie',
    'sortie',
    'Rf-g Sortie',
    'partie le 20 : vingt jours',
    ['20 sur 30', '200 000 F', '177 380 F'],
    '7 200',
    '15 420',
  ],
  // 27 jours, 270 000. CNSS 9 720 ; imposable 260 280 ; impôt 9 000 + 15 000 + 19 % de 10 280 = 1 953, soit 25 953.
  // Net 270 000 - 9 720 - 25 953 = 234 327.
  [
    'absence',
    'absente',
    'Rf-g Absente',
    'trois jours sans solde : vingt-sept jours',
    ['27 sur 30', '270 000 F', '234 327 F'],
    '9 720',
    '25 953',
  ],
] as const)
  test(`[P09 ${geste}] août : ${dit}, au franc, pour la paie et pour la personne`, async ({ browser }) => {
    const gestpaie = await ouvrir(browser, RH, 'gestpaie', paieDe(AOUT));
    expect(await ligneDe(gestpaie, nom)).toEqual([...attendu]);
    const { retenues, recap } = await monBulletin(browser, compte, (await mois(AOUT)).payroll_run);
    expect(retenues['CNSS vieillesse'][2]).toBe(ligneCnss);
    expect(retenues['ITS'][2]).toBe(ligneImpot);
    expect([recap[0], recap[2]]).toEqual([attendu[1], attendu[2]]);
  });

/** Le bulletin plein de Paye, 257 752, calculé plus haut ; et la campagne qui le porte. */
const PLEIN = ['30 sur 30', '300 000 F', '257 752 F'];
let ancienne = '';

test('[P11 gelé] octobre : une prime saisie après l’accord ne bouge pas le bulletin, et l’écart se dit', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  ancienne = await amenerMois(OCTOBRE, 'Validee direction');
  const ecran = await ouvrir(browser, RH, 'gestpaie', paieDe(OCTOBRE));
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(PLEIN);

  await ecran.goto(`${RH}/primes?pour=${fiches.paye}`);
  await ecran.getByRole('button', { name: 'Affecter une prime' }).click();
  const tiroir = ecran.getByRole('dialog').filter({ hasText: 'Affecter une prime' });
  await tiroir.locator('#prime').selectOption('LOGEMENT');
  await tiroir.getByLabel(/Somme en francs/).fill('20000');
  const debut = tiroir.getByRole('group', { name: /À partir de la paie de/ });
  await debut.getByLabel('Mois').selectOption('10');
  await debut.getByLabel('Année').selectOption('2027');
  await tiroir.getByRole('button', { name: 'Affecter la prime' }).click();
  await expect(ecran.locator('[data-prime]').filter({ hasText: 'Prime de logement' }).first()).toContainText(
    /20\s000\sF/,
  );

  // Le bulletin accordé n'a pas bougé d'un franc, et l'écart se dit.
  await ecran.goto(RH + paieDe(OCTOBRE));
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(PLEIN);
  await ecran.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(ecran.locator('[data-ecarts]')).toContainText('Rf-g Paye');
});

test('[P12] octobre annulé puis refait : le nouveau bulletin paie la prime, et l’ancien se lit encore', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const ecran = await ouvrir(browser, RH, 'gestpaie', paieDe(OCTOBRE));
  // Annulé, puis refait : la prime est cotisée et imposée. Brut 320 000 ; CNSS 11 520 ; imposable 308 480 ;
  // impôt 9 000 + 15 000 + 19 % de 58 480 = 11 111, soit 35 111. Net 320 000 - 11 520 - 35 111 = 273 369.
  await confirmer(ecran, 'cancel', /^Annuler ce mois/);
  await expect.poll(async () => (await mois(OCTOBRE)).exists, { timeout: 15_000 }).toBe(false);
  await generer(ecran, OCTOBRE);
  await ecran.reload();
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(['30 sur 30', '320 000 F', '273 369 F']);
  expect((await mois(OCTOBRE)).payroll_run).not.toBe(ancienne);

  // L'ancien reste lisible, avec ses montants d'alors.
  await ecran.locator('summary').filter({ hasText: 'Paies annulées' }).click();
  await ecran.locator(`a[href="/paie?campagne=${encodeURIComponent(ancienne)}"]`).click();
  await expect(ecran.locator('[data-mois-paie]')).toContainText('Cette paie a été annulée');
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(PLEIN);
});

test('[P18] un départ le 20 août : congés, préavis, indemnité, trois montants saisis, accordés, et au bulletin', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  await libererMois(AOUT); // payé en entier plus haut : un mois payé au-delà du dernier jour demanderait d'abord un rappel
  const piece = (name: string) => ({ name, mimeType: 'application/pdf', buffer: PDF });
  const lu = async () =>
    (await rh.lire(`${DEPARTS}.list_departures`)).departures.find(
      (d: any) => d.employee === fiches.partante && ['Demande', 'Approuve'].includes(d.status),
    );
  const agir = async (ecran: Page, bouton: string, titre: string) => {
    await ecran.getByRole('button', { name: bouton, exact: true }).click();
    return tiroirPose(ecran.getByRole('dialog', { name: titre }));
  };
  const gestrh = await ouvrir(browser, RH, 'gestrh', '/separations');
  let tiroir = await agir(gestrh, 'Enregistrer un départ', 'Enregistrer un départ');
  await tiroir.getByLabel('Qui part ?').fill('Rf-g Partante');
  await tiroir.getByRole('button', { name: new RegExp(fiches.partante!) }).click();
  await tiroir.getByLabel('Sorte de départ').selectOption('Demission');
  await tiroir.getByLabel('Dernier jour de travail').fill('2027-08-20');
  await tiroir.getByLabel('Motif', { exact: true }).fill(MOTIF);
  await tiroir.getByLabel('Pièce du départ').setInputFiles(piece('lettre.pdf'));
  await tiroir.getByRole('button', { name: 'Enregistrer ce départ' }).click();
  await expect.poll(async () => (await lu())?.status).toBe('Demande');
  const page = `/separations?depart=${(await lu()).name}`;

  const direction = await ouvrir(browser, RH, 'direction', page);
  tiroir = await agir(direction, 'Accorder ce départ', 'Accorder ce départ');
  await tiroir.getByRole('button', { name: 'Accorder ce départ' }).click();
  await expect.poll(async () => (await lu())?.status).toBe('Approuve');

  // Les trois montants viennent de la paie, avec leur calcul : le logiciel n'en propose aucun.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie', page);
  tiroir = await agir(gestpaie, 'Saisir le solde', 'Saisir le solde de tout compte');
  await expect(tiroir).toContainText('Ce logiciel ne calcule aucun de ces montants');
  for (const [groupe, montant, soumis] of [
    [/ongés/, '90 000', true],
    [/Préavis/, '100 000', true],
    [/Indemnité/, '50 000', false],
  ] as const) {
    const somme = tiroir.getByRole('group', { name: groupe });
    await somme.getByLabel('Montant brut, en francs').fill(montant);
    if (groupe.source === 'ongés') await somme.getByLabel('Nombre de jours payés').fill('9');
    if (soumis) {
      await somme.getByRole('checkbox', { name: /Imposé/ }).check();
      await somme.getByRole('checkbox', { name: /Soumis à la CNSS/ }).check();
    }
  }
  await tiroir.getByLabel(/D’après quoi/).fill(MOTIF);
  await tiroir.getByLabel('Votre calcul').setInputFiles(piece('calcul.pdf'));
  await tiroir.getByRole('button', { name: 'Saisir ce solde' }).click();
  await expect.poll(async () => (await lu())?.settlement_status).toBe('Demande');

  const finance = await ouvrir(browser, RH, 'finance', page);
  for (const montant of [/90\s000\sF/, /100\s000\sF/, /50\s000\sF/])
    await expect(finance.locator('main')).toContainText(montant);
  tiroir = await agir(finance, 'Approuver ce solde', 'Approuver ce solde');
  await tiroir.getByRole('button', { name: 'Approuver ce solde' }).click();
  await expect.poll(async () => (await lu())?.settlement_status).toBe('Approuve');

  // Vingt jours, 200 000, et les trois sommes : brut 440 000. L'indemnité n'est ni cotisée ni imposée : 390 000 le sont.
  // CNSS 14 040 ; imposable 375 960 ; impôt 9 000 + 15 000 + 19 % de 125 960 = 23 932, soit 47 932.
  // Net 440 000 - 14 040 - 47 932 = 378 028.
  const campagne = await amenerMois(AOUT, 'Generee');
  const { gains, retenues, recap } = await monBulletin(browser, 'partante', campagne);
  expect(gains['Congés non pris'].at(-1)).toBe('90 000');
  expect(gains['Préavis payé'].at(-1)).toBe('100 000');
  expect(gains['Indemnité de départ'].at(-1)).toBe('50 000');
  expect(retenues['CNSS vieillesse'][2]).toBe('14 040');
  expect(retenues['ITS'][2]).toBe('47 932');
  expect(recap.slice(0, 3)).toEqual(['440 000 F', '−61 972 F', '378 028 F']);
});

test('[P01] un taux changé aujourd’hui : août 2026 refait garde l’ancien, octobre 2027 suit le nouveau', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  // Un taux ne se change pas sous un mois déjà validé : ceux que d'autres parcours ont laissés sont rendus.
  const aujourdhui = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' }).slice(0, 7);
  for (const m of await paie.liste('Payroll Run', { status: ['not in', ['Annulee', 'Preparation']] }, [
    'period_year',
    'period_month',
  ]))
    if (`${m.period_year}-${m.period_month}` > aujourdhui) await libererPaiements(m);

  await amenerMois(PASSE, 'Preparation');
  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  const champ = admin.locator(`[id="${TAUX}"]`);
  await expect(champ).toHaveValue('0.036');
  await champ.fill('0,04');
  await admin.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(admin.locator('main')).toContainText(/en vigueur : 4\s?%/);
  // Qui, quand, depuis quand, et la première paie qui le lit : le mois en cours garde l'ancien, sauf le premier du mois.
  const jour = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' }) + 'T12:00:00');
  const premier = new Date(jour.getFullYear(), jour.getMonth() + (jour.getDate() > 1 ? 1 : 0), 1);
  const enJour = jour.toLocaleDateString('fr-FR');
  const dit = admin.locator('.param-row').filter({ has: champ }).locator('[data-qui]');
  await expect(dit).toContainText(`Changé par Rf-g Admin, le ${enJour}. Vaut depuis le ${enJour}`);
  await expect(dit).toContainText(
    `premier mois payé avec : ${premier.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`,
  );

  // Le passé, généré de nouveau après le changement : 10 800 de CNSS, 257 752 de net, comme avant.
  const ecran = await ouvrir(browser, RH, 'gestpaie', paieDe(PASSE));
  await ecran.locator('[data-geste="generate"]').click();
  await expect(ecran.getByRole('heading', { name: 'Compte rendu de la génération' })).toBeVisible({ timeout: 20_000 });
  await ecran.reload();
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(['30 sur 30', '300 000 F', '257 752 F']);

  // La suite : 4 % de 300 000 = 12 000 ; imposable 288 000 ; impôt 9 000 + 15 000 + 19 % de 38 000 = 7 220, soit 31 220.
  // Net 300 000 - 12 000 - 31 220 = 256 780.
  await libererMois(OCTOBRE); // ouvert par les parcours d'au-dessus, avec sa prime
  await rendreLaPrime();
  await generer(ecran, OCTOBRE);
  await ecran.reload();
  expect(await ligneDe(ecran, 'Rf-g Paye')).toEqual(['30 sur 30', '300 000 F', '256 780 F']);
});
