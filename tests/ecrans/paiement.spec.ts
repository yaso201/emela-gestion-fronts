/* Payer la paie au navigateur : chèques, ordre de virement, mobile money, acomptes. Mars 2027 porte dix personnes payées
   par chèque, trois par virement, deux par MTN, une en espèces, une sans compte. Chaque geste est relu au serveur. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Download, Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererPaiements, ouvrir, RH, CAISSE, choisirCaisse, aller } from './outils';
import type { Periode } from './outils';

const MARS: Periode = { period_year: '2027', period_month: '03' };
const PAIEMENT = 'benin_hr.api.payroll_payment';
const PIECES = 'benin_hr.api.payment_documents';
const PAGE = '/paiement?mois=2027-03';
const CHEQUES = '/paiement/cheques?mois=2027-03';

/** Mars, neuf et en comptabilité : rien n'y est payé. */
async function mars(): Promise<string> {
  await libererPaiements(MARS);
  return amenerMois(MARS, 'Transmise ERPNext');
}
type Ligne = { payroll_slip: string; employee: string; employee_name: string; amount: number } & Record<string, any>;
/** Les nets, relus par la personne qui paie, dans une autre session que celle du navigateur. */
async function lignes(campagne: string): Promise<Ligne[]> {
  const base = await Base.ouvrir('finance');
  const { groups, incomplete } = await base.appeler(`${PAIEMENT}.get_net_payment_list`, { payroll_run: campagne });
  await base.fermer();
  return [...groups.flatMap((g: any) => g.lines), ...incomplete];
}
const payees = async (campagne: string, debut: string) =>
  (await lignes(campagne)).filter((l) => l.payment_journal_entry && l.employee_name.startsWith(`Rf-g ${debut}`)).length;
const carnet = async (): Promise<any[]> => {
  const base = await Base.ouvrir('finance');
  const { books } = await base.appeler(`${PIECES}.get_cheque_book`);
  await base.fermer();
  return books.flatMap((b: any) => b.numbers);
};
const ordres = async (campagne: string): Promise<any[]> => {
  const base = await Base.ouvrir('finance');
  const lus = await base.lire(`${PIECES}.list_transfer_orders`, { payroll_run: campagne });
  await base.fermer();
  return lus;
};
const tete = async (fichier: Download, n: number) =>
  readFileSync(await fichier.path())
    .subarray(0, n)
    .toString();
const telecharger = async (ecran: Page, nom: RegExp): Promise<Download> => {
  const [fichier] = await Promise.all([
    ecran.waitForEvent('download'),
    ecran.getByRole('button', { name: nom }).first().click(),
  ]);
  return fichier;
};
const tiroir = (ecran: Page) => ecran.locator('.rh-drawer.is-open');
/** Le tout premier numéro du compte, personne ne le connaît : l'écran le demande. */
async function numeroter(ecran: Page): Promise<string[]> {
  // La page des chèques d'abord : compter sur la précédente donnerait zéro numéro.
  await expect(ecran.locator('#premier-titre')).toBeVisible();
  if ((await ecran.locator('[data-numero]').count()) === 0) {
    await ecran.getByLabel(/premier chèque, avec ses zéros/).fill('0045001');
    await ecran.getByRole('button', { name: 'Numéroter à partir de là' }).click();
  }
  await expect(ecran.locator('[data-numero]').first()).toBeVisible();
  return ecran.locator('[data-numero]').evaluateAll((e) => e.map((i) => (i as HTMLInputElement).value));
}
const numeros = (ecran: Page) =>
  ecran.locator('[data-numero]').evaluateAll((e) => e.map((i) => (i as HTMLInputElement).value));
const plus = (n: string, k = 1) => String(BigInt(n) + BigInt(k)).padStart(n.length, '0');

test('[P13] dix chèques : un gâché en écrivant, la feuille de remise, puis un perdu et refait', async ({ browser }) => {
  test.setTimeout(120_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await expect(ecran.locator('main')).toContainText('Il manque la banque et le numéro de compte');
  await ecran.getByRole('link', { name: 'Remplir les chèques' }).click();
  const proposes = await numeroter(ecran);
  expect(proposes).toHaveLength(10);

  // Un clic de trop se défait : le numéro revient, et la suite avec lui.
  await ecran.locator('[data-gache]').nth(2).click();
  await ecran.getByRole('button', { name: 'Ôter' }).click();
  expect(await numeros(ecran)).toEqual(proposes);
  // Deux gâchés, le premier rendu : la suite reste croissante, aucun chèque n'en prend un autre (verdict PC2, R2).
  await ecran.locator('[data-gache]').nth(4).click();
  await ecran.locator('[data-gache]').nth(2).click();
  await ecran.getByRole('button', { name: 'Ôter' }).first().click();
  expect(await numeros(ecran)).toEqual([...proposes.slice(0, 2), ...proposes.slice(3), plus(proposes[9])]);
  await ecran.getByRole('button', { name: 'Ôter' }).click();

  // Le troisième chèque est raturé : la suite se décale d'un numéro, et le motif est exigé.
  await ecran.locator('[data-gache]').nth(2).click();
  const decales = await numeros(ecran);
  expect(decales).toEqual([...proposes.slice(0, 2), ...proposes.slice(3), plus(proposes[9])]);
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await attendreRefus(ecran, /Dites pourquoi/);
  expect(await payees(campagne, 'Cheque')).toBe(0);
  await ecran.locator('[data-motif]').fill('Rature sur le montant');
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).dblclick();
  await expect(ecran).toHaveURL(new RegExp('/paiement\\?mois=2027-03'));
  await expect(ecran.getByText('10 chèques enregistrés')).toBeVisible();
  const paye = (await lignes(campagne)).filter((l) => l.cheque);
  expect(paye.map((l) => l.cheque).sort()).toEqual([...decales].sort());
  expect(new Set(paye.map((l) => l.payment_journal_entry)).size).toBe(10);
  expect((await carnet()).find((n) => n.number === proposes[2])).toMatchObject({
    status: 'Gache',
    reason: 'Rature sur le montant',
  });

  const feuille = await telecharger(ecran, /Feuille de remise/);
  expect(await tete(feuille, 4)).toBe('%PDF');

  // Un chèque perdu : la personne redevient à payer, le numéro reste pris, un autre chèque la paie.
  const perdu = paye[4];
  await ecran.getByRole('link', { name: `Chèque ${perdu.cheque}` }).click();
  await ecran.getByRole('button', { name: `Annuler le chèque ${perdu.cheque}` }).click();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Perdu au guichet');
  await tiroir(ecran).getByRole('button', { name: 'Confirmer' }).click();
  await attendreRefus(ecran, /À choisir : ce qui s’est passé/);
  await tiroir(ecran)
    .getByLabel(/Perdu, volé ou refusé/)
    .check();
  await tiroir(ecran).getByRole('button', { name: 'Confirmer' }).dblclick();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(9);
  expect((await carnet()).find((n) => n.number === perdu.cheque)).toMatchObject({ status: 'Annule' });
  await aller(ecran, RH + CHEQUES);
  await expect(ecran.locator('[data-piece]')).toHaveCount(1);
  await expect(ecran.locator('main')).toContainText(perdu.employee_name);
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  const refait = (await lignes(campagne)).find((l) => l.payroll_slip === perdu.payroll_slip)!;
  expect(refait.cheque).toBe(plus(decales[9]));

  // Annulé à tort : son numéro se rend, et le paiement refait depuis ne bouge pas.
  await aller(ecran, `${RH}/paiement/carnet#n-${perdu.cheque}`);
  await ecran.getByRole('button', { name: `Noté par erreur : chèque ${perdu.cheque}` }).click();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Annulé à la place d’un autre');
  await tiroir(ecran).getByRole('button', { name: 'Confirmer' }).click();
  await expect(ecran.getByText(`Numéro ${perdu.cheque} rendu`)).toBeVisible();
  expect((await carnet()).find((n) => n.number === perdu.cheque)).toMatchObject({ status: 'Rendu' });
  expect((await lignes(campagne)).find((l) => l.payroll_slip === perdu.payroll_slip)!.cheque).toBe(refait.cheque);
});

test('[P13] un carnet fini en route : les autres restent à payer, un trou demande une explication', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  const proposes = await numeroter(ecran);

  // Quatre chèques seulement : décocher le deuxième décale les suivants, sans trou.
  for (const i of [1, 5, 6, 7, 8, 9]) await ecran.locator('[data-rempli]').nth(i).uncheck();
  const restants = await ecran
    .locator('[data-numero]:enabled')
    .evaluateAll((e) => e.map((i) => (i as HTMLInputElement).value));
  expect(restants).toEqual(proposes.slice(0, 4));
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(4);

  // Un autre carnet, plus loin : l'écran pose la question, et n'envoie rien sans réponse.
  await aller(ecran, RH + CHEQUES);
  const neuf = plus(proposes[0], 1000);
  await ecran.getByLabel(/Un autre numéro/).fill(neuf);
  await ecran.getByRole('button', { name: 'Numéroter à partir de là' }).click();
  await expect(ecran.locator('[data-explication]')).toHaveCount(1);
  const enregistrer = ecran.getByRole('button', { name: 'Enregistrer ces chèques' });
  await enregistrer.click();
  await attendreRefus(ecran, /gâchés, ou un nouveau carnet/);
  // Ôter la question ne passe pas : le serveur nomme les numéros perdus.
  await ecran.getByRole('button', { name: 'Ôter' }).click();
  await enregistrer.click();
  await attendreRefus(ecran, /laisserait un trou/);
  expect(await payees(campagne, 'Cheque')).toBe(4);
  await ecran.getByRole('button', { name: 'Expliquer un autre numéro' }).click();
  const bloc = ecran.locator('[data-explication]');
  await bloc.locator('[data-quoi]').selectOption('carnet');
  await bloc.locator('[data-du]').fill(neuf);
  await bloc.locator('[data-motif]').fill('Ancien carnet rendu à la banque');
  await enregistrer.click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  await aller(ecran, `${RH}/paiement/carnet`);
  await expect(ecran.locator('main')).toContainText('Carnet ouvert : « Ancien carnet rendu à la banque »');
  await expect(ecran.locator('main')).not.toContainText('Rf-g Cheque');
});

test('[P13] deux chèques intervertis : les numéros se rendent, puis se notent bien', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  await numeroter(ecran);
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  const [a, b] = (await lignes(campagne)).filter((l) => l.cheque);
  for (const l of [a, b]) {
    await aller(ecran, `${RH}/paiement/carnet#n-${l.cheque}`);
    await ecran.getByRole('button', { name: `Annuler le chèque ${l.cheque}` }).click();
    await tiroir(ecran)
      .getByLabel(/Numéro mal noté/)
      .check();
    await tiroir(ecran).getByLabel('Pourquoi ?').fill('Numéros intervertis');
    await tiroir(ecran).getByRole('button', { name: 'Confirmer' }).click();
    await expect(ecran.locator('[data-suite]')).toContainText(`Numéro ${l.cheque} rendu : notez le même chèque`);
  }
  await expect(ecran.getByRole('heading', { name: 'Que sont devenus ces chèques ?' })).toBeVisible();
  await ecran.goto(RH + CHEQUES);
  for (const [l, numero] of [
    [a, b.cheque],
    [b, a.cheque],
  ] as const) {
    // Comme au clavier : entrer dans le champ, écrire par-dessus, sortir.
    const champ = ecran.locator(`[data-piece="${l.payroll_slip}"] [data-numero]`);
    await champ.focus();
    await champ.selectText();
    await ecran.keyboard.type(numero);
    await ecran.keyboard.press('Tab');
    await expect(champ).toHaveValue(numero);
  }
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  const apres = await lignes(campagne);
  expect(apres.find((l) => l.payroll_slip === a.payroll_slip)!.cheque).toBe(b.cheque);
  expect(apres.find((l) => l.payroll_slip === b.payroll_slip)!.cheque).toBe(a.cheque);
});

test('[P13] un ordre de virement : préparé, téléchargé, compte changé, payé, un rejet, puis l’annulation', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await ecran.getByRole('button', { name: 'Préparer l’ordre de virement' }).click();
  await expect(tiroir(ecran)).toContainText(
    /Banque d’essai A : 2 personnes, [\d\s]+F · Banque d’essai B : 1 personne, /,
  );
  await tiroir(ecran).getByRole('button', { name: 'Préparer' }).dblclick();
  await expect.poll(async () => (await ordres(campagne)).filter((o) => o.status === 'Prepare').length).toBe(1);
  const [{ transfer_order: ordre, count }] = (await ordres(campagne)).filter((o) => o.status === 'Prepare');
  expect(count).toBe(3);
  expect(await payees(campagne, 'Virement')).toBe(0); // préparer n'est pas payer
  await expect(ecran.locator('[data-mode="Bank"]')).toContainText(`Dans l’ordre ${ordre}`);
  await expect(ecran.getByRole('button', { name: 'Préparer l’ordre de virement' })).toHaveCount(0);
  expect(await tete(await telecharger(ecran, new RegExp(`Télécharger.*${ordre}`)), 4)).toBe('%PDF');

  // Une fiche change après l'ordre : l'écran la nomme avant de noter le paiement.
  const rh = await Base.ouvrir('rh');
  const vise = (await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Virement 1')!;
  await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-9999' });
  try {
    await ecran.getByRole('button', { name: 'Noter qu’il est payé' }).click();
    await expect(tiroir(ecran)).toContainText('La fiche a changé depuis l’ordre : Rf-g Virement 1');
    await tiroir(ecran).getByRole('button', { name: 'Noter qu’il est payé' }).dblclick();
    await expect.poll(() => payees(campagne, 'Virement')).toBe(3);
  } finally {
    await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-0001' });
    await rh.fermer();
  }

  // Un virement rejeté : elle seule redevient à payer.
  await ecran.getByRole('button', { name: 'Noter un rejet : Rf-g Virement 2' }).click();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Compte clos');
  await tiroir(ecran).getByRole('button', { name: 'Noter le rejet' }).dblclick();
  await expect.poll(() => payees(campagne, 'Virement')).toBe(2);
  expect((await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Virement 2')!.payment_journal_entry).toBeNull();

  // L'écriture annulée, l'ordre attend de nouveau la banque ; il s'annule si l'on a vérifié qu'il n'est pas parti.
  await ecran.getByRole('button', { name: /^Annuler ce paiement/ }).click();
  await expect(tiroir(ecran)).toContainText('Ne payez pas ces personnes autrement');
  await expect(tiroir(ecran).getByLabel('Numéro de l’écriture')).not.toBeEditable();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Noté trop tôt');
  await tiroir(ecran).getByRole('button', { name: 'Annuler ce paiement' }).click();
  await expect.poll(() => payees(campagne, 'Virement')).toBe(0);
  // L'annonce s'efface ; ceci reste, parce qu'une autre personne paiera peut-être.
  await expect(ecran.locator('[data-suite]')).toContainText(`L’ordre ${ordre} attend de nouveau la banque`);
  await expect(ecran.locator('[data-suite]')).toContainText('dites-lui si l’argent est parti');
  await expect(ecran.getByText('En attente de la banque')).toBeVisible();
  await ecran.getByRole('button', { name: 'Annuler l’ordre' }).click();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Pas encore parti');
  await tiroir(ecran).getByRole('button', { name: 'Annuler l’ordre' }).click();
  await attendreRefus(ecran, /À cocher d’abord/);
  await tiroir(ecran)
    .getByLabel(/Je l’ai vérifié/)
    .check();
  await tiroir(ecran).getByRole('button', { name: 'Annuler l’ordre' }).click();
  await expect.poll(async () => (await ordres(campagne)).find((o) => o.transfer_order === ordre).status).toBe('Annule');
  await expect(ecran.locator('main')).toContainText('annulé : « Pas encore parti »');
});

test('[P13] un compte changé entre l’affichage et le clic : rien ne se paie, on relit', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  const rh = await Base.ouvrir('rh');
  const vise = (await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Virement 1')!;
  await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-9999' });
  try {
    const noter = ecran.getByRole('button', { name: /Noter un virement Banque d’essai A/ });
    await noter.click();
    await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
    await attendreRefus(ecran, /À remplir : Référence de l’opération/);
    await tiroir(ecran).getByLabel('Référence de l’opération').fill('VIR-ESSAI-1');
    await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
    await attendreRefus(ecran, /la liste a changé depuis que vous l’avez lue/);
    expect(await payees(campagne, 'Virement')).toBe(0);
    await tiroir(ecran).getByRole('button', { name: 'Recharger la page' }).click();
    await expect(ecran.locator('[data-mode="Bank"]')).toContainText('ESSAI-9999');
    await noter.click();
    await tiroir(ecran).getByLabel('Référence de l’opération').fill('VIR-ESSAI-1');
    await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).dblclick();
    await expect.poll(() => payees(campagne, 'Virement')).toBe(2);
  } finally {
    await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-0001' });
    await rh.fermer();
  }
});

test('[P13] mobile money : la liste, sa référence, ses frais à part ; puis les espèces', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await ecran.getByRole('button', { name: 'Préparer la liste MTN' }).click();
  await tiroir(ecran).getByRole('button', { name: 'Préparer' }).click();
  await expect(ecran.getByText('Dans l’ordre').first()).toBeVisible();
  expect(await tete(await telecharger(ecran, /Télécharger liste mtn/i), 2)).toBe('PK');
  await ecran.getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await tiroir(ecran).getByLabel('Référence donnée par l’opérateur').fill('MTN-ESSAI-7');
  await tiroir(ecran)
    .getByLabel(/Frais retenus/)
    .fill('750,50');
  await tiroir(ecran).getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await attendreRefus(ecran, /frais en francs entiers/);
  expect(await payees(campagne, 'Mobile')).toBe(0);
  await tiroir(ecran)
    .getByLabel(/Frais retenus/)
    .fill('1 500');
  await tiroir(ecran).getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await expect.poll(() => payees(campagne, 'Mobile')).toBe(2);
  const compta = await Base.ouvrir('compta');
  const paye = (await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Mobile 1')!.payment_journal_entry;
  const [frais] = await compta.liste('Journal Entry', { user_remark: `Frais du paiement de paie ${paye}.` });
  expect((await compta.document('Journal Entry', frais.name)).total_debit).toBe(1500);
  await compta.fermer();

  // C4 de l'année jouée : la page dit qu'il manque des espèces quand aucune caisse n'a la somme, et seulement alors.
  const caissier = await Base.ouvrir('finance');
  const caisses = await caissier.lire('university_finance.api.cash_moves.list_drawers', {});
  const { groups } = await caissier.appeler(`${PAIEMENT}.get_net_payment_list`, { payroll_run: campagne });
  await caissier.fermer();
  const du = groups.find((g: any) => g.lines.some((l: any) => l.employee_name === 'Rf-g Especes')).due_total;
  const suffit = caisses.some((c: any) => !c.closed && c.content >= du);
  await expect(ecran.locator('main [data-sans-especes]')).toHaveCount(suffit ? 0 : 1);
  await ecran.getByRole('button', { name: 'Noter les espèces remises' }).click();
  await expect(tiroir(ecran).getByLabel('Référence de l’opération')).toBeHidden();
  await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
  await attendreRefus(ecran, /À remplir : la caisse/);
  expect(await payees(campagne, 'Especes')).toBe(0);
  await choisirCaisse(tiroir(ecran));
  await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
  await expect.poll(() => payees(campagne, 'Especes')).toBe(1);
  await ecran.getByRole('button', { name: 'Pas remis : Rf-g Especes' }).click();
  await expect(tiroir(ecran)).toContainText('Seulement si l’argent n’a pas été remis');
  await expect(tiroir(ecran)).not.toContainText('Corrigez ensuite le compte', { useInnerText: true });
});

/** Un acompte versé ne se supprime pas : oublié, il rougirait d'autres parcours. Ses versements s'annulent, puis il se refuse. */
async function rendreAcomptes(rh: Base, employee: string): Promise<void> {
  const finance = await Base.ouvrir('finance');
  for (const { name } of await rh.liste('Acompte', { employee, status: ['in', ['Demande', 'Approuve']] })) {
    const { payment_journal_entry: journal_entry } = await rh.document('Acompte', name);
    if (journal_entry)
      await finance.appeler(`${PAIEMENT}.cancel_payment`, {
        journal_entry,
        reason: 'Fin du parcours',
        cash_drawer: CAISSE,
      });
    await rh.modifier('Acompte', name, { status: 'Rejete' });
  }
  await finance.fermer();
}

test('[P05 P13] un acompte versé en espèces, annulé par son écriture, puis versé par chèque', async ({ browser }) => {
  test.setTimeout(90_000);
  // Demandé par la personne, approuvé par les RH : qui demande n'approuve pas.
  const rh = await Base.ouvrir('rh');
  const [{ name: employee }] = await rh.liste('Employee', { user_id: 'rf-g-paye@exemple.test' });
  await rendreAcomptes(rh, employee);
  const paye = await Base.ouvrir('paye');
  const acompte = await paye.creer('Acompte', {
    employee,
    amount: 15000,
    request_date: '2026-12-30',
    repayment_month: '12',
    repayment_year: '2028',
  });
  await paye.fermer();
  await rh.appeler('benin_hr.api.self_requests.decide_acompte', { name: acompte, approve: 1 });
  const verse = async () => (await rh.document('Acompte', acompte)).payment_journal_entry || null;

  try {
    const ecran = await ouvrir(browser, RH, 'finance', '/paiement/acomptes');
    await ecran.getByRole('button', { name: 'Verser autrement' }).click();
    await attendreRefus(ecran, /Cochez d’abord/);
    await ecran.locator(`[data-acompte][value="${acompte}"]`).check();
    await ecran.getByRole('button', { name: 'Verser autrement' }).click();
    await tiroir(ecran).getByLabel('Versé par').selectOption('Cash');
    await choisirCaisse(tiroir(ecran));
    await expect(tiroir(ecran).getByLabel('Référence de l’opération')).toBeHidden();
    // La réponse se perd ; la même demande, refaite, ne verse pas deux fois et rend quand même le numéro.
    await ecran.route('**/api/paiement/geste', async (route) => {
      await route.fetch();
      await route.abort();
    });
    await tiroir(ecran).getByRole('button', { name: 'Noter ce versement' }).click();
    await attendreRefus(ecran, /la demande a pu partir/);
    await ecran.unroute('**/api/paiement/geste');
    await expect.poll(verse).toMatch(/^ACC-JV/);
    await tiroir(ecran).getByRole('button', { name: 'Noter ce versement' }).dblclick();
    // Le serveur ne rend plus un acompte versé : l'écran donne le numéro qui sert à l'annuler.
    await expect(ecran.getByRole('heading', { name: `Écriture ${await verse()}` })).toBeVisible();
    // Versé, il quitte la liste à verser ; la paie y lit ce qui en est retenu, et ce qui reste.
    const paie = await ouvrir(browser, RH, 'paie', '/paiement/acomptes');
    await expect(paie.locator(`[data-solde="${acompte}"]`)).toContainText(/Retenu 0\sF\s+Reste 15\s000\sF/);
    await paie.context().close();
    // Cette page n'annule que l'écriture qu'elle vient de noter : jamais celle d'un salaire, tapée par erreur.
    await expect(ecran.locator('[data-ouvre="annuler_paiement"]')).toHaveCount(1);
    await ecran.getByRole('button', { name: 'Annuler ce versement' }).click();
    await expect(tiroir(ecran).getByLabel('Numéro de l’écriture')).not.toBeEditable();
    await tiroir(ecran).getByLabel('Pourquoi ?').fill('Pas remis');
    await tiroir(ecran).getByRole('button', { name: 'Annuler ce paiement' }).click();
    await expect.poll(verse).toBeNull();

    await ecran.locator(`[data-acompte][value="${acompte}"]`).check();
    await ecran.getByRole('button', { name: 'Verser par chèque' }).click();
    await numeroter(ecran);
    await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
    await expect.poll(verse).toMatch(/^ACC-JV/);
    expect(await tete(await telecharger(ecran, /Feuille de remise/), 4)).toBe('%PDF');
  } finally {
    await rendreAcomptes(rh, employee);
    await rh.fermer();
  }
});

test('[P13] un paiement déjà au relevé de la banque ne s’annule qu’en le confirmant', async ({ browser }) => {
  test.setTimeout(90_000);
  const reference = `RLV${Date.now()}`;
  const [rh, paye, compta] = await Promise.all((['rh', 'paye', 'compta'] as const).map((c) => Base.ouvrir(c)));
  const [{ name: employee }] = await rh.liste('Employee', { user_id: 'rf-g-paye@exemple.test' });
  await rendreAcomptes(rh, employee);
  const acompte = await paye.creer('Acompte', {
    employee,
    amount: 16000,
    request_date: '2026-12-30',
    repayment_month: '12',
    repayment_year: '2028',
  });
  await rh.appeler('benin_hr.api.self_requests.decide_acompte', { name: acompte, approve: 1 });
  const verse = async () => (await rh.document('Acompte', acompte)).payment_journal_entry || null;
  let releve = '';
  try {
    const ecran = await ouvrir(browser, RH, 'finance', '/paiement/acomptes');
    await ecran.locator(`[data-acompte][value="${acompte}"]`).check();
    await ecran.getByRole('button', { name: 'Verser autrement' }).click();
    await tiroir(ecran).getByLabel('Référence de l’opération').fill(reference);
    await tiroir(ecran).getByRole('button', { name: 'Noter ce versement' }).click();
    await expect.poll(verse).toMatch(/^ACC-JV/);
    const [{ name: bank_account }] = await compta.liste('Bank Account', { is_company_account: 1 });
    releve = await compta.creer('Bank Transaction', {
      date: new Date().toISOString().slice(0, 10),
      bank_account,
      withdrawal: 16000,
      currency: 'XOF',
      reference_number: reference,
      description: `Virement ${reference}`,
      docstatus: 1,
    });

    await ecran.getByRole('button', { name: 'Annuler ce versement' }).click();
    const confirme = tiroir(ecran).getByRole('checkbox');
    await expect(confirme).toBeHidden();
    await tiroir(ecran).getByLabel('Pourquoi ?').fill('Mal saisi');
    const annuler = tiroir(ecran).getByRole('button', { name: 'Annuler ce paiement' });
    await annuler.click();
    await attendreRefus(ecran, /est au relevé de la banque/);
    expect(await verse()).toMatch(/^ACC-JV/);
    // Sans la case, rien ne part ; avec elle, l'annulation passe.
    await annuler.click();
    await attendreRefus(ecran, /À cocher d’abord/);
    await confirme.check();
    // Un autre numéro : ce qui vient d'être confirmé ne vaut pas pour lui.
    await tiroir(ecran).getByLabel('Numéro de l’écriture').dispatchEvent('input');
    await expect(confirme).toBeHidden();
    await expect(tiroir(ecran).locator('[name="releve"]')).not.toBeChecked();
    await annuler.click();
    await attendreRefus(ecran, /est au relevé de la banque/);
    await confirme.check();
    await annuler.click();
    await expect.poll(verse).toBeNull();
  } finally {
    if (releve) {
      // La comptabilité saisit une ligne de relevé ; l'annuler revient à l'administrateur.
      const admin = await Base.ouvrir('admin');
      await admin.modifier('Bank Transaction', releve, { docstatus: 2 });
      await admin.supprimer('Bank Transaction', releve);
      await admin.fermer();
    }
    await rendreAcomptes(rh, employee);
    for (const b of [rh, paye, compta]) await b.fermer();
  }
});

test('[P13] réponse perdue : jamais un faux succès, et la même demande ne paie pas deux fois', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  await numeroter(ecran);
  // Le serveur écrit, puis la réponse se perd en route.
  await ecran.route('**/api/paiement/geste', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await attendreRefus(ecran, /la demande a pu partir/);
  await ecran.unroute('**/api/paiement/geste');
  expect(await payees(campagne, 'Cheque')).toBe(10);
  const avant = (await lignes(campagne)).map((l) => l.payment_journal_entry);
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect(ecran.getByText('C’était déjà payé')).toBeVisible();
  expect((await lignes(campagne)).map((l) => l.payment_journal_entry)).toEqual(avant);
});

test('[P13] la paie lit sans payer ; qui a transmis ne paie pas ; la comptabilité ne voit que des totaux', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const nets = await lignes(campagne);
  const paie = await ouvrir(browser, RH, 'paie', PAGE);
  await expect(paie.locator('main')).toContainText('Rf-g Virement 1');
  await expect(paie.locator('[data-ouvre]')).toHaveCount(0);
  await expect(paie.getByRole('link', { name: 'Remplir les chèques' })).toHaveCount(0);
  const [bulletin] = nets.filter((l) => l.payment_mode === 'Cash');
  const forcer = (ecran: Page, adresse: string, data: unknown) =>
    ecran.evaluate(
      async ([a, d]) => {
        const r = await fetch(a as string, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(d),
        });
        return { status: r.status, corps: await r.text() };
      },
      [adresse, data] as const,
    );
  const refus = await forcer(paie, '/api/paiement/geste', {
    geste: 'noter_rejet',
    campagne,
    bulletin: bulletin.payroll_slip,
    ecriture: 'ACC-JV-2026-00001',
    motif: 'Essai',
  });
  expect(refus.status).toBe(403);
  expect(refus.corps).toContain('Ce geste revient à la personne qui paie');

  for (const compte of ['compta'] as const) {
    const ecran = await ouvrir(browser, RH, compte);
    const recues: Promise<string>[] = [];
    ecran.on('response', (r) => recues.push(r.text().catch(() => '')));
    await ecran.goto(RH + PAGE);
    await expect(ecran.getByRole('heading', { name: 'Comment les personnes sont payées' })).toBeVisible();
    const corps = (await Promise.all(recues)).join('\n');
    for (const l of nets) {
      expect(corps, compte).not.toContain(l.employee_name);
      expect(corps, compte).not.toMatch(
        new RegExp(String(Math.trunc(l.amount)).replace(/\B(?=(\d{3})+$)/g, '[\\s.,\\u00a0\\u202f]?')),
      );
    }
    for (const chemin of ['cheques?mois=2027-03', 'carnet', 'acomptes']) {
      await ecran.goto(`${RH}/paiement/${chemin}`);
      await expect(ecran).toHaveURL(/acces-refuse/);
    }
    for (const quoi of ['nets', 'feuille'])
      expect((await forcer(ecran, '/api/paiement/document', { quoi, campagne })).status).toBe(403);
    await ecran.context().close();
  }
});

test('[P13] à 360 px, au clavier : préparer un ordre', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await ecran.setViewportSize({ width: 360, height: 740 });
  for (const chemin of [PAGE, CHEQUES, '/paiement/carnet', '/paiement/acomptes']) {
    await ecran.goto(RH + chemin);
    expect(await ecran.evaluate(() => document.documentElement.scrollWidth - innerWidth), chemin).toBeLessThanOrEqual(
      0,
    );
  }
  await ecran.goto(RH + PAGE);
  await ecran.getByRole('button', { name: 'Préparer l’ordre de virement' }).focus();
  await ecran.keyboard.press('Enter');
  await expect(tiroir(ecran).locator(':focus')).toHaveCount(1);
  await tiroir(ecran).getByRole('button', { name: 'Préparer' }).focus();
  await ecran.keyboard.press('Enter');
  await expect.poll(async () => (await ordres(campagne)).filter((o) => o.status === 'Prepare').length).toBe(1);
});

test('[P13] une fiche vidée après l’ordre se dit « déjà dans l’ordre », avec son nom', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await ecran.getByRole('button', { name: 'Préparer l’ordre de virement' }).click();
  await tiroir(ecran).getByRole('button', { name: 'Préparer' }).click();
  await expect(ecran.getByText('En attente de la banque')).toBeVisible();
  await ecran.getByRole('button', { name: 'Préparer la liste MTN' }).click();
  await tiroir(ecran).getByRole('button', { name: 'Préparer' }).click();
  await expect(ecran.getByText('En attente de l’opérateur')).toBeVisible();
  const rh = await Base.ouvrir('rh');
  const vise = (await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Virement 1')!;
  await rh.modifier('Employee', vise.employee, { bank_ac_no: '' });
  try {
    await ecran.reload();
    const alerte = ecran.locator('section', { has: ecran.locator('#regler-titre') });
    await expect(alerte).toContainText(/Rf-g Virement 1[\s\S]*Déjà dans l’ordre OV-/);
    // La lecture de l'autre ordre échoue en retard : elle n'efface pas l'alerte de celui-ci.
    let echouer = () => {};
    const attente = new Promise<void>((fait) => (echouer = fait));
    await ecran.route(
      '**/api/paiement/document',
      async (route) => {
        await attente;
        await route.abort();
      },
      { times: 1 },
    );
    const ligne = (nom: RegExp) =>
      ecran.locator('li', { hasText: nom }).getByRole('button', { name: 'Noter qu’il est payé' });
    await ligne(/Liste MTN/).click();
    await ecran.keyboard.press('Escape');
    await ligne(/Ordre de virement/).click();
    await expect(tiroir(ecran)).toContainText('Rf-g Virement 1');
    const perdue = ecran.waitForEvent('requestfailed');
    echouer();
    await perdue;
    await expect(tiroir(ecran)).toContainText('Rf-g Virement 1');
    await expect(tiroir(ecran)).not.toContainText('SLIP-');
  } finally {
    await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-0001' });
    await rh.fermer();
  }
});

test('[P13] un mois pas encore en comptabilité : aucun chèque ne se numérote', async ({ browser }) => {
  test.setTimeout(90_000);
  await libererPaiements(MARS);
  await amenerMois(MARS, 'Generee');
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  await expect(ecran.locator('main')).toContainText('Ne remplissez aucun chèque');
  await expect(ecran.locator('main')).toContainText('Rf-g Cheque 01');
  await expect(ecran.locator('[data-numero]')).toHaveCount(0);
  await expect(ecran.getByRole('button', { name: 'Enregistrer ces chèques' })).toHaveCount(0);
});

test('[P13] un compte partagé s’annonce avant de payer, et plus après', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const rh = await Base.ouvrir('rh');
  const vise = (await lignes(campagne)).find((l) => l.employee_name === 'Rf-g Virement 2')!;
  await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-0001' });
  try {
    const ecran = await ouvrir(browser, RH, 'finance', PAGE);
    await expect(ecran.locator('main')).toContainText('Une autre personne donne le même compte (ESSAI-0001)');
    await ecran.getByRole('button', { name: /Noter un virement Banque d’essai A/ }).click();
    await tiroir(ecran).getByLabel('Référence de l’opération').fill('VIR-ESSAI-2');
    await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
    await expect.poll(() => payees(campagne, 'Virement')).toBe(2);
    await aller(ecran);
    await expect(ecran.locator('main')).not.toContainText('Une autre personne donne le même compte');
  } finally {
    await rh.modifier('Employee', vise.employee, { bank_ac_no: 'ESSAI-0002' });
    await rh.fermer();
  }
});

test('[P13] réseau lent : un bouton n’attend jamais son script en silence', async ({ browser }) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  await numeroter(ecran);
  // Les scripts arrivent deux secondes après la page : pendant ce temps, personne n'écoute les clics.
  await ecran.route('**/_astro/*.js', async (route) => {
    await new Promise((fait) => setTimeout(fait, 2000));
    await route.continue();
  });
  await ecran.reload({ waitUntil: 'commit' });
  const enregistrer = ecran.getByRole('button', { name: 'Enregistrer ces chèques', includeHidden: true });
  await expect(enregistrer).toHaveCSS('opacity', '0.5');
  await enregistrer.click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
});

test('[P13] un carnet fini en route se dit sur la ligne : les chèques prennent les numéros du nouveau', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const campagne = await mars();
  const ecran = await ouvrir(browser, RH, 'finance', CHEQUES);
  const proposes = await numeroter(ecran);
  const neuf = plus(proposes[0], 2000);
  const enregistrer = ecran.getByRole('button', { name: 'Enregistrer ces chèques' });
  // Annoncé sans ligne : rien ne part, les cinq derniers garderaient les numéros de l'ancien carnet.
  await ecran.getByRole('button', { name: 'Expliquer un autre numéro' }).click();
  const bloc = ecran.locator('[data-explication]');
  await bloc.locator('[data-quoi]').selectOption('carnet');
  await bloc.locator('[data-du]').fill(neuf);
  await bloc.locator('[data-motif]').fill('Carnet fini');
  await enregistrer.click();
  await attendreRefus(ecran, /Aucun chèque ne porte le numéro/);
  await ecran.getByRole('button', { name: 'Ôter' }).click();

  await ecran
    .getByRole('button', { name: /^Nouveau carnet à partir d’ici/ })
    .nth(5)
    .click();
  await bloc.locator('[data-du]').fill(neuf);
  await bloc.locator('[data-motif]').fill('Carnet fini');
  expect(await numeros(ecran)).toEqual([...proposes.slice(0, 5), ...[0, 1, 2, 3, 4].map((k) => plus(neuf, k))]);
  // Et le tout premier du nouveau carnet est raté : le carnet s'ouvre quand même sur lui.
  await ecran.locator('[data-gache]').nth(5).click();
  await bloc.nth(1).locator('[data-motif]').fill('Rature');
  const attendus = [...proposes.slice(0, 5), ...[1, 2, 3, 4, 5].map((k) => plus(neuf, k))];
  expect(await numeros(ecran)).toEqual(attendus);
  await enregistrer.click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  const cheques = (await lignes(campagne)).filter((l) => l.cheque).map((l) => l.cheque);
  expect(cheques.sort()).toEqual([...attendus].sort());
});

test('[P13] deux onglets : une page périmée ne défait pas le bon paiement', async ({ browser }) => {
  test.setTimeout(120_000);
  const campagne = await mars();
  const base = await Base.ouvrir('finance');
  const ecran = await ouvrir(browser, RH, 'finance', PAGE);
  await ecran.getByRole('button', { name: /Noter un virement Banque d’essai A/ }).click();
  await tiroir(ecran).getByLabel('Référence de l’opération').fill('VIR-1');
  await tiroir(ecran).getByRole('button', { name: 'Noter ce paiement' }).click();
  await expect(ecran.getByRole('button', { name: 'Noter un rejet : Rf-g Virement 2' })).toBeVisible();
  const de = async (nom: string) => (await lignes(campagne)).find((l) => l.employee_name === nom)!;
  const vise = await de('Rf-g Virement 2');

  // Ailleurs, le virement est rejeté, puis refait. La page ouverte ne le sait pas.
  await base.appeler(`${PAIEMENT}.release_slip_payment`, {
    payroll_slip: vise.payroll_slip,
    reason: 'Rejeté',
    cash_drawer: CAISSE,
  });
  const { groups } = await base.appeler(`${PAIEMENT}.get_net_payment_list`, { payroll_run: campagne });
  const groupe = groups.find((g: any) => g.bank_name === vise.bank_name);
  await base.appeler(`${PAIEMENT}.record_payroll_payment`, {
    payroll_run: campagne,
    payment_mode: 'Bank',
    bank_name: groupe.bank_name,
    fingerprint: groupe.fingerprint,
    reference: 'VIR-2',
  });
  const second = (await de('Rf-g Virement 2')).payment_journal_entry;
  expect(second).not.toBe(vise.payment_journal_entry);
  await ecran.getByRole('button', { name: 'Noter un rejet : Rf-g Virement 2' }).click();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Rejeté');
  await tiroir(ecran).getByRole('button', { name: 'Noter le rejet' }).click();
  await attendreRefus(ecran, /ce paiement a changé depuis que vous l’avez lu/);
  expect((await de('Rf-g Virement 2')).payment_journal_entry).toBe(second);

  // Un numéro de chèque rendu, puis donné à une autre personne : l'ancienne page n'annule pas le chèque de celle-ci.
  await ecran.goto(RH + CHEQUES);
  await numeroter(ecran);
  await ecran.getByRole('button', { name: 'Enregistrer ces chèques' }).click();
  await expect.poll(() => payees(campagne, 'Cheque')).toBe(10);
  const [a, b] = (await lignes(campagne)).filter((l) => l.cheque);
  await aller(ecran, `${RH}/paiement/carnet#n-${a.cheque}`);
  const nomDe = async (numero: string) => (await carnet()).find((n) => n.number === numero).cheque;
  for (const l of [a, b])
    await base.appeler(`${PIECES}.cancel_cheque`, {
      cheque: await nomDe(l.cheque),
      reason: 'Intervertis',
      wrong_number: 1,
    });
  const { fingerprint } = await base.appeler(`${PIECES}.propose_cheques`, { payroll_run: campagne });
  await base.appeler(`${PIECES}.record_cheques`, {
    payroll_run: campagne,
    fingerprint,
    cheque_list: [
      { piece: a.payroll_slip, number: b.cheque },
      { piece: b.payroll_slip, number: a.cheque },
    ],
  });
  await ecran.getByRole('button', { name: `Annuler le chèque ${a.cheque}` }).click();
  await tiroir(ecran)
    .getByLabel(/Perdu, volé ou refusé/)
    .check();
  await tiroir(ecran).getByLabel('Pourquoi ?').fill('Perdu');
  await tiroir(ecran).getByRole('button', { name: 'Confirmer' }).click();
  await attendreRefus(ecran, /ce paiement a changé depuis que vous l’avez lu/);
  expect(await payees(campagne, 'Cheque')).toBe(10);
  await base.fermer();
});
