/* Retenir pour un tiers, et rendre un prêt : saisi, approuvé, retenu, puis versé, par trois personnes, et relu en base.
   Contrat : corpus, gestion/G18/CONTRAT-API-RETENUES.md. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import {
  amenerMois,
  attendreRefus,
  Base,
  ESS,
  libererMois,
  ouvrir,
  PDF,
  RH,
  CAISSE,
  choisirCaisse,
  aller,
} from './outils';
import type { Compte, Periode } from './outils';

const DECEMBRE: Periode = { period_year: '2027', period_month: '12' };
const API = 'benin_hr.api.retenues';
const MOTIF = 'Parcours d’écran';
/** La même retenue ne se saisit pas deux fois, même arrêtée : chaque passage a la sienne. */
const PASSAGE = Date.now() % 5000;
const BENEFICIAIRE = `Rf-g Bénéficiaire ${PASSAGE}`;
const PAR_MOIS = 20000 + PASSAGE;
let base: Base;
let retenu: string;

const retenues = async (): Promise<any[]> =>
  (await base.lire(`${API}.list_retenues`)).retenues.filter((r: any) => r.employee === retenu);
/** Un arrêt vaut pour un mois à venir : d'ici là, la retenue se dit « En cours ». */
const arretee = (r: any) => r.steps.some((e: any) => e.action === 'Arreter' && e.status === 'Approuve');
const vivante = async () => {
  const liste = (await retenues()).filter((r) => r.state !== 'Rejete' && !arretee(r));
  expect(liste).toHaveLength(1);
  return liste[0];
};
const ecritures = async (): Promise<number> => {
  const compta = await Base.ouvrir('compta');
  const { length } = await compta.liste('Journal Entry', { docstatus: 1 });
  await compta.fermer();
  return length;
};
const bulletin = async (campagne: string): Promise<any> => {
  const [{ name }] = await base.liste('Payroll Slip', { payroll_run: campagne, employee: retenu });
  return base.document('Payroll Slip', name);
};

/** Une retenue approuvée ne se supprime pas : annulée, elle ne se verse plus ; arrêtée, elle ne se retient plus. */
async function nettoyer(): Promise<void> {
  const finance = await Base.ouvrir('finance');
  const { paid } = await finance.appeler(`${API}.get_withheld_to_pay`);
  const prets = (await retenues()).filter((r) => r.kind === 'Pret' && r.payment_journal_entry);
  for (const [piece_type, piece, expected_entry] of [
    ...paid.filter((l: any) => l.employee === retenu).map((l: any) => [l.piece_type, l.piece, l.journal_entry]),
    ...prets.map((r) => ['Retenue Salariale', r.name, r.payment_journal_entry]),
  ])
    await finance.appeler(`${API}.cancel_withheld_payment`, {
      piece_type,
      piece,
      expected_entry,
      reason: MOTIF,
      cash_drawer: CAISSE,
    });
  await libererMois(DECEMBRE);
  for (const r of await retenues()) {
    if (['Demande', 'A verser'].includes(r.state) && !r.withheld)
      await finance.appeler(`${API}.decide_retenue`, {
        retenue: r.name,
        decision: 'reject',
        seen: r.modified,
        reason: MOTIF,
      });
    else if (r.state !== 'Rejete' && !arretee(r)) {
      for (const e of r.steps.filter((s: any) => s.status === 'Demande'))
        await finance.appeler(`${API}.decide_etape`, {
          etape: e.name,
          decision: 'reject',
          seen: e.modified,
          reason: MOTIF,
        });
      await base.appeler(`${API}.request_etape`, {
        retenue: r.name,
        action: 'Arreter',
        from_month: r.first_open_month,
        reason: MOTIF,
      });
      const [etape] = (await retenues())
        .find((x) => x.name === r.name)
        .steps.filter((s: any) => s.status === 'Demande');
      await finance.appeler(`${API}.decide_etape`, { etape: etape.name, decision: 'approve', seen: etape.modified });
    }
  }
  await finance.fermer();
}
test.beforeAll(async () => {
  base = await Base.ouvrir('gestpaie');
  [{ name: retenu }] = await base.liste('Employee', { user_id: 'rf-g-retenu@exemple.test' });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(() => base.fermer());

const ligne = (ecran: Page, nom: string) => ecran.locator(`[data-retenue="${nom}"]`);

/** Remplit la saisie jusqu'au motif : chaque parcours ajoute ce qui lui est propre. */
async function saisir(ecran: Page, sorte: string, montant: string) {
  await ecran.getByRole('button', { name: 'Saisir une retenue' }).click();
  const tiroir = ecran.getByRole('dialog', { name: 'Saisir une retenue' });
  await tiroir.getByLabel('Sur quel salaire ?').fill('Rf-g Retenu');
  await tiroir.getByRole('button', { name: new RegExp(retenu) }).click();
  await tiroir.getByLabel('Sorte de retenue').selectOption(sorte);
  await tiroir.getByLabel('Montant par mois, en francs').fill(montant);
  const debut = tiroir.getByRole('group', { name: 'Première paie qui la retient' });
  await debut.getByLabel('Mois').selectOption('12');
  await debut.getByLabel('Année').selectOption('2027');
  await tiroir.getByLabel('Motif', { exact: true }).fill(MOTIF);
  return tiroir;
}
async function approuver(browser: Browser, compte: Compte, nom: string): Promise<Page> {
  const ecran = await ouvrir(browser, RH, compte, '/paie/retenues');
  await ligne(ecran, nom)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  return ecran;
}

test('[P21] une pension : saisie, approuvée, retenue sur le net, versée au bénéficiaire, et lue par la personne', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const paie = await ouvrir(browser, RH, 'gestpaie', '/paie/retenues');
  let tiroir = await saisir(paie, 'Pension', '30 000');
  await tiroir.getByLabel('À qui l’argent est versé').fill(BENEFICIAIRE);
  await tiroir.getByLabel('Comment le bénéficiaire est payé').selectOption('Cash');
  await expect(tiroir.getByLabel('Somme prêtée, en francs')).toBeHidden();
  // Une pension vient d'un jugement : sans lui, rien ne part.
  await tiroir.getByRole('button', { name: 'Saisir cette retenue' }).click();
  await attendreRefus(paie, /[Jj]ugement|pièce/);
  await tiroir
    .getByLabel('Pièce qui la justifie')
    .setInputFiles({ name: 'jugement.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Saisir cette retenue' }).dblclick();
  await expect.poll(async () => (await retenues()).filter((r) => r.state === 'Demande').length).toBe(1);
  const r = await vivante();
  expect(r).toMatchObject({ kind: 'Pension', monthly_amount: 30000, first_month: '2027-12', payee_mode: 'Cash' });

  // Qui la saisit ne l'approuve pas.
  await expect(ligne(paie, r.name)).toContainText('Rien n’est retenu avant l’accord');
  await expect(ligne(paie, r.name).getByRole('button', { name: /^Approuver/ })).toHaveCount(0);

  const direction = await approuver(browser, 'direction', r.name);
  tiroir = direction.getByRole('dialog', { name: 'Approuver une retenue' });
  await expect(tiroir).toContainText(/30\s000\sF par mois/);
  await expect(tiroir).toContainText(BENEFICIAIRE);
  await tiroir.getByRole('button', { name: 'Approuver cette retenue' }).dblclick();
  await expect(ligne(direction, r.name)).toContainText('En cours');

  // La paie retient : ni la CNSS ni l'impôt ne bougent, le net baisse d'autant.
  const campagne = await amenerMois(DECEMBRE, 'Transmise ERPNext');
  const b = await bulletin(campagne);
  expect((await vivante()).withheld).toBe(30000);
  const { its_amount, cnss_employee, gross_salary, net_salary } = b;
  expect(gross_salary - cnss_employee - its_amount - 30000).toBe(net_salary);

  // Verser revient à la personne qui paie : la direction voit ce qui est dû, sans bouton.
  await direction.reload();
  const du = (ecran: Page) => ecran.locator('[data-versement]', { hasText: BENEFICIAIRE });
  await expect(du(direction)).toContainText(/30\s000\sF/);
  await expect(du(direction).getByRole('button')).toHaveCount(0);
  const finance = await ouvrir(browser, RH, 'finance', '/paie/retenues');
  await du(finance)
    .getByRole('button', { name: /^Noter le versement/ })
    .click();
  tiroir = finance.getByRole('dialog', { name: 'Noter un versement' });
  await expect(tiroir).toContainText('Notez d’abord, donnez ensuite');
  const avant = await ecritures();
  await choisirCaisse(tiroir);
  await tiroir.getByRole('button', { name: 'Noter ce versement' }).dblclick();
  await expect(du(finance)).toHaveCount(0);
  expect(await ecritures()).toBe(avant + 1);

  // La personne lit sur son bulletin ce qu'on lui retient, et que son salaire n'est pas encore payé.
  const moi = await ouvrir(browser, ESS, 'retenu', `/bulletin?id=${b.name}`);
  await expect(moi.locator('main')).toContainText(
    new RegExp(`Pension, pour ${BENEFICIAIRE} : 30\\s000\\sF sur la paie de décembre 2027. 30\\s000\\sF déjà retenus`),
  );
  await expect(moi.locator('[data-reglement]')).not.toContainText('Payé le');
  await expect(moi.locator('main')).not.toContainText(MOTIF);
});

test('[P21] un prêt : sa retenue ne commence qu’après son versement, par une troisième personne', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const paie = await ouvrir(browser, RH, 'gestpaie', '/paie/retenues');
  let tiroir = await saisir(paie, 'Pret', String(PAR_MOIS));
  await expect(tiroir.getByLabel('À qui l’argent est versé')).toBeHidden();
  await expect(tiroir.getByRole('group', { name: /Dernière paie/ })).toBeHidden();
  await tiroir.getByLabel('Somme prêtée, en francs').fill('100 000');
  await tiroir
    .getByLabel('Pièce qui la justifie')
    .setInputFiles({ name: 'contrat-de-pret.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Saisir cette retenue' }).click();
  await expect.poll(async () => (await retenues()).filter((r) => r.state === 'Demande').length).toBe(1);
  const r = await vivante();
  expect(r.document).toMatch(/^\/private\/files\//);

  const direction = await approuver(browser, 'direction', r.name);
  tiroir = direction.getByRole('dialog', { name: 'Approuver une retenue' });
  await expect(tiroir).toContainText('L’argent n’est pas encore donné');
  await tiroir.getByRole('button', { name: 'Approuver cette retenue' }).click();
  await expect(ligne(direction, r.name)).toContainText('Prêt à verser');
  // Y renoncer, c'est le rejeter : arrêté, il resterait à payer.
  await paie.reload();
  await expect(ligne(paie, r.name).getByRole('button', { name: /^(Changer|Corriger)/ })).toHaveCount(0);

  // Pas versé : la paie ne retient rien.
  const avant = await bulletin(await amenerMois(DECEMBRE, 'Preparation'));
  expect((await vivante()).withheld).toBe(0);

  const finance = await ouvrir(browser, RH, 'finance', '/paie/retenues');
  const verser = finance.locator(`[data-versement="${r.name}"]`).getByRole('button', { name: /^Noter le versement/ });
  await verser.click();
  await choisirCaisse(finance.getByRole('dialog', { name: 'Noter un versement' }));
  await finance
    .getByRole('dialog', { name: 'Noter un versement' })
    .getByRole('button', { name: 'Noter ce versement' })
    .click();
  await expect(ligne(finance, r.name)).toContainText('En cours');
  await expect(ligne(finance, r.name)).toContainText(/Première paie : décembre 2027/);

  const campagne = await amenerMois(DECEMBRE, 'Preparation');
  const apres = await bulletin(campagne);
  expect(apres.net_salary).toBe(avant.net_salary - PAR_MOIS);
  expect([apres.its_amount, apres.cnss_employee]).toEqual([avant.its_amount, avant.cnss_employee]);

  // La paie change le montant : une demande, une autre personne l'approuve.
  await paie.reload();
  await ligne(paie, r.name)
    .getByRole('button', { name: /^Changer ou arrêter/ })
    .click();
  tiroir = paie.getByRole('dialog', { name: 'Changer ou arrêter une retenue' });
  await expect(tiroir).toContainText('Ce qui reste dû ne s’efface pas');
  await tiroir.getByRole('radio', { name: /Le montant par mois/ }).check();
  await tiroir.getByLabel('Montant par mois, en francs').fill('10000');
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Demander ce changement' }).click();
  await expect.poll(async () => (await vivante()).steps.map((e: any) => e.status)).toEqual(['Demande']);
  const [etape] = (await vivante()).steps;
  await direction.reload();
  await ligne(direction, etape.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await direction
    .getByRole('dialog', { name: 'Approuver un changement' })
    .getByRole('button', { name: 'Approuver ce changement' })
    .click();
  // La page se recharge seule après ce geste : on attend ce qu'elle montre, pas la base (A-274).
  await expect(ligne(direction, r.name).locator('.combien')).toContainText(/^10\s000\sF par mois/);
  await amenerMois(DECEMBRE, 'Preparation');
  expect(
    (await bulletin((await base.lire('benin_hr.api.payroll_cycle.get_cycle', DECEMBRE)).payroll_run)).net_salary,
  ).toBe(avant.net_salary - 10000);
});

test('un mauvais compte se corrige à deux personnes, et son versement s’annule', async ({ browser }) => {
  test.setTimeout(150_000);
  const { name: retenue } = await base.appeler(`${API}.request_retenue`, {
    employee: retenu,
    kind: 'Pension',
    monthly_amount: 5000,
    document: await base.deposer('acte-essai.pdf'),
    first_month: '2027-12',
    reason: MOTIF,
    payee_name: BENEFICIAIRE,
    payee_mode: 'Bank',
    payee_bank: 'Banque d’essai',
    payee_account: 'ESSAI-0001',
  });
  const direction = await approuver(browser, 'direction', retenue);
  await direction
    .getByRole('dialog', { name: 'Approuver une retenue' })
    .getByRole('button', { name: 'Approuver cette retenue' })
    .click();
  await expect(ligne(direction, retenue)).toContainText('En cours');
  await amenerMois(DECEMBRE, 'Transmise ERPNext');

  const paie = await ouvrir(browser, RH, 'gestpaie', '/paie/retenues');
  await ligne(paie, retenue)
    .getByRole('button', { name: /^Corriger le compte/ })
    .click();
  let tiroir = paie.getByRole('dialog', { name: 'Corriger le compte du bénéficiaire' });
  await expect(tiroir).toContainText('ESSAI-0001');
  await tiroir.getByLabel('Comment le bénéficiaire est payé').selectOption('Bank');
  await tiroir.getByLabel('Banque du bénéficiaire').fill('Banque d’essai');
  await tiroir.getByLabel('Numéro de compte').fill('ESSAI-0002');
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Demander cette correction' }).click();
  await attendreRefus(paie, /Joignez le papier qui porte ce compte/);
  await tiroir
    .getByLabel('Papier qui porte ce compte')
    .setInputFiles({ name: 'releve.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Demander cette correction' }).dblclick();
  await expect.poll(async () => (await vivante()).steps.map((e: any) => e.status)).toEqual(['Demande']);
  await expect(paie.locator('[data-suite]')).toContainText('ne versez pas à l’ancien compte');
  const [etape] = (await vivante()).steps;
  await direction.reload();
  await ligne(direction, etape.name)
    .getByRole('button', { name: /^Approuver/ })
    .click();
  tiroir = direction.getByRole('dialog', { name: 'Approuver un changement' });
  await expect(tiroir).toContainText('ESSAI-0001'); // l'ancien et le nouveau, côte à côte
  await expect(tiroir).toContainText('ESSAI-0002');
  await expect(tiroir).toContainText('détourne de l’argent');
  await tiroir.getByRole('button', { name: 'Approuver ce changement' }).click();
  await expect.poll(async () => (await vivante()).payee_account).toBe('ESSAI-0002');

  const finance = await ouvrir(browser, RH, 'finance', '/paie/retenues');
  const due = finance.locator('[data-versement]', { hasText: BENEFICIAIRE });
  await expect(due).toContainText('ESSAI-0002');
  await expect(due).toContainText(/Compte changé le .* Avant : .*ESSAI-0001/);
  await due.getByRole('button', { name: /^Noter le versement/ }).click();
  tiroir = finance.getByRole('dialog', { name: 'Noter un versement' });
  await expect(tiroir).toContainText('ESSAI-0001');
  await tiroir.getByLabel('Référence').fill(`VIR-${PASSAGE}`);
  await tiroir.getByRole('button', { name: 'Noter ce versement' }).click();
  await expect(due).toHaveCount(0);
  await finance.getByText('Déjà versé', { exact: true }).click();
  await finance.getByRole('button', { name: `Annuler le versement à ${BENEFICIAIRE}` }).click();
  tiroir = finance.getByRole('dialog', { name: 'Annuler un versement' });
  await expect(tiroir.getByRole('checkbox')).toBeHidden();
  await tiroir.getByLabel('Pourquoi ?').fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Annuler ce versement' }).click();
  await expect(due).toHaveCount(1);
});

test('la page et ses gestes sont fermés à qui n’y a pas droit', async ({ browser }) => {
  // Le gestionnaire RH n'a pas le menu : le serveur lui ferme la page.
  const menu = (e: Page) => e.locator('a[href="/paie/retenues"]');
  await expect(menu(await ouvrir(browser, RH, 'gestrh', '/contrats'))).toHaveCount(0);
  await expect(menu(await ouvrir(browser, RH, 'paie', '/contrats'))).not.toHaveCount(0);
  for (const compte of ['salarie', 'compta'] as const) {
    const ecran = await ouvrir(browser, RH, compte, '/paie/retenues');
    await expect(ecran.getByRole('heading', { name: 'Retenues', exact: true })).toHaveCount(0);
    const { status } = await ecran.evaluate(async () => {
      const r = await fetch('/api/paie/retenue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ geste: 'approuver', nom: 'X', vu: 'X' }),
      });
      return { status: r.status };
    });
    expect(status).toBeGreaterThanOrEqual(400);
  }
});
