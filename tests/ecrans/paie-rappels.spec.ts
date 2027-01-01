/* Les rappels et les suspensions, conduits au navigateur par ceux qui les font, et relus en base :
   ce que dit l'écran ne prouve rien. Contrat : corpus, gestion/G14/CONTRAT-API-RAPPELS.md. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, ESS, libererMois, mois, ouvrir, PDF, RH } from './outils';
import type { Compte, Periode } from './outils';

const p = (period_month: string): Periode => ({ period_year: '2027', period_month });
const [SEPTEMBRE, OCTOBRE, NOVEMBRE, DECEMBRE] = ['09', '10', '11', '12'].map(p);
const API = 'benin_hr.api.rappels';
let base: Base;
let paye: string;
let contrat: string;

/** Un rappel ne se supprime pas une fois passé : rejeté, il ne compte plus pour personne. */
async function nettoyer(): Promise<void> {
  for (const m of [DECEMBRE, NOVEMBRE, OCTOBRE, SEPTEMBRE]) await libererMois(m);
  const direction = await Base.ouvrir('direction');
  for (const r of await direction.lire(`${API}.list_rappels`, { employee: paye }))
    if (['Demande', 'Approuve'].includes(r.status))
      await direction.appeler(`${API}.reject_rappel`, { rappel: r.name, reason: 'Parcours d’écran' });
  // Un parcours coupé laisse sa correction en attente : la page en montrerait deux.
  for (const { name } of await direction.liste('Avenant', {
    contract: contrat,
    status: ['in', ['Brouillon', 'Valide RH', 'Valide Direction']],
  }))
    await direction.modifier('Avenant', name, { status: 'Rejete' });
  await direction.fermer();
  const admin = await Base.ouvrir('admin');
  for (const doctype of ['Prime Assignment', 'Heures Supplementaires'])
    for (const { name } of await admin.liste(
      doctype,
      doctype === 'Prime Assignment' ? { target_employee: paye } : { employee: paye, status: 'Validee' },
    ))
      await admin.supprimer(doctype, name);
  // Une suspension en cours se termine avant de se retirer : le serveur ne reprend pas un contrat sans ses dates.
  const { status, suspensions } = await admin.document('Localized Contract', contrat);
  if (status === 'Suspendu')
    await admin.modifier('Localized Contract', contrat, {
      status: 'Actif',
      suspensions: suspensions.map((s: any) => ({ ...s, end_date: s.end_date ?? s.start_date })),
    });
  await admin.fermer();
  for (const { name } of suspensions) await effacer(name);
}
/** Une suspension enregistrée ne s'efface qu'à deux, par un avenant et sa pièce (MANDAT-G19). */
async function effacer(suspension: string): Promise<void> {
  const [rh, chef] = [await Base.ouvrir('rh'), await Base.ouvrir('direction')];
  const nom = await rh.creer('Avenant', {
    contract: contrat,
    amendment_type: 'Suspension',
    suspension,
    suspension_removed: 1,
    effective_date: new Date().toISOString().slice(0, 10),
    reason: 'Parcours d’écran',
    document: await rh.deposer('decision-essai.pdf'),
  });
  await rh.modifier('Avenant', nom, { status: 'Valide RH' });
  for (const status of ['Valide Direction', 'Signe']) await chef.modifier('Avenant', nom, { status });
  await rh.modifier('Avenant', nom, { status: 'Applique' });
  await rh.fermer();
  await chef.fermer();
}
test.beforeAll(async () => {
  base = await Base.ouvrir('gestpaie');
  [{ name: paye }] = await base.liste('Employee', { user_id: 'rf-g-paye@exemple.test' });
  [{ name: contrat }] = await base.liste('Localized Contract', {
    employee: paye,
    status: ['in', ['Actif', 'Suspendu']],
  });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(() => base.fermer());

const rappels = (): Promise<any[]> => base.lire(`${API}.list_rappels`, { employee: paye });
/** Les rappels de ce passage : ceux d'avant sont rejetés, et le restent. */
const vivants = async () => (await rappels()).filter((r) => r.status !== 'Rejete');
async function bulletin(campagne: string): Promise<any> {
  const [{ name }] = await base.liste('Payroll Slip', { payroll_run: campagne, employee: paye });
  return base.document('Payroll Slip', name);
}
const lignes = (b: any) => b.components.filter((c: any) => c.kind === 'Rappel').map((c: any) => c.amount);
/** À quoi sont jointes les pièces de ce nom, à cette adresse si elle est donnée. */
async function pieces(nom: RegExp, adresse?: string): Promise<(string | null)[]> {
  const admin = await Base.ouvrir('admin');
  const toutes = await admin.liste('File', adresse ? { file_url: adresse } : { file_name: ['like', '%suspension%'] }, [
    'file_name',
    'attached_to_doctype',
  ]);
  await admin.fermer();
  return toutes.filter((f: any) => nom.test(f.file_name)).map((f: any) => f.attached_to_doctype);
}
/** Ce que la liste montre d'une demande, tel que l'écran le renvoie. */
async function repere(nom: string): Promise<string> {
  const r = (await rappels()).find((x) => x.name === nom);
  return JSON.stringify([
    r.employee,
    r.origin_year,
    r.origin_month,
    r.amount,
    r.monthly_cap,
    r.reason,
    r.document,
    r.proposal_code,
    r.proposed_amount,
    r.requested_by,
    r.overtime,
  ]);
}
const nomDe = async () => (await base.document('Employee', paye)).employee_name as string;

const appeler = (ecran: Page, adresse: string, data?: unknown): Promise<{ status: number; corps: string }> =>
  ecran.evaluate(
    async ([a, d]) => {
      const r = await fetch(
        a as string,
        d ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) } : {},
      );
      return { status: r.redirected ? 302 : r.status, corps: await r.text() };
    },
    [adresse, data] as const,
  );

/** Ouvre la demande, choisit la personne et le mois, et lit ce que le mois devait. */
async function preparer(ecran: Page, m: Periode) {
  await ecran.goto(`${RH}/paie/rappels`);
  await ecran.getByRole('button', { name: 'Demander un rappel' }).click();
  const tiroir = ecran.getByRole('dialog', { name: 'Demander un rappel' });
  await tiroir.getByLabel('Pour qui ?').fill(await nomDe());
  await tiroir.getByRole('button', { name: new RegExp(paye) }).click();
  await tiroir.getByLabel('Mois', { exact: true }).selectOption(m.period_month);
  await tiroir.getByLabel('Année', { exact: true }).selectOption(m.period_year);
  await tiroir.getByRole('button', { name: 'Voir ce que ce mois devait' }).click();
  await expect(tiroir.locator('#rappel-dit')).not.toBeEmpty();
  return tiroir;
}
const ligne = (ecran: Page, nom: string) => ecran.locator(`[data-rappel="${nom}"]`);

/** Approuve à l'écran ; il prévient quand la demande va contre le calcul, sans promettre de garder une réponse. */
async function approuver(
  browser: Browser,
  compte: Compte,
  rappel: string,
  contraire = false,
  motif = contraire,
  heures = false,
): Promise<Page> {
  const ecran = await ouvrir(browser, RH, compte, '/paie/rappels');
  await ligne(ecran, rappel)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  const tiroir = ecran.getByRole('dialog', { name: 'Approuver un rappel' });
  const bouton = tiroir.getByRole('button', { name: 'Approuver ce rappel' });
  await expect(tiroir.getByText('La demande et le calcul ne disent pas la même chose')).toHaveCount(1);
  await expect(tiroir.getByText('La demande et le calcul ne disent pas la même chose')).toBeVisible({
    visible: contraire,
  });
  await expect(tiroir.getByText('Il paie aussi les heures supplémentaires en retard')).toBeVisible({ visible: heures });
  await expect(tiroir.getByText('Rien ne permet au système de vérifier')).toBeVisible({ visible: motif && !contraire });
  // Le serveur garde le motif : il se demande dès que le montant n'est pas celui du calcul, même inconnu.
  await expect(tiroir.getByRole('textbox')).toHaveCount(motif ? 1 : 0);
  if (motif) {
    await bouton.click();
    await attendreRefus(ecran, /À remplir : Pourquoi l’approuver/);
    await tiroir.getByRole('textbox').fill('Vérifié avec la feuille de présence');
  }
  await bouton.dblclick();
  await expect(ligne(ecran, rappel)).toContainText('Approuvé');
  return ecran;
}

test('[P19] 44 000 F oubliés : proposés, demandés, approuvés par une autre personne, lus sur le bulletin', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const prime = {
    prime_type: 'LOGEMENT',
    target_type: 'Salarié',
    target_employee: paye,
    amount_type: 'Fixe',
    amount: 44000,
    effective_from: '2027-09-01',
    effective_to: '2027-09-30',
    is_active: 1,
  };
  await base.creer('Prime Assignment', prime);

  // Une pièce à elle : Frappe range deux contenus égaux sous une seule adresse, et celle d'un autre parcours s'y joindrait.
  const sienne = Buffer.concat([PDF, Buffer.from(`\n% ${Date.now()}\n`)]);
  const paie = await ouvrir(browser, RH, 'paie');
  const tiroir = await preparer(paie, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).toContainText(
    /devait 344\s000\sF.*payé 300\s000\sF.*Il reste 44\s000\sF à verser/,
  );
  await expect(tiroir.getByLabel('Montant brut, en francs')).toHaveValue('44000');
  await expect(tiroir.getByRole('radio', { name: /On lui doit/ })).toBeChecked();

  // Sans motif, rien ne part ; un faux PDF non plus.
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await attendreRefus(paie, /À remplir : motif/);
  await tiroir.getByLabel('Motif', { exact: true }).fill('prime oubliée en septembre');
  await tiroir
    .getByLabel(/Pièce qui le justifie/)
    .setInputFiles({ name: 'note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('<script>1</script>') });
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await attendreRefus(paie, /Joignez un PDF, ou une photo/);
  await tiroir
    .getByLabel(/Pièce qui le justifie/)
    .setInputFiles({ name: 'note.pdf', mimeType: 'application/pdf', buffer: PDF.subarray(0, 60) });
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await attendreRefus(paie, /rien n’a été enregistré/);
  expect(await vivants()).toHaveLength(0);

  await tiroir
    .getByLabel(/Pièce qui le justifie/)
    .setInputFiles({ name: 'note.pdf', mimeType: 'application/pdf', buffer: sienne });
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).dblclick();
  await expect(paie.locator('.rh-toast.ok')).toContainText(/Rappel demandé, 44\s000\sF à verser/);
  const [demande, ...trop] = await vivants();
  expect(trop).toEqual([]);
  expect(demande).toMatchObject({ amount: 44000, status: 'Demande', proposal_code: 'PROPOSED' });
  expect(demande.document).toMatch(/^\/private\/files\//);
  // Jointe au rappel, et aucune copie orpheline. Le même contenu garde la même adresse : un avenant peut porter le même PDF d'essai.
  const jointes = await pieces(/^piece-rappel-2027-09/, demande.document);
  expect(jointes).toContain('Rappel Paie');
  expect(jointes.every(Boolean)).toBe(true);

  // Qui demande n'approuve pas : aucun bouton, et l'appel forcé est refusé en clair.
  await expect(ligne(paie, demande.name)).toBeVisible();
  await expect(ligne(paie, demande.name).getByRole('button', { name: /^Approuver/ })).toHaveCount(0);
  const force = await appeler(paie, '/api/paie/rappel', {
    geste: 'approuver',
    rappel: demande.name,
    vu: await repere(demande.name),
  });
  expect(force.status).toBe(403);
  expect(force.corps).toContain('Ce geste revient à la personne qui paie');
  expect((await vivants())[0].status).toBe('Demande');

  // La direction lit la pièce, puis approuve.
  const direction = await approuver(browser, 'direction', demande.name);
  const piece = await direction.evaluate(async (r) => {
    const rep = await fetch(`/api/paie/piece?rappel=${r}`);
    return [rep.status, rep.headers.get('content-type')];
  }, demande.name);
  expect(piece).toEqual([200, 'application/pdf']);

  const octobre = await amenerMois(OCTOBRE, 'Generee');
  const b = await bulletin(octobre);
  expect(lignes(b)).toEqual([44000]);
  await paie.goto(`${RH}/paie/rappels`);
  await paie.getByText(/^Voir (ce rappel|les \d+ rappels)$/).click();
  await expect(ligne(paie, demande.name)).toContainText('Versé au bulletin');
  const salarie = await ouvrir(browser, ESS, 'paye', `/bulletin?id=${b.name}`);
  const rubrique = salarie.getByRole('row', { name: /Rappel de septembre 2027 : prime oubliée/ });
  await expect(rubrique).toContainText(/44\s000/);
});

test('[P19] 23 333 F reçus en trop : repris en deux mois, par trois personnes', async ({ browser }) => {
  test.setTimeout(120_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  // Le responsable RH demande, contre le calcul : l'écran le dit, et laisse faire.
  const rh = await ouvrir(browser, RH, 'rh');
  const tiroir = await preparer(rh, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).toContainText('Ce mois a payé ce qu’il devait');
  await expect(tiroir.getByLabel('Montant brut, en francs')).toHaveValue('');
  await tiroir.getByRole('radio', { name: /Elle a trop reçu/ }).check();
  await tiroir.getByLabel('Montant brut, en francs').fill('23 333');
  await tiroir.getByLabel(/Reprise au plus par mois/).fill('11 667');
  await tiroir.getByLabel('Motif', { exact: true }).fill('jours comptés deux fois');
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Rappel demandé');
  const [demande] = await vivants();
  expect(demande).toMatchObject({ amount: -23333, monthly_cap: 11667, proposal_code: 'NOTHING_DUE' });

  // Demandé mais pas approuvé : la génération le dit, et ne reprend rien.
  const attente = await amenerMois(OCTOBRE, 'Preparation');
  expect(lignes(await bulletin(attente))).toEqual([]);
  const paie = await ouvrir(browser, RH, 'paie', '/paie?mois=2027-10');
  await expect(paie.locator('[data-rapport]')).toContainText('personne ne l’a encore approuvé');

  await approuver(browser, 'finance', demande.name, true);

  const octobre = await amenerMois(OCTOBRE, 'Generee');
  expect(lignes(await bulletin(octobre))).toEqual([-11667]);
  await paie.goto(`${RH}/paie/rappels`);
  await expect(ligne(paie, demande.name)).toContainText(/11\s667\sF repris, reste 11\s666\sF à reprendre/);
  const salarie = await ouvrir(browser, ESS, 'paye', `/bulletin?id=${(await bulletin(octobre)).name}`);
  await expect(salarie.getByRole('row', { name: /Trop-perçu de septembre 2027/ })).toContainText(
    /Il reste 11\s666\sF à reprendre après ce bulletin.*−11\s667/,
  );

  const novembre = await amenerMois(NOVEMBRE, 'Preparation');
  expect(lignes(await bulletin(novembre))).toEqual([-11666]);
  expect((await vivants())[0]).toMatchObject({ status: 'Solde', remaining_amount: 0 });
});

test('[P19] coupure, session finie, clavier et 360 px : une demande ne part jamais à moitié', async ({ browser }) => {
  test.setTimeout(90_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const ecran = await ouvrir(browser, RH, 'paie');
  await ecran.setViewportSize({ width: 360, height: 740 });
  const tiroir = await preparer(ecran, SEPTEMBRE);
  expect(await ecran.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // Au clavier : du sens au motif, sans la souris.
  await tiroir.getByRole('radio', { name: /On lui doit/ }).focus();
  await ecran.keyboard.press('Space');
  await ecran.keyboard.press('Tab');
  await ecran.keyboard.type('5.000');
  await ecran.keyboard.press('Tab');
  await ecran.keyboard.type('essai');
  const envoyer = tiroir.getByRole('button', { name: 'Demander ce rappel' });
  await envoyer.click();
  await attendreRefus(ecran, /francs entiers, sans point ni virgule/);

  await tiroir.getByLabel('Montant brut, en francs').fill('5000');
  await ecran.route('**/api/paie/rappel', (r) => r.abort());
  await envoyer.click();
  await expect(tiroir.getByRole('alert')).toBeVisible();
  await expect(ecran.locator('.rh-toast.ok')).toHaveCount(0);
  await expect(tiroir.getByLabel('Motif', { exact: true })).toHaveValue('essai');
  await ecran.unroute('**/api/paie/rappel');
  await ecran.context().clearCookies();
  await envoyer.click();
  await attendreRefus(ecran, /session|Non authentifié|reconnect/i);
  expect(await vivants()).toHaveLength(0);
});

test('[P19] le système ne sait pas : le montant reste vide, rien n’est repris d’une autre saisie, aucun écart inventé', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const name = await base.creer('Prime Assignment', {
    prime_type: 'LOGEMENT',
    target_type: 'Salarié',
    target_employee: paye,
    amount_type: 'Fixe',
    amount: 44000,
    effective_from: '2027-09-01',
    is_active: 1,
  });
  await amenerMois(SEPTEMBRE, 'Generee');
  await base.modifier('Prime Assignment', name, { amount: 50000 }); // corrigée à la main : sans date
  const paie = await ouvrir(browser, RH, 'paie');
  const tiroir = await preparer(paie, SEPTEMBRE);
  const montant = tiroir.getByLabel('Montant brut, en francs');
  const motif = tiroir.getByLabel('Motif', { exact: true });
  await expect(tiroir.locator('#rappel-dit')).toContainText('a changé sans date');
  await expect(montant).toHaveValue('');
  await tiroir.getByRole('radio', { name: /On lui doit/ }).check();
  await motif.fill('écrit pour septembre');
  await tiroir
    .getByLabel(/Pièce qui le justifie/)
    .setInputFiles({ name: 'note.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await attendreRefus(paie, /À remplir : montant/);
  expect(await vivants()).toHaveLength(0);

  // Un autre mois : ce qui était écrit pour septembre ne part pas avec lui.
  await tiroir.getByLabel('Mois', { exact: true }).selectOption('08');
  await tiroir.getByRole('button', { name: 'Voir ce que ce mois devait' }).click();
  await expect(tiroir.locator('#rappel-dit')).toContainText('n’a pas été payé dans ce logiciel');
  await expect(motif).toHaveValue('');
  await expect(tiroir.getByLabel(/Pièce qui le justifie/)).toHaveValue('');
  await expect(tiroir.getByRole('radio', { name: /On lui doit/ })).not.toBeChecked();
  await tiroir.getByRole('radio', { name: /On lui doit/ }).check();
  await montant.fill('1000');
  await motif.fill('payé hors du logiciel');
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await expect(paie.locator('.rh-toast.ok')).toContainText('Rappel demandé');
  const [demande] = await vivants();
  expect(demande).toMatchObject({ amount: 1000, proposal_code: 'NO_CAMPAIGN', document: null });
  // Pas de calcul, donc pas de désaccord à l'écran ; le motif, lui, reste au dossier.
  await approuver(browser, 'finance', demande.name, false, true);
  expect((await vivants())[0].approval_reason).toBe('Vérifié avec la feuille de présence');
});

test('[P19] le mois d’origine refait : l’approbation est refusée, en clair', async ({ browser }) => {
  test.setTimeout(90_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const paie = await Base.ouvrir('paie');
  const r = await paie.appeler(`${API}.request_rappel`, {
    employee: paye,
    period_year: '2027',
    period_month: '09',
    amount: 12000,
    reason: 'Essai',
  });
  await paie.fermer();
  const ecran = await ouvrir(browser, RH, 'direction', '/paie/rappels');
  await libererMois(SEPTEMBRE);
  await amenerMois(SEPTEMBRE, 'Preparation');
  await ligne(ecran, r.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  const tiroir = ecran.getByRole('dialog', { name: 'Approuver un rappel' });
  await tiroir.getByRole('textbox').fill('Essai');
  await tiroir.getByRole('button', { name: 'Approuver ce rappel' }).click();
  await expect(tiroir.getByRole('alert')).toBeVisible();
  await expect(ecran.locator('.rh-toast.ok')).toHaveCount(0);
  expect((await vivants())[0].status).toBe('Demande');
});

test('[P10] deux onglets : valider un mois dont les montants ont bougé est refusé, puis relu', async ({ browser }) => {
  test.setTimeout(90_000);
  await amenerMois(OCTOBRE, 'Preparation');
  const finance = await ouvrir(browser, RH, 'finance', '/paie?mois=2027-10');
  await base.creer('Prime Assignment', {
    prime_type: 'LOGEMENT',
    target_type: 'Salarié',
    target_employee: paye,
    amount_type: 'Fixe',
    amount: 7000,
    effective_from: '2027-10-01',
    is_active: 1,
  });
  const paie = await Base.ouvrir('paie');
  await paie.appeler('benin_hr.api.payroll_cycle.generate_slips', {
    payroll_run: (await mois(OCTOBRE)).payroll_run,
  });
  await paie.fermer();
  const valider = async () => {
    await finance.locator('[data-geste="validate_finance"]').click();
    await finance
      .getByRole('dialog')
      .getByRole('button', { name: /^Valider/ })
      .click();
  };
  await valider();
  await attendreRefus(finance, /Rechargez|a changé/);
  expect((await mois(OCTOBRE)).status).toBe('Preparation');
  await finance.reload();
  await valider();
  await expect.poll(async () => (await mois(OCTOBRE)).status, { timeout: 15_000 }).toBe('Validee finance');
});

test('[P20] un contrat suspendu dix jours : la paie les retire, puis en paie la moitié sur décision', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const rh = await ouvrir(browser, RH, 'rh', '/contrats');
  const detail = rh.getByRole('dialog', { name: /^Contrat/ });
  const ouvrirContrat = async (ecran: Page) => {
    await ecran.goto(`${RH}/contrats`);
    await ecran.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  };
  const suspendre = async (part?: string, piece?: boolean) => {
    await ouvrirContrat(rh);
    await rh.getByRole('button', { name: 'Suspendre ce contrat' }).click();
    const t = rh.getByRole('dialog', { name: 'Suspendre un contrat' });
    await t.getByLabel('Premier jour suspendu').fill('2027-11-11');
    await t.getByLabel(/Dernier jour suspendu/).fill('2027-11-20');
    await t.getByLabel('Motif').fill('Mise à pied');
    if (part) await t.getByLabel(/Part du salaire/).fill(part);
    if (piece)
      await t
        .getByLabel(/Décision écrite/)
        .setInputFiles({ name: 'decision.pdf', mimeType: 'application/pdf', buffer: PDF });
    await t.getByRole('button', { name: 'Enregistrer la suspension' }).dblclick();
    return t;
  };
  const plein = await bulletin(await amenerMois(NOVEMBRE, 'Preparation'));
  const baseDe = (b: any) => b.components.find((c: any) => c.kind === 'Base').amount;

  await suspendre();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Suspension enregistrée');
  const { suspensions } = await base.document('Localized Contract', contrat);
  expect(suspensions).toHaveLength(1);
  expect(suspensions[0]).toMatchObject({ start_date: '2027-11-11', end_date: '2027-11-20', paid_percent: 0 });
  const retire = await bulletin(await amenerMois(NOVEMBRE, 'Preparation'));
  expect(baseDe(retire)).toBe(Math.round((baseDe(plein) * 20) / 30));

  await ouvrirContrat(rh);
  await expect(detail).toContainText('Du 11/11/2027 au 20/11/2027');
  // Elle n'a pas eu lieu : la RH le propose, avec sa pièce, et la direction décide.
  await detail.getByRole('button', { name: /^Corriger :/ }).click();
  const retrait = rh.getByRole('dialog', { name: 'Corriger une suspension' });
  await retrait.getByLabel(/Cette suspension n’a pas eu lieu/).check();
  await expect(retrait.getByLabel('Premier jour suspendu')).toBeHidden();
  await retrait.getByLabel('Pourquoi ?').fill('Parcours d’écran');
  await retrait
    .getByLabel('La décision écrite')
    .setInputFiles({ name: 'decision.pdf', mimeType: 'application/pdf', buffer: PDF });
  await retrait.getByRole('button', { name: 'Proposer cette correction' }).click();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Correction proposée');
  expect((await base.document('Localized Contract', contrat)).suspensions).toHaveLength(1);
  const corrections = (e: Page) => e.locator('[data-avenant]').filter({ hasText: 'Rf-g Paye' });
  const valider = async (e: Page, verbe: RegExp) => {
    await e.goto(`${RH}/contrats`);
    await corrections(e).getByRole('button', { name: verbe }).click();
    await e.getByRole('dialog', { name: verbe }).getByRole('button', { name: verbe }).click();
  };
  await valider(await ouvrir(browser, RH, 'direction', '/contrats'), /^Approuver/);
  await expect.poll(async () => (await base.liste('Avenant', { contract: contrat, status: 'Signe' })).length).toBe(1);
  await valider(rh, /^Appliquer/);
  await expect.poll(async () => (await base.document('Localized Contract', contrat)).suspensions.length).toBe(0);

  // Payer une part demande la décision écrite.
  const t = await suspendre('50');
  await attendreRefus(rh, /décision écrite : joignez-la/);
  expect((await base.document('Localized Contract', contrat)).suspensions).toHaveLength(0);
  await t
    .getByLabel(/Décision écrite/)
    .setInputFiles({ name: 'decision.pdf', mimeType: 'application/pdf', buffer: PDF });
  await t.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await expect(rh.locator('.rh-toast.ok')).toContainText('Suspension enregistrée');
  const moitie = await bulletin(await amenerMois(NOVEMBRE, 'Preparation'));
  expect(baseDe(moitie)).toBe(Math.round((baseDe(plein) * 25) / 30));
  await ouvrirContrat(rh);
  const lien = await detail.getByRole('link', { name: /^Voir la décision/ }).getAttribute('href');
  expect((await appeler(rh, lien!)).status).toBe(200);
  // Jointe après l'écriture : une autre personne qui lit le contrat lit la décision.
  const gestion = await ouvrir(browser, RH, 'gestrh');
  await ouvrirContrat(gestion);
  const vue = gestion.getByRole('dialog', { name: /^Contrat/ }).getByRole('link', { name: /^Voir la décision/ });
  await expect(vue).toHaveAttribute('href', lien!);
  const ouverte = await gestion.evaluate(async (a) => {
    const r = await fetch(a);
    return [r.status, r.headers.get('content-type'), (await r.blob()).size];
  }, lien!);
  expect(ouverte).toEqual([200, 'application/pdf', PDF.length]);
});

test('[P20] une réponse perdue après l’écriture : la fiche dit « suspension sans sa pièce »', async ({ browser }) => {
  const rh = await Base.ouvrir('rh');
  await rh.modifier('Localized Contract', contrat, {
    suspensions: [
      {
        start_date: '2027-12-11',
        end_date: '2027-12-12',
        reason: 'Mise à pied',
        paid_percent: 50,
        decision: '/private/files/jointe-a-rien.pdf',
      },
    ],
  });
  await rh.fermer();
  const ecran = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await ecran.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  const detail = ecran.getByRole('dialog', { name: /^Contrat/ });
  await expect(detail).toContainText('Suspension sans sa pièce');
  await expect(detail.getByRole('link', { name: /^Voir la décision/ })).toHaveCount(0);
});

test('[P20] une suspension refusée ne laisse pas sa décision au dossier', async ({ browser }) => {
  const rh = await ouvrir(browser, RH, 'rh', '/contrats');
  const avant = await pieces(/^decision-suspension-2019-01-01/);
  await rh.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await rh.getByRole('button', { name: 'Suspendre ce contrat' }).click();
  const t = rh.getByRole('dialog', { name: 'Suspendre un contrat' });
  await t.getByLabel('Premier jour suspendu').fill('2019-01-01'); // avant le contrat : le serveur refuse
  await t.getByLabel(/Dernier jour suspendu/).fill('2019-01-10');
  await t.getByLabel('Motif').fill('Mise à pied');
  await t
    .getByLabel(/Décision écrite/)
    .setInputFiles({ name: 'decision.pdf', mimeType: 'application/pdf', buffer: PDF });
  await t.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await attendreRefus(rh, /dans les dates du contrat/);
  expect(await pieces(/^decision-suspension-2019-01-01/)).toEqual(avant);
  expect((await base.document('Localized Contract', contrat)).suspensions).toHaveLength(0);
});

test('[P20] le contrat change pendant que la pièce se lit : la suspension part sur le bon', async ({ browser }) => {
  const rh = await ouvrir(browser, RH, 'rh', '/contrats');
  await rh.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await rh.getByRole('button', { name: 'Suspendre ce contrat' }).click();
  const t = rh.getByRole('dialog', { name: 'Suspendre un contrat' });
  await t.getByLabel('Premier jour suspendu').fill('2027-12-11');
  await t.getByLabel(/Dernier jour suspendu/).fill('2027-12-12');
  await t.getByLabel('Motif').fill('Mise à pied');
  await t
    .getByLabel(/Décision écrite/)
    .setInputFiles({ name: 'decision.pdf', mimeType: 'application/pdf', buffer: PDF });
  const envoi = rh.waitForRequest('**/api/contrats/suspendre');
  // Dans le même instant : l'envoi commence, puis le tiroir se rouvre sur un autre contrat.
  await t.getByRole('button', { name: 'Enregistrer la suspension' }).evaluate((b) => {
    b.click();
    b.closest<HTMLElement>('.rh-drawer')!.dataset.valeurs = JSON.stringify({ contrat: 'UN-AUTRE', version: 'x' });
  });
  expect((await envoi).postDataJSON()).toMatchObject({ contrat, geste: 'suspendre' });
  await expect(rh.locator('.rh-toast.ok')).toContainText('Suspension enregistrée');
});

test('[P20] une suspension qui touche un mois déjà validé : l’écran nomme le mois et demande un rappel', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await amenerMois(NOVEMBRE, 'Generee');
  const rh = await ouvrir(browser, RH, 'rh', '/contrats');
  await rh.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await rh.getByRole('button', { name: 'Suspendre ce contrat' }).click();
  const t = rh.getByRole('dialog', { name: 'Suspendre un contrat' });
  await t.getByLabel('Premier jour suspendu').fill('2027-11-11');
  await t.getByLabel(/Dernier jour suspendu/).fill('2027-11-20');
  await t.getByLabel('Motif').fill('Saisie en retard');
  await t.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await expect(rh.locator('[data-suite]')).toContainText('Novembre 2027 est déjà validé');
  await expect(rh.locator('[data-suite]')).toContainText('demande un rappel');
  await expect(rh.locator('[data-suite]')).toBeInViewport(); // le geste est parti du bas de la liste
  await rh.reload();
  await expect(rh.locator('[data-suite]')).toHaveCount(0);

  // Le gestionnaire RH ne voit pas les campagnes de moins de cinq bulletins : l'écran le dit, au lieu de se taire.
  const gestion = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await gestion.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await gestion.getByRole('button', { name: 'Suspendre ce contrat' }).click();
  const g = gestion.getByRole('dialog', { name: 'Suspendre un contrat' });
  // Septembre : `organismes.spec.ts` valide octobre, et ce compte le voit dès cinq bulletins.
  await g.getByLabel('Premier jour suspendu').fill('2026-09-07');
  await g.getByLabel(/Dernier jour suspendu/).fill('2026-09-11');
  await g.getByLabel('Motif').fill('Saisie en retard');
  await g.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await expect(gestion.locator('[data-suite]')).toContainText('Votre compte ne voit pas tous les mois');
});

test('[P19] le montant change pendant la lecture : l’approbation est refusée, et dit le nouveau', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const paie = await Base.ouvrir('paie');
  const r = await paie.appeler(`${API}.request_rappel`, {
    employee: paye,
    period_year: '2027',
    period_month: '09',
    amount: 7000,
    reason: 'Essai',
  });
  const ecran = await ouvrir(browser, RH, 'direction', '/paie/rappels');
  await paie.modifier('Rappel Paie', r.name, { amount: 700000 });
  await ligne(ecran, r.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await ecran.getByLabel('Pourquoi l’approuver ?').fill('Essai');
  await ecran.getByRole('button', { name: 'Approuver ce rappel' }).click();
  await attendreRefus(ecran, /porte maintenant sur 700\s000\sF à verser/);
  expect((await vivants())[0]).toMatchObject({ status: 'Demande', amount: 700000 });
  // Même montant, autre motif : la personne n'a pas lu cette demande-là non plus.
  await ecran.reload();
  await paie.modifier('Rappel Paie', r.name, { reason: 'Un autre motif' });
  await paie.fermer();
  await ligne(ecran, r.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await ecran.getByLabel('Pourquoi l’approuver ?').fill('Essai');
  await ecran.getByRole('button', { name: 'Approuver ce rappel' }).click();
  await attendreRefus(ecran, /a changé pendant que vous la lisiez/);
  expect((await vivants())[0].status).toBe('Demande');
  await ecran.reload();
  await ligne(ecran, r.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await ecran.getByLabel('Pourquoi l’approuver ?').fill('Essai');
  await ecran.getByRole('button', { name: 'Approuver ce rappel' }).click();
  await expect(ecran.locator('.rh-toast.ok')).toContainText(/Rappel approuvé : 700\s000\sF à verser/);
  await expect(ligne(ecran, r.name)).toContainText('Pas encore sur un bulletin');
  await expect(ligne(ecran, r.name)).not.toContainText('Sera versé');
});

test('[P19] des heures en retard : un rappel les paie, et plus rien d’autre ne les réclame', async ({ browser }) => {
  test.setTimeout(120_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const declarer = async (h_41_48: number): Promise<string> => {
    const salarie = await Base.ouvrir('paye');
    const nom = await salarie.creer('Heures Supplementaires', {
      employee: paye,
      period_month: '09',
      period_year: '2027',
      h_41_48,
    });
    await salarie.fermer();
    const rh = await Base.ouvrir('rh');
    await rh.appeler('benin_hr.api.self_requests.decide_heures_sup', { name: nom, approve: 1 });
    await rh.fermer();
    return nom;
  };
  const heures = await declarer(6);
  const etat = async (nom = heures) => (await base.document('Heures Supplementaires', nom)).status;
  expect(await etat()).toBe('Validee');

  // La génération suivante les nomme, et ne dit pas de les ressaisir.
  await amenerMois(OCTOBRE, 'Preparation');
  const paie = await ouvrir(browser, RH, 'paie', '/paie?mois=2027-10');
  await expect(paie.locator('[data-rapport]')).toContainText('ne ressaisissez pas ces heures : demandez un rappel');

  const tiroir = await preparer(paie, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).toContainText('à verser');
  await expect(tiroir.getByRole('checkbox', { name: /paie aussi les heures en retard/ })).not.toBeChecked();
  // Un autre montant que le calcul : la case dit que ces heures y sont.
  await tiroir.getByLabel('Montant brut, en francs').fill('9999');
  await tiroir.getByRole('checkbox', { name: /paie aussi les heures en retard/ }).check();
  await tiroir.getByLabel('Motif', { exact: true }).fill('heures de septembre');
  // Une autre déclaration validée après la lecture n'est pas dans ce montant : elle reste due.
  const tardives = await declarer(3);
  await tiroir.getByRole('button', { name: 'Demander ce rappel' }).click();
  await expect(paie.locator('.rh-toast.ok')).toContainText('Rappel demandé');
  const [demande] = await vivants();
  expect(demande.overtime).toEqual([heures]);
  await expect(ligne(paie, demande.name)).toContainText('Il paie aussi les heures supplémentaires');
  await approuver(browser, 'finance', demande.name, true, true, true);
  expect(await etat()).toBe('Payee par rappel');
  expect(await etat(tardives)).toBe('Validee');
  await libererMois(OCTOBRE);
  const octobre = await amenerMois(OCTOBRE, 'Generee');
  expect(lignes(await bulletin(octobre))).toEqual([9999]);
  await paie.goto(`${RH}/paie?mois=2027-10`);
  // Celles du rappel ne sont plus réclamées ; les tardives, elles, le sont encore.
  await expect(
    paie.locator('[data-rapport]').getByText('Heures validées, mais aucun bulletin ne les paie'),
  ).toHaveCount(1);
});

test('[P19] un trop-perçu demandé à tort : l’écran le nomme, et ne demande pas l’inverse', async ({ browser }) => {
  test.setTimeout(90_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const rh = await Base.ouvrir('rh');
  await rh.appeler(`${API}.request_rappel`, {
    employee: paye,
    period_year: '2027',
    period_month: '09',
    amount: -50000,
    reason: 'Demandé à tort',
  });
  await rh.fermer();
  const ecran = await ouvrir(browser, RH, 'paie');
  const tiroir = await preparer(ecran, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).toContainText(/Déjà demandé : 50\s000\sF à reprendre/);
  await expect(tiroir.locator('#rappel-dit')).toContainText('faites-le rejeter');
  await expect(tiroir.locator('#rappel-formulaire')).toBeHidden();
  await expect(tiroir.getByRole('button', { name: 'Demander ce rappel' })).toBeHidden();
  await expect(tiroir.locator('#rappel-dit')).not.toContainText('Il manque');

  // Approuvé, et pas encore passé : la même réponse. Une demande inverse ferait partir 50 000 F pour rien.
  const [faux] = await vivants();
  const direction = await approuver(browser, 'direction', faux.name, true);
  await preparer(ecran, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).toContainText('n’est pas encore passé');
  await expect(tiroir.locator('#rappel-formulaire')).toBeHidden();
  await direction.reload();
  await ligne(direction, faux.name)
    .getByRole('button', { name: /^Rejeter/ })
    .click();
  const rejet = direction.getByRole('dialog', { name: 'Rejeter un rappel' });
  await rejet.getByLabel('Pourquoi ?').fill('Demandé à tort');
  await rejet.getByRole('button', { name: 'Rejeter ce rappel' }).click();
  await expect(direction.locator('.rh-toast.ok')).toContainText('Rappel rejeté');
  await preparer(ecran, SEPTEMBRE);
  await expect(tiroir.locator('#rappel-dit')).not.toContainText('va contre le calcul');
});

test('[P20] suspendre sans date de reprise, puis reprendre ; une page ancienne n’écrase rien', async ({ browser }) => {
  test.setTimeout(90_000);
  const aujourdhui = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Africa/Porto-Novo' }).format(new Date());
  const ecran = await ouvrir(browser, RH, 'gestrh', '/contrats');
  const ancienne = await ecran.context().newPage();
  await ancienne.goto(`${RH}/contrats`);
  for (const e of [ancienne, ecran]) {
    await e.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
    await e.getByRole('button', { name: 'Suspendre ce contrat' }).click();
    const t = e.getByRole('dialog', { name: 'Suspendre un contrat' });
    await t.getByLabel('Premier jour suspendu').fill(aujourdhui);
    await t.getByLabel('Motif').fill('Congé non payé');
  }
  await ecran.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await expect(ecran.locator('.rh-toast.ok')).toContainText('le contrat est suspendu');
  expect((await base.document('Localized Contract', contrat)).status).toBe('Suspendu');
  await ancienne.getByRole('button', { name: 'Enregistrer la suspension' }).click();
  await attendreRefus(ancienne, /Quelqu’un a modifié ce contrat/);
  expect((await base.document('Localized Contract', contrat)).suspensions).toHaveLength(1);

  await ecran.goto(`${RH}/contrats`);
  await ecran.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await ecran.getByRole('button', { name: /^Reprendre le contrat/ }).click();
  const t = ecran.getByRole('dialog', { name: 'Reprendre un contrat' });
  await t.getByLabel('Dernier jour suspendu').fill(aujourdhui);
  await t.getByRole('button', { name: 'Reprendre le contrat' }).click();
  await expect(ecran.locator('.rh-toast.ok')).toContainText('Dernier jour suspendu');
  expect(await base.document('Localized Contract', contrat)).toMatchObject({ status: 'Actif' });
});

test('[P20] une suspension court, une autre est prévue : « Reprendre » attend le dernier jour écrit, et vise celle qui court', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const jour = (n: number) =>
    new Intl.DateTimeFormat('fr-CA', { timeZone: 'Africa/Porto-Novo' }).format(Date.now() + n * 86_400_000);
  const poser = async (fin: string) => {
    const rh = await Base.ouvrir('rh');
    await rh.modifier('Localized Contract', contrat, {
      status: 'Suspendu',
      suspensions: [
        { start_date: jour(-5), end_date: fin, reason: 'En cours' },
        { start_date: jour(60), end_date: jour(70), reason: 'Prévue' },
      ],
    });
    await rh.fermer();
  };
  await poser(jour(5));
  const ecran = await ouvrir(browser, RH, 'gestrh', '/contrats');
  await ecran.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  const reprendre = ecran.getByRole('button', { name: /^Reprendre le contrat/ });
  // Son dernier jour est écrit, et n'est pas passé : l'avancer paie des jours, et se fait à deux.
  await expect(ecran.getByRole('button', { name: /^Corriger :/ })).toHaveCount(2);
  await expect(reprendre).toHaveCount(0);
  await nettoyer();
  await poser(jour(0));
  await ecran.goto(`${RH}/contrats`);
  await ecran.getByRole('button', { name: `Voir le contrat ${contrat}` }).click();
  await expect(reprendre).toHaveCount(1);
  await reprendre.click();
  const t = ecran.getByRole('dialog', { name: 'Reprendre un contrat' });
  await t.getByRole('button', { name: 'Reprendre le contrat' }).click();
  await expect(ecran.locator('.rh-toast.ok')).toContainText('Dernier jour suspendu');
  const { status, suspensions } = await base.document('Localized Contract', contrat);
  expect(status).toBe('Actif');
  expect(suspensions.map((s: any) => s.end_date)).toEqual([jour(0), jour(70)]);
});

test('[P19] la page des rappels et ses gestes : ouverts à qui les fait, fermés aux autres', async ({ browser }) => {
  test.setTimeout(90_000);
  for (const [compte, page, geste] of [
    ['direction', 200, 403],
    ['finance', 200, 403], // elle approuve ; demander ne lui revient pas
    ['compta', 403, 403],
    ['responsable', 403, 403],
  ] as [Compte, number, number][]) {
    const ecran = await ouvrir(browser, RH, compte);
    const lue = await appeler(ecran, '/paie/rappels');
    expect([lue.status, lue.corps.includes('Demander un rappel')], compte).toEqual(
      page === 200 ? [200, false] : [expect.any(Number), false],
    );
    const force = await appeler(ecran, '/api/paie/rappel', {
      geste: 'demander',
      employee: paye,
      annee: '2027',
      mois: '09',
      sens: 'manque',
      montant: '1000',
      motif: 'Essai',
    });
    expect(force.status, compte).toBe(geste);
  }
  const salarie = await ouvrir(browser, ESS, 'paye');
  expect(
    await salarie.evaluate(async (u) => (await fetch(u).catch(() => null))?.status ?? 0, `${ESS}/api/paie/rappel`),
  ).toBe(404);
  expect(await vivants()).toHaveLength(0);
});

test('[P19] un rejet qui en rend un autre faux le nomme, et y mène', async ({ browser }) => {
  test.setTimeout(60_000);
  await amenerMois(SEPTEMBRE, 'Generee');
  const paie = await Base.ouvrir('paie');
  const demander = (amount: number) =>
    paie.appeler(`${API}.request_rappel`, {
      employee: paye,
      period_year: '2027',
      period_month: '09',
      amount,
      reason: 'Essai',
    });
  // Le second corrige le premier : le premier rejeté, il ne corrige plus rien.
  const [premier, second] = [await demander(12000), await demander(-12000)];
  await paie.fermer();
  const ecran = await ouvrir(browser, RH, 'direction', '/paie/rappels');
  await ligne(ecran, premier.name)
    .getByRole('button', { name: /^Rejeter/ })
    .click();
  const tiroir = ecran.locator('.rh-drawer.is-open');
  await tiroir.locator('textarea').fill('Demandé à tort');
  await tiroir.locator('[data-envoyer]').click();
  await expect(ecran.locator('.rh-toast.ok')).toContainText('Rappel rejeté');
  const suite = ecran.locator('[data-suite]');
  await expect(suite).toContainText('D’autres rappels du même mois ne tiennent plus');
  await expect(suite).toContainText(/12\s000\sF à reprendre : le calcul dit maintenant qu’il ne reste rien/);
  await suite.getByRole('link').click();
  await expect(ligne(ecran, second.name)).toBeInViewport();
  await expect(ligne(ecran, second.name)).toContainText('À approuver');
});
