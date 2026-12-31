/* La fin de l'exercice : proposée, corrigée, préparée par l'un, validée par l'autre, défaite. L'AIB du mois. Le relevé de chacun.
   Chaque geste se relit en base, par une session à part. Données : banc/cloture.py, « RFG20-… ». */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, ESS, libererMois, ouvrir, RH, textePdf } from './outils';
import type { Periode } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const PAGE = '/cloture?exercice=2025-2026';
const LIRE = 'university_finance.api.year_end.get_year_end';
const GARDIEN = '[data-ligne^="due:"]';
/** Le dernier mois de l'exercice, payé : il donne à chacun le salaire qui vaut ses congés dus. */
const AOUT: Periode = { period_year: '2026', period_month: '08' };

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
  await amenerMois(AOUT, 'Generee');
});
test.afterAll(async () => {
  await libererMois(AOUT);
  await base?.fermer();
});

const exercice = (): Promise<any> => base.lire(LIRE, { fiscal_year: '2025-2026' });
const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const papier = async (page: Page, clic: () => Promise<void>): Promise<{ nom: string; texte: string }> => {
  const [fichier] = await Promise.all([page.waitForEvent('download'), clic()]);
  const octets = readFileSync(await fichier.path());
  expect(octets.subarray(0, 5).toString()).toBe('%PDF-');
  return { nom: fichier.suggestedFilename(), texte: textePdf(octets) };
};

/** Le prix d'un jour, demandé par l'un et accordé par l'autre, sans page : pour rendre la valeur d'avant. */
const PRIX = 'PAYROLL.YEAR_END.LEAVE_DIVISOR';
async function rendreLePrix(): Promise<void> {
  const [admin, direction] = [await Base.ouvrir('admin'), await Base.ouvrir('direction')];
  const lire = async () =>
    (await direction.lire('benin_hr.api.config.get_settings')).year_end.find((r: any) => r.key === PRIX);
  let r = await lire();
  if (r.pending)
    await direction.appeler('benin_hr.api.config.decide_setting', {
      name: r.pending.name,
      decision: 'reject',
      seen: r.pending.seen,
    });
  if (r.current.value !== '24') {
    await admin.appeler('benin_hr.api.config.request_setting', {
      parameter_key: PRIX,
      parameter_value: '24',
      effective_from: '2026-08-31',
      source: 'Fin de l’essai fictif',
    });
    r = await lire();
    await direction.appeler('benin_hr.api.config.decide_setting', {
      name: r.pending.name,
      decision: 'approve',
      seen: r.pending.seen,
    });
  }
  await Promise.all([admin.fermer(), direction.fermer()]);
}

test('le prix d’un jour de congé se change à deux : demandé, accordé par la direction, et la fin de l’exercice le lit', async ({
  browser,
}) => {
  await rendreLePrix();
  try {
    const admin = await ouvrir(browser, RH, 'admin', '/parametres');
    const prix = (page: Page) => page.locator('[data-reglage="diviseur"]');
    await expect(admin.locator('[data-fin-exercice]')).toContainText('À confirmer par l’expert');
    await expect(prix(admin)).toContainText('Le mois divisé par 24');
    await prix(admin)
      .getByRole('button', { name: /^Demander un changement/ })
      .click();
    await tiroir(admin).getByLabel('Le mois divisé par combien de jours ?').fill('26');
    await tiroir(admin).getByLabel('À partir du').fill('2026-08-31');
    await tiroir(admin).getByLabel('D’après quoi ?').fill('Avis fictif de l’expert');
    await envoyer(admin, 'demander_reglage');
    // Rien n'a changé, et qui demande ne s'accorde pas.
    await expect(prix(admin).locator('[data-demande]')).toContainText('Le mois divisé par 26, à partir du 31/08/2026');
    await expect(prix(admin).getByRole('button', { name: /^Accorder/ })).toHaveCount(0);
    expect((await exercice()).charges).toBe(360500);

    const direction = await ouvrir(browser, RH, 'direction', '/parametres');
    await expect(direction.getByRole('button', { name: 'Enregistrer' })).toBeHidden(); // les taux ne sont pas à elle
    await expect(direction.locator('main')).not.toContainText('Accès réservé');
    await expect(prix(direction)).toContainText('Avis fictif de l’expert');
    await prix(direction)
      .getByRole('button', { name: /^Accorder/ })
      .click();
    await expect(tiroir(direction)).toContainText('Le mois divisé par 26');
    await envoyer(direction, 'accorder_reglage');
    await expect(prix(direction).locator('[data-qui]')).toContainText(
      /Demandé par Rf-g Admin le \d\d\/\d\d\/\d{4}, accordé par Rf-g Direction\. Vaut depuis le 31\/08\/2026/,
    );
    await expect(direction.locator('[data-fin-exercice]')).toContainText('À confirmer par l’expert');

    // 24 jours x 250 000 / 26 = 230 769. CNSS 17,4 % : 40 154. Versement patronal 2 % : 4 615. Avec le gardien, 62 000 : 337 538.
    const page = await ouvrir(browser, RH, 'compta', PAGE);
    await expect(page.locator('.totaux-exercice')).toContainText(/337\s538\sF/);
    await expect(page.locator('[data-avis="DAY_VALUE"]')).toContainText(/à confirmer par l.expert/);
  } finally {
    await rendreLePrix();
  }
});

test('[C12] la fin de l’exercice : congés dus et charges au franc, une ligne corrigée, une ajoutée, à deux, puis défaite', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  // Une seule personne a des congés dus au 31 août 2026 : 24 jours acquis en 2026, aucun pris, et un mois payé, à 250 000 F.
  // 24 x 250 000 / 24 = 250 000. Part patronale : 6,4 % + 9 % + 2 % = 17,4 %, soit 43 500 de CNSS ; 2 % de versement patronal, 5 000.
  const gestpaie = await ouvrir(browser, RH, 'gestpaie', PAGE);
  await gestpaie.locator('[data-personnes] summary').click();
  const sienne = gestpaie.locator('[data-personnes] li').filter({ hasText: 'Rf-g Salarie' });
  await expect(sienne).toContainText('24 j acquis, 0 j pris, reste 24 j');
  await expect(sienne).toContainText(/250\s000\sF, plus 48\s500\sF de charges/);

  const avant = await exercice();
  expect(avant.piece).toBeNull();
  // Les congés et leurs charges, 298 500 ; le gardien, 62 000.
  expect(avant.charges).toBe(360500);
  const gardien = avant.lines.find((l: any) => l.key.startsWith('due:'));
  expect(gardien.amount).toBe(62000); // 62 jours sur 92, comptés à la main

  const page = await ouvrir(browser, RH, 'compta', PAGE);
  await expect(page.locator(GARDIEN)).toContainText('Rf-g Gardiennage');
  await expect(page.locator('.totaux-exercice')).toContainText(/360\s500\sF/);
  const montant = page.locator(GARDIEN).getByLabel(/^Montant/);
  await expect(montant).toHaveValue('62000');
  await expect(page.locator(GARDIEN).getByLabel(/^Pourquoi/)).toBeHidden();
  await montant.fill('60 000');
  await page.getByRole('button', { name: 'Préparer la régularisation' }).click();
  await attendreRefus(page, /dites pourquoi/);
  await page
    .locator(GARDIEN)
    .getByLabel(/^Pourquoi/)
    .fill('Deux jours sans gardien en août');
  await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
  const ajout = page.locator('[data-ajoutee]');
  await ajout.getByLabel('Quoi ?').fill('Électricité d’août');
  await ajout.getByLabel('Où en est-on ?').selectOption('due');
  await ajout.getByLabel('Montant, en francs').fill('150 000');
  await ajout.getByLabel('Compte de charge').selectOption('6052');
  await page.getByRole('button', { name: 'Préparer la régularisation' }).click();
  await attendreRefus(page, /d'où vient/);
  await ajout.getByLabel('D’où vient ce montant ?').fill('Moyenne de mai à juillet');
  await page.getByRole('button', { name: 'Préparer la régularisation' }).click();
  await expect(page.locator('[data-ou-en-est-on]')).toContainText('Préparée par vous');
  await expect(page.getByRole('button', { name: 'Valider', exact: true })).toHaveCount(0);
  const prepare = await exercice();
  expect(prepare.charges).toBe(508500); // 360 500, moins 2 000 au gardien, plus 150 000 d'électricité
  expect(prepare.piece.closing_entry).toBeNull(); // rien n'est écrit

  const chef = await ouvrir(browser, RH, 'chefcompta', PAGE);
  await expect(chef.locator(GARDIEN)).toContainText('Deux jours sans gardien');
  await chef.getByRole('button', { name: 'Valider', exact: true }).click();
  await expect(tiroir(chef)).toContainText(/Le résultat baisse de/);
  await envoyer(chef, 'valider_exercice');
  const valide = await exercice();
  const [fin, retour] = [valide.piece.closing_entry, valide.piece.opening_entry];
  await expect(chef.locator('[data-ecritures]')).toContainText(fin);
  const lire = async (nom: string) => {
    const e = await base.document('Journal Entry', nom);
    return { jour: e.posting_date, etat: e.docstatus, total: e.total_debit };
  };
  expect(await lire(fin)).toEqual({ jour: '2026-08-31', etat: 1, total: 508500 });
  expect(await lire(retour)).toEqual({ jour: '2026-09-01', etat: 1, total: 508500 });

  await expect(chef.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0); // qui valide n'annule pas

  const autre = await ouvrir(browser, RH, 'ajuste2', PAGE);
  await autre.getByRole('button', { name: 'Annuler', exact: true }).click();
  await autre.locator('[data-envoyer="annuler_exercice"]').click();
  await attendreRefus(autre, /[Pp]ourquoi/);
  await tiroir(autre).locator('[name="motif"]').fill('Essai fictif terminé');
  await envoyer(autre, 'annuler_exercice');
  await expect(autre.locator('[data-etat-exercice="aucune"]')).toBeVisible();
  await autre.locator('[data-avant] summary').click();
  await expect(autre.locator('[data-avant]')).toContainText('Essai fictif terminé');
  expect([(await lire(fin)).etat, (await lire(retour)).etat]).toEqual([2, 2]);
  expect((await exercice()).charges).toBe(360500);
});

test('la finance n’y lit aucun nom, et la direction ne prépare rien', async ({ browser }) => {
  const finance = await ouvrir(browser, RH, 'compta', PAGE);
  await expect(finance.locator('[data-etat-exercice]')).toBeVisible();
  await expect(finance.locator('[data-personnes], [data-releves]')).toHaveCount(0);
  const force = await finance.evaluate(async () => {
    const r = await fetch('/api/cloture/releve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personne: 'HR-EMP-00001', annee: '2026' }),
    });
    return r.status;
  });
  expect(force).toBeGreaterThanOrEqual(400);
  const direction = await ouvrir(browser, RH, 'direction', PAGE);
  await expect(direction.locator('[data-releves]')).toBeVisible();
  await expect(direction.getByRole('button', { name: 'Préparer la régularisation' })).toHaveCount(0);
});

/** Une explication ne se retire pas : un passage précédent a la sienne, sa pièce s'annule et la même se réécrit, à deux. */
async function rendreLEcriture(): Promise<void> {
  const [ancienne] = await base.liste('Journal Entry', { cheque_no: 'RFG20-4', docstatus: 1 }, ['name', 'aib_reason']);
  if (ancienne && !ancienne.aib_reason) return;
  const { company, posting_date, cheque_no, cheque_date, accounts } = await base.document(
    'Journal Entry',
    ancienne.name,
  );
  const autre = await Base.ouvrir('ajuste2');
  await autre.appeler('frappe.client.cancel', { doctype: 'Journal Entry', name: ancienne.name });
  const nouvelle = await base.creer('Journal Entry', {
    company,
    posting_date,
    cheque_no,
    cheque_date,
    accounts: accounts.map((l: any) => ({
      account: l.account,
      cost_center: l.cost_center,
      debit_in_account_currency: l.debit_in_account_currency,
      credit_in_account_currency: l.credit_in_account_currency,
    })),
  });
  await autre.modifier('Journal Entry', nouvelle, { docstatus: 1 });
  await autre.fermer();
}

test('[C13] l’AIB du mois : chaque facture dans son sens, une écriture expliquée par une autre personne, puis payé à deux', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await rendreLEcriture();
  const auteur = await ouvrir(browser, RH, 'compta', '/declarations');
  await expect(auteur.locator('[data-aib]')).toContainText('Rf-g Fournitures');
  const chef = await ouvrir(browser, RH, 'chefcompta', '/declarations');
  const bloc = chef.locator('[data-aib]');
  const audit = bloc.locator('[data-facture]').filter({ hasText: 'Rf-g Cabinet d' });
  await expect(audit).toContainText('L’IFU manque');
  await expect(audit).toContainText(/8.000.F/);
  await expect(audit).toContainText('soit 1 %');
  // Retenu aux fournisseurs : 1 % de 800 000, soit 8 000. Ajouté par un vendeur : 1 % de 500 000, soit 5 000, une avance à nous.
  const chiffre = async (titre: RegExp) =>
    Number(
      (await bloc.locator('.chiffres div').filter({ hasText: titre }).locator('dd').textContent())!.replace(/\D/g, ''),
    );
  expect(await chiffre(/Retenu aux fournisseurs/)).toBe(8000);
  expect(await chiffre(/Ajouté par nos vendeurs/)).toBe(5000);
  expect(await chiffre(/Retenu aux vacataires/)).toBe(0);
  expect(await chiffre(/À reverser/)).toBe(8000);
  const ecriture = bloc.locator('[data-ecriture-aib]').filter({ hasText: /7.000.F sans facture/ });
  await ecriture.getByRole('button', { name: /^Expliquer/ }).click();
  await tiroir(chef).locator('[name="motif"]').fill('Retenue oubliée sur une facture fictive');
  await envoyer(chef, 'expliquer_aib');
  await expect(ecriture).toContainText('Expliqué par une autre personne : Retenue oubliée');
  expect(await chiffre(/À reverser/)).toBe(15000); // les 7 000 de l'écriture s'ajoutent

  // Le paiement : l'un prépare, l'autre valide, et 15 000 F quittent le 4475. Puis la banque le rejette : tout est dû de nouveau.
  const lu = async () =>
    (await base.lire('university_finance.api.organism_payment.list_obligations')).rows.find(
      (o: any) => o.obligation === 'AIB' && [o.due, o.paid].includes(15000),
    );
  const { period, due } = await lu();
  expect(due).toBe(15000);
  const ligne = (page: Page) => page.locator(`[data-obligation="AIB:${period}"]`);
  const prepare = await ouvrir(browser, RH, 'ajuste2', '/declarations');
  await expect(ligne(prepare)).toContainText(/15\s000\sF/);
  await ligne(prepare)
    .getByRole('button', { name: /^Préparer le virement/ })
    .click();
  const banque = tiroir(prepare).locator('[name="banque"]');
  if (await banque.locator('option[value=""]').count()) await banque.selectOption({ index: 1 });
  await tiroir(prepare).locator('[name="reference"]').fill('RF-G26-AIB');
  await envoyer(prepare, 'preparer_organisme');
  const valide = await ouvrir(browser, RH, 'ajuste', '/declarations');
  await ligne(valide)
    .getByRole('button', { name: /^Valider/ })
    .click();
  await envoyer(valide, 'valider_organisme');
  const paye = await lu();
  expect(paye).toMatchObject({ due: 0, paid: 15000 });
  const lignes = (await base.document('Journal Entry', paye.payments[0].journal_entry)).accounts;
  expect(lignes.map((l: any) => [l.account.slice(0, 4), l.debit, l.credit])).toEqual([
    ['4475', 15000, 0],
    [expect.stringMatching(/^52/), 0, 15000],
  ]);
  await prepare.goto(`${RH}/declarations`);
  await ligne(prepare)
    .getByRole('button', { name: /^La banque l’a rejeté/ })
    .click();
  await tiroir(prepare).locator('[name="motif"]').fill('RF-G26 rejet fictif');
  await envoyer(prepare, 'annuler_organisme');
  expect(await lu()).toMatchObject({ due: 15000, paid: 0 });
});

test('[P27] le relevé de l’année : chacun le sien, la paie celui de tous, et le papier porte le bulletin au franc', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  // Un mois à 250 000 F : CNSS 3,6 % 9 000 ; imposable 241 000 ; impôt 9 000 + 15 % de 91 000 = 13 650, soit 22 650.
  // Net 250 000 - 9 000 - 22 650 = 218 350. L'année est la somme de ses mois, tous pareils.
  const MOIS = ['250 000', '9 000', '22 650', '0', '218 350'].join('');
  const gestpaie = await Base.ouvrir('gestpaie');
  const [{ name: salarieFiche }] = await gestpaie.liste('Employee', { user_id: 'rf-g-salarie@exemple.test' });
  const emis = await gestpaie.liste('Payroll Run', {
    period_year: '2026',
    status: ['in', ['Generee', 'Transmise ERPNext']],
  });
  const siens = await gestpaie.liste('Payroll Slip', {
    employee: salarieFiche,
    payroll_run: ['in', emis.map((r) => r.name)],
  });
  await gestpaie.fermer();
  const n = siens.length;
  const fr = (v: number) => (v * n).toLocaleString('fr-FR').replace(/\s/g, ' ');
  const TOTAL = [fr(250000), fr(9000), fr(22650), '0', fr(218350)].join('');

  const salarie = await ouvrir(browser, ESS, 'salarie', '/bulletins');
  await salarie.locator('#releve-annee').selectOption('2026');
  const sien = await papier(salarie, () => salarie.locator('#releve-lire').click());
  expect(sien.nom).toBe('releve-2026.pdf');
  expect(sien.texte).toContain('Rf-g Salarie');
  expect(sien.texte).toContain(`Août${MOIS}`);
  expect(sien.texte.split(MOIS)).toHaveLength((n === 1 ? 2 : 1) + n);
  expect(sien.texte).toContain(`Total de ces lignes${TOTAL}`);

  const paie = await ouvrir(browser, RH, 'gestpaie', '/cloture?annee=2026');
  const releves = paie.locator('[data-releves]');
  await expect(releves).toBeVisible();
  if ((await releves.locator('details').getAttribute('open')) === null) await releves.locator('summary').click();
  const bouton = releves.getByRole('button', { name: /^Télécharger le relevé 2026 : .*Salarie/ });
  expect((await papier(paie, () => bouton.click())).texte).toBe(sien.texte);

  // Une autre personne ne le lit pas, même par le serveur.
  const autre = await Base.ouvrir('collegue');
  const code = await autre.sonder('benin_hr.api.annual_statement.get_annual_statement', {
    employee: salarieFiche,
    year: '2026',
  });
  expect(code).toBe(403);
  await autre.fermer();
});
