/* Une absence : demandée, accordée, portée par le bulletin, puis remboursée par la CNSS. Quatre personnes, et la base relue à
   chaque pas. Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { aller, amenerMois, attendreRefus, Base, ESS, libererPaiements, ouvrir, PDF, RH, tiroirPose } from './outils';
import type { Compte, Periode } from './outils';

const API = 'benin_hr.api.absences';
const MOTIF = 'Parcours d’écran';
const NOM = 'Rf-g Sortant';
const JOUR = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' });
const MOIS: Periode = { period_year: JOUR.slice(0, 4), period_month: JOUR.slice(5, 7) };
const [DEBUT, FIN] = [`${JOUR.slice(0, 7)}-11`, `${JOUR.slice(0, 7)}-20`];
// Un contenu par pièce : deux fichiers identiques n'ont qu'une adresse, et un certificat n'est pas l'avis d'un versement.
const piece = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.concat([PDF, Buffer.from(`\n% ${name} ${Date.now()}\n`)]),
});
let rh: Base;
let paie: Base;
let absent: string;

const absences = async (): Promise<any[]> =>
  (await rh.lire(`${API}.list_absences`)).absences.filter((a: any) => a.employee === absent);
const vivante = async () => (await absences()).find((a) => ['Demande', 'Accordee'].includes(a.status));
const lu = async (nom: string) => paie.lire(`${API}.get_absence`, { absence: nom });
const page = (nom: string) => `/absences?absence=${nom}`;

/** Tout se défait par les gestes du serveur : les versements, le mois, puis l'absence, à deux. */
async function nettoyer(): Promise<void> {
  const a = await vivante();
  const [finance, direction] = [await Base.ouvrir('finance'), await Base.ouvrir('direction')];
  // Qui a confirmé une ligne ne l'annule pas : la direction défait ce que la finance a confirmé.
  for (const v of a ? (await lu(a.name)).receipts : [])
    if (!v.cancelled_by)
      await direction.appeler(`${API}.decide_receipt`, {
        absence: a.name,
        receipt: v.name,
        decision: v.confirmed_on ? 'cancel' : 'reject',
        seen: (await lu(a.name)).modified,
        reason: MOTIF,
      });
  await libererPaiements(MOIS);
  if (a) {
    const seen = async () => (await lu(a.name)).modified;
    if (!a.change_requested_by)
      await rh.appeler(`${API}.request_change`, { absence: a.name, seen: await seen(), reason: MOTIF, cancelled: 1 });
    if ((await lu(a.name)).change_requested_by)
      await direction.appeler(`${API}.decide_change`, { absence: a.name, seen: await seen(), decision: 'approve' });
  }
  await finance.fermer();
  await direction.fermer();
}
test.beforeAll(async () => {
  [rh, paie] = [await Base.ouvrir('gestrh'), await Base.ouvrir('gestpaie')];
  [{ name: absent }] = await rh.liste('Employee', { last_name: 'Sortant' });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(async () => {
  await rh.fermer();
  await paie.fermer();
});

async function agir(ecran: Page, bouton: string, tiroir: string) {
  await ecran.getByRole('button', { name: bouton, exact: true }).click();
  return tiroirPose(ecran.getByRole('dialog', { name: tiroir }));
}

test('[P23] une maternité : demandée, accordée, au bulletin, et la CNSS rembourse', async ({ browser }) => {
  test.setTimeout(180_000);
  const gestrh = await ouvrir(browser, RH, 'gestrh', '/absences');
  let tiroir = await agir(gestrh, 'Enregistrer une absence', 'Enregistrer une absence');
  await tiroir.getByLabel('Qui est absent ?').fill(NOM);
  await tiroir.getByRole('button', { name: new RegExp(absent) }).click();
  await tiroir.getByLabel('Sorte d’absence').selectOption('Maternite');
  // L'expert n'a rien confirmé : la page ne propose aucune part, et le dit.
  await expect(tiroir.locator('#absence-parts')).toContainText('n’a pas encore dit qui paie ces jours');
  await expect(tiroir.getByLabel('L’université paie, en %')).toHaveValue('');
  await tiroir.getByLabel('Premier jour d’absence').fill(DEBUT);
  await tiroir.getByLabel('Dernier jour d’absence').fill(FIN);
  await tiroir.getByLabel('Motif', { exact: true }).fill(MOTIF);
  await tiroir.getByLabel('L’université paie, en %').fill('50');
  await tiroir.getByLabel('La CNSS verse, en %').fill('50');
  await tiroir.getByRole('checkbox', { name: /avance la part de la CNSS/ }).check();
  const envoyer = tiroir.getByRole('button', { name: 'Enregistrer cette absence' });
  await envoyer.click();
  await attendreRefus(gestrh, /certificat|[Pp]ièce/);
  await tiroir.getByLabel('Certificat').setInputFiles(piece('certificat.pdf'));
  await envoyer.click();
  await attendreRefus(gestrh, /pièce/);
  expect(await vivante()).toBeUndefined();
  await tiroir.getByLabel('Pièce qui fonde ces parts').setInputFiles(piece('parts.pdf'));
  await envoyer.dblclick();
  await expect.poll(async () => (await vivante())?.status).toBe('Demande');
  const { name: nom } = await vivante();
  expect((await absences()).filter((a) => a.status === 'Demande')).toHaveLength(1);
  expect(await lu(nom)).toMatchObject({ employer_percent: 50, cnss_percent: 50, advance: 1, advance_taxable: 0 });

  // Qui demande ne décide pas.
  await expect(tiroir).toBeHidden(); // l'écran se recharge de lui-même : partir avant lui couperait son chargement
  await gestrh.goto(RH + page(nom));
  await expect(gestrh.getByRole('heading', { name: NOM })).toBeVisible();
  await expect(gestrh.getByRole('button', { name: 'Accorder cette absence' })).toHaveCount(0);
  const direction = await ouvrir(browser, RH, 'direction', page(nom));
  tiroir = await agir(direction, 'Accorder cette absence', 'Accorder cette absence');
  await tiroir.getByRole('button', { name: 'Accorder cette absence' }).dblclick();
  await expect.poll(async () => (await vivante())?.status).toBe('Accordee');

  // Le bulletin porte la part de l'université, et l'avance sur sa propre ligne.
  const campagne = await amenerMois(MOIS, 'Generee');
  const [{ name: bulletin }] = await paie.liste('Payroll Slip', { payroll_run: campagne, employee: absent });
  const { components } = await paie.document('Payroll Slip', bulletin);
  const { months, owed } = await lu(nom);
  expect(owed).toBeGreaterThan(0);
  expect(months[0]).toMatchObject({ days: 10, cnss: owed });
  expect(components.filter((c: any) => c.amount === owed && c.assignment?.startsWith(nom))).toHaveLength(1);

  // La personne lit les trois montants sur son bulletin, et rien de la sorte d'absence.
  const elle = await ouvrir(browser, ESS, 'sortant', `/bulletin?id=${bulletin}`);
  const jours = elle.locator('[data-absences]');
  await expect(jours).toContainText('ces jours valent');
  await expect(jours).toContainText(owed.toLocaleString('fr-FR').replace(/\s/g, ' '));
  await expect(elle.locator('main')).not.toContainText(/maternité/i);

  // Le gestionnaire RH voit que la CNSS suit, jamais les montants.
  await gestrh.reload();
  await expect(gestrh.locator('main')).toContainText('La paie suit les versements de la CNSS.');
  await expect(gestrh.locator('main')).not.toContainText(/\d\sF/);

  // La CNSS verse moins que l'avance ; le reste reste dû, jusqu'à ce qu'une autre personne l'accepte.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie', page(nom));
  await expect(gestpaie.locator('main')).toContainText('La CNSS doit encore');
  tiroir = await agir(gestpaie, 'Saisir un versement', 'Saisir un versement de la CNSS');
  await tiroir.getByLabel('Montant reçu, en francs').fill(String(owed - 1000));
  await tiroir.getByLabel('Reçu le').fill(JOUR);
  await tiroir.getByLabel('Référence').fill(`CNSS ${Date.now()}`);
  await tiroir.getByRole('button', { name: 'Saisir ce versement' }).click();
  await attendreRefus(gestpaie, /avis de la banque/);
  await tiroir.getByLabel('Pièce').setInputFiles(piece('avis.pdf'));
  await tiroir.getByRole('button', { name: 'Saisir ce versement' }).dblclick();
  await expect.poll(async () => (await lu(nom)).receipts.length).toBe(1);
  expect((await lu(nom)).owed).toBe(owed);
  await expect(tiroir).toBeHidden(); // la page se recharge seule d'abord
  await gestpaie.reload();
  await expect(gestpaie.getByRole('button', { name: 'Confirmer' })).toHaveCount(0);

  const finance = await ouvrir(browser, RH, 'finance', page(nom));
  tiroir = await agir(finance, 'Confirmer', 'Confirmer cette ligne');
  await tiroir.getByRole('button', { name: 'Confirmer' }).dblclick();
  await expect.poll(async () => (await lu(nom)).owed).toBe(1000);
  await gestpaie.reload();
  tiroir = await agir(gestpaie, 'Ne plus réclamer le reste', 'Ne plus réclamer le reste');
  await tiroir.getByLabel(/Pourquoi la CNSS/).fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Demander d’accepter cet écart' }).click();
  await expect.poll(async () => (await lu(nom)).receipts.length).toBe(2);
  await finance.reload();
  tiroir = await agir(finance, 'Confirmer', 'Confirmer cette ligne');
  await tiroir.getByRole('button', { name: 'Confirmer' }).click();
  await expect.poll(async () => (await lu(nom)).owed).toBe(0);
  await expect(finance.locator('main')).toContainText('La CNSS ne doit plus rien.');

  // Chacun lit ses pièces : la paie, les versements ; jamais le certificat, ni la pièce des parts, ni le motif.
  await expect(finance.locator('.fiche-absence')).not.toContainText('Motif');
  await expect(finance.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0); // elle a tout confirmé
  const [{ name: ligne }] = (await lu(nom)).receipts;
  for (const [ecran, sorte, status] of [
    [gestrh, 'document', 200],
    [direction, 'document', 200],
    [gestpaie, 'document', 403],
    [gestpaie, 'share_document', 403],
    [direction, 'share_document', 200],
    [finance, ligne, 200],
  ] as const) {
    const r = await ecran.evaluate(async (adresse) => {
      const rendu = await fetch(adresse);
      return { status: rendu.status, debut: (await rendu.text()).slice(0, 5) };
    }, `/api/absences/piece?absence=${nom}&sorte=${sorte}`);
    expect(r.status, sorte).toBe(status);
    if (status === 200) expect(r.debut).toBe('%PDF-');
  }
});

test('un mois payé que le système ne chiffre plus se dit réglé, à deux, avant que l’avance parte', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const admin = await Base.ouvrir('admin');
  // Un essai arrêté avant son « finally » laisse sa prime : elle refuserait celle-ci.
  for (const p of await admin.liste('Prime Assignment', {
    target_employee: absent,
    prime_type: 'LOGEMENT',
    is_active: 1,
  }))
    await admin.modifier('Prime Assignment', p.name, { is_active: 0 });
  const prime = await admin.creer('Prime Assignment', {
    prime_type: 'LOGEMENT',
    calculation_mode: 'Montant fixe',
    amount: 20000,
    target_type: 'Salarié',
    target_employee: absent,
    effective_from: `${JOUR.slice(0, 7)}-01`,
    is_active: 1,
    reference: MOTIF,
  });
  await amenerMois(MOIS, 'Generee'); // payé entier : l'absence s'apprend après
  await rh.appeler(`${API}.request_absence`, {
    employee: absent,
    kind: 'Maladie',
    first_day: DEBUT,
    last_day: FIN,
    reason: MOTIF,
    document: await rh.deposer('certificat-regle.pdf'),
    employer_percent: 50,
    cnss_percent: 50,
    share_document: await rh.deposer('parts-regle.pdf'),
    advance: 1,
  });
  const { name: nom, modified: seen } = await vivante();
  const directeur = await Base.ouvrir('direction');
  await directeur.appeler(`${API}.decide_absence`, { absence: nom, decision: 'approve', seen });
  await directeur.fermer();
  // Une prime changée à la main, sans date : le système ne sait plus ce que ce mois devait.
  await admin.modifier('Prime Assignment', prime, { amount: 30000 });
  try {
    const gestpaie = await ouvrir(browser, RH, 'gestpaie', page(nom));
    await expect(gestpaie.locator('main')).toContainText('Aucun rappel n’a encore rien repris pour ce mois.');
    let tiroir = await agir(gestpaie, 'Dire ce mois réglé', 'Dire ce mois réglé');
    await tiroir.getByRole('button', { name: 'Dire ce mois réglé' }).click();
    await attendreRefus(gestpaie, /[Pp]ourquoi|réglé/);
    await tiroir.getByLabel('Comment ce mois a-t-il été réglé ?').fill('Repris en espèces, reçu 12');
    await tiroir.getByRole('button', { name: 'Dire ce mois réglé' }).dblclick();
    await expect.poll(async () => (await lu(nom)).months[0].settled).toBe('Demande');
    expect((await lu(nom)).receipts).toHaveLength(1);
    await expect(tiroir).toBeHidden();
    await gestpaie.reload();
    await expect(gestpaie.getByRole('button', { name: 'Confirmer' })).toHaveCount(0);
    const finance = await ouvrir(browser, RH, 'finance', page(nom));
    await expect(finance.locator('main')).toContainText('Repris en espèces, reçu 12');
    tiroir = await agir(finance, 'Confirmer', 'Confirmer que ce mois est réglé');
    await tiroir.getByRole('button', { name: /Confirmer/ }).click();
    await expect.poll(async () => (await lu(nom)).months[0].settled).toBe('Confirme');
    await expect(finance.locator('main')).toContainText('l’avance de la CNSS passe au prochain bulletin');
  } finally {
    await admin.modifier('Prime Assignment', prime, { is_active: 0 });
    await admin.fermer();
  }
});

test('une maladie se refuse avec un motif ; accordée, ses dates se corrigent, puis elle s’annule à deux', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const demander = async () => {
    const pieces = [await rh.deposer('certificat-essai.pdf'), await rh.deposer('parts-essai.pdf')];
    await rh.appeler(`${API}.request_absence`, {
      employee: absent,
      kind: 'Maladie',
      first_day: DEBUT,
      last_day: FIN,
      reason: MOTIF,
      document: pieces[0],
      employer_percent: 100,
      cnss_percent: 0,
      share_document: pieces[1],
    });
    return (await vivante()).name;
  };
  const statut = async (nom: string) => (await absences()).find((a) => a.name === nom)?.status;
  const premiere = await demander();
  const direction = await ouvrir(browser, RH, 'direction', page(premiere));
  let tiroir = await agir(direction, 'Refuser', 'Refuser cette absence');
  await tiroir.getByRole('button', { name: 'Refuser cette absence' }).click();
  await attendreRefus(direction, /[Pp]ourquoi/);
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Refuser cette absence' }).click();
  await expect.poll(() => statut(premiere)).toBe('Refusee');

  const seconde = await demander();
  await expect(tiroir).toBeHidden(); // l'écran se recharge de lui-même : partir avant lui couperait son chargement
  await aller(direction, RH + page(seconde));
  tiroir = await agir(direction, 'Accorder cette absence', 'Accorder cette absence');
  await tiroir.getByRole('button', { name: 'Accorder cette absence' }).click();
  await expect.poll(() => statut(seconde)).toBe('Accordee');

  const gestrh = await ouvrir(browser, RH, 'gestrh', page(seconde));
  tiroir = await agir(gestrh, 'Corriger les dates', 'Corriger les dates');
  await expect(tiroir.getByLabel('Premier jour d’absence')).toHaveValue(DEBUT);
  await tiroir.getByLabel('Dernier jour d’absence').fill(FIN.replace(/20$/, '15'));
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByLabel('Pièce de la correction').setInputFiles(piece('reprise.pdf'));
  await tiroir.getByRole('button', { name: 'Demander cette correction' }).click();
  await expect.poll(async () => Boolean((await vivante())?.change_requested_by)).toBe(true);
  expect((await vivante()).last_day).toBe(FIN);
  await direction.reload();
  tiroir = await agir(direction, 'Accorder cette correction', 'Accorder cette correction');
  await tiroir.getByRole('button', { name: 'Accorder cette correction' }).click();
  await expect.poll(async () => (await vivante()).last_day).toBe(FIN.replace(/20$/, '15'));

  await gestrh.reload();
  tiroir = await agir(gestrh, 'Annuler cette absence', 'Annuler cette absence');
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Annuler cette absence' }).click();
  await expect.poll(async () => Boolean((await vivante())?.change_requested_by)).toBe(true);
  await direction.reload();
  tiroir = await agir(direction, 'Accorder cette correction', 'Accorder cette correction');
  await tiroir.getByRole('button', { name: 'Accorder cette correction' }).click();
  await expect.poll(() => statut(seconde)).toBe('Annulee');
});

test('ni un salarié ni la comptable n’ouvrent la page des absences', async ({ browser }) => {
  for (const compte of ['responsable', 'compta'] as Compte[]) {
    const ecran = await ouvrir(browser, RH, compte);
    await ecran.goto(`${RH}/absences`);
    expect(new URL(ecran.url()).pathname).not.toBe('/absences');
    await ecran.context().close();
  }
});
