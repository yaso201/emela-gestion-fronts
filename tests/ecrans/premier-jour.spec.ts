/* Le premier jour : ce qui manque pour payer par téléphone se dit avant la paie, se choisit à deux dans « Paramètres »,
   et la première paie part. Sans ouvrir le bureau. Données : banc/donnees.py, « Rf-g Celtiis », novembre 2026. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererPaiements, ouvrir, RH } from './outils';
import type { Compte, Periode } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const NOVEMBRE: Periode = { period_year: '2026', period_month: '11' };
const CONFIG = 'benin_hr.api.config';
const SOURCE = 'Lettre fictive de l’expert-comptable';

const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const ligne = (page: Page, nom: string) => page.locator(`[data-reglage="${nom}"]`);
const alerte = (page: Page) => page.locator('[data-comptes-manquants]');
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const reglages = async (): Promise<any> => {
  const base = await Base.ouvrir('direction');
  const lu = await base.lire(`${CONFIG}.get_settings`);
  await base.fermer();
  return lu;
};
const ANNEE = new Date().getFullYear();
const calendrier = async (annee: number): Promise<any> => {
  const base = await Base.ouvrir('direction');
  const lu = await base.lire('benin_hr.api.holidays.get_calendar', { year: String(annee) });
  await base.fermer();
  return lu;
};
const appeler = async (compte: Compte, geste: string, corps: Record<string, unknown>): Promise<any> => {
  const base = await Base.ouvrir(compte);
  const rendu = await base.appeler(`${CONFIG}.${geste}`, corps);
  await base.fermer();
  return rendu;
};
/** Une demande laissée par un passage arrêté en route. */
async function retirerLesDemandes(): Promise<void> {
  const { accounts, petty, bank, signatories } = await reglages();
  const feries = [await calendrier(ANNEE), await calendrier(ANNEE + 1)];
  for (const { pending } of [...accounts, petty, bank, signatories, ...feries])
    if (pending)
      await appeler('direction', 'decide_setting', { name: pending.name, decision: 'reject', seen: pending.seen });
}

test('le compte de Celtiis manque : « Paie » et « Paiement » le disent, il se choisit à deux, et la première paie part', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  await retirerLesDemandes();
  const celtiis = async () =>
    (await reglages()).accounts.find((r: any) => r.key === 'PAYROLL.ACCOUNT.PAYMENT_MOBILE_CELTIIS');
  const avant = (await celtiis()).current?.value ?? null;

  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  // Rejoué sans données neuves, le compte est déjà choisi : il se change pour un autre, et rien ne manque plus.
  if (!avant) {
    await expect(ligne(admin, 'celtiis')).toContainText('Pas réglé');
    for (const [compte, chemin] of [
      ['paie', '/paie?mois=2026-11'],
      ['finance', '/paiement?mois=2026-11'],
    ] as [Compte, string][]) {
      const page = await ouvrir(browser, RH, compte, chemin);
      await expect(alerte(page)).toContainText(
        'Le compte qui paie par Celtiis n’est pas choisi : 1 personne ne pourra pas',
      );
      await expect(alerte(page)).not.toContainText('Rf-g'); // combien, jamais qui
      await page.context().close();
    }
  }

  await ligne(admin, 'celtiis')
    .getByRole('button', { name: /^Demander un changement/ })
    .click();
  const choix = tiroir(admin).getByLabel('Le compte qui paie par Celtiis');
  const numeros = await choix
    .locator('option')
    .evaluateAll((o) => o.map((e) => (e as HTMLOptionElement).value).filter(Boolean));
  expect(numeros.every((n) => /^5[25]/.test(n))).toBe(true); // la banque et la monnaie électronique, rien d'autre
  const choisi = numeros.find((n) => n !== avant)!;
  await tiroir(admin).getByLabel('À partir du').fill('2027-01-01');
  await tiroir(admin).getByLabel('D’après quoi ?').fill(SOURCE);
  await admin.locator('[data-envoyer="demander_reglage"]').click();
  await attendreRefus(admin, /À remplir/);
  await choix.selectOption(choisi);
  await envoyer(admin, 'demander_reglage');
  await expect(ligne(admin, 'celtiis').locator('[data-demande]')).toContainText(choisi);
  await expect(ligne(admin, 'celtiis').getByRole('button', { name: /^Accorder/ })).toHaveCount(0);
  expect((await celtiis()).current?.value ?? null).toBe(avant); // demandé n'est pas accordé

  const direction = await ouvrir(browser, RH, 'direction', '/parametres');
  await ligne(direction, 'celtiis')
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await expect(tiroir(direction)).toContainText('payer les salaires');
  await envoyer(direction, 'accorder_reglage');
  await expect(ligne(direction, 'celtiis').locator('[data-qui]')).toContainText(
    /Demandé par Rf-g Admin le .*, accordé par Rf-g Direction/,
  );
  expect((await celtiis()).current.value).toBe(choisi);

  // Novembre se paie : l'argent sort du compte choisi.
  await libererPaiements(NOVEMBRE);
  const campagne = await amenerMois(NOVEMBRE, 'Transmise ERPNext');
  try {
    const page = await ouvrir(browser, RH, 'finance', '/paiement?mois=2026-11');
    await expect(alerte(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Préparer la liste Celtiis' }).click();
    await tiroir(page).getByRole('button', { name: 'Préparer' }).click();
    await page.getByRole('button', { name: 'Noter qu’il est payé' }).click();
    await tiroir(page).getByLabel('Référence donnée par l’opérateur').fill('CELTIIS-ESSAI-1');
    await tiroir(page).getByRole('button', { name: 'Noter qu’il est payé' }).click();
    const sienne = async (): Promise<any> => {
      const base = await Base.ouvrir('finance');
      const { groups } = await base.appeler('benin_hr.api.payroll_payment.get_net_payment_list', {
        payroll_run: campagne,
      });
      await base.fermer();
      return groups.flatMap((g: any) => g.lines).find((l: any) => l.employee_name === 'Rf-g Celtiis');
    };
    await expect.poll(async () => Boolean((await sienne()).payment_journal_entry)).toBe(true);
    const { payment_journal_entry, amount } = await sienne();
    const compta = await Base.ouvrir('compta');
    const piece = await compta.document('Journal Entry', payment_journal_entry);
    await compta.fermer();
    const sorties = piece.accounts.filter((a: any) => a.credit);
    expect(sorties.map((a: any) => [a.account.split(' ')[0], a.credit])).toEqual([[choisi, amount]]);
  } finally {
    await libererPaiements(NOVEMBRE);
    await amenerMois(NOVEMBRE, 'Generee'); // declarations.spec.ts la lit, au passage suivant
  }
});

test('la boîte des menues dépenses : l’administration demande, la direction seule accorde, une demande se refuse', async ({
  browser,
}) => {
  await retirerLesDemandes();
  const lue = async () => (await reglages()).petty;
  const avant = (await lue()).current.value;
  const voulu = '60000';
  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  const demander = async (montant: string) => {
    await ligne(admin, 'boite')
      .getByRole('button', { name: /^Demander un changement/ })
      .click();
    await expect(tiroir(admin).getByLabel('À partir du')).toBeHidden(); // elle change le jour de l'accord
    await tiroir(admin).getByLabel('Son montant, en francs').fill(montant);
    await tiroir(admin).getByLabel('D’après quoi ?').fill('Note fictive de la direction');
    await admin.locator('[data-envoyer="demander_reglage"]').click();
  };
  await demander('50 000,5');
  await attendreRefus(admin, /francs entiers/);
  await admin.reload();
  await demander(Number(voulu).toLocaleString('fr-FR'));
  await expect(ligne(admin, 'boite').locator('[data-demande]')).toContainText('dès l’accord');
  expect((await lue()).current.value).toBe(avant);

  const direction = await ouvrir(browser, RH, 'direction', '/parametres');
  await expect(ligne(direction, 'boite').getByRole('button', { name: /^Demander/ })).toHaveCount(0);
  await ligne(direction, 'boite')
    .getByRole('button', { name: /^Refuser/ })
    .click();
  await envoyer(direction, 'refuser_reglage');
  expect(await lue()).toMatchObject({ pending: null, current: { value: avant } });

  await admin.reload();
  await demander(voulu);
  await expect(ligne(admin, 'boite').locator('[data-demande]')).toBeVisible();
  await direction.reload();
  await ligne(direction, 'boite')
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await envoyer(direction, 'accorder_reglage');
  expect((await lue()).current).toMatchObject({ value: voulu, by: 'Rf-g Direction' });

  // Rendue comme elle était : tresorerie.spec.ts la recharge de ce montant-là.
  await appeler('admin', 'request_setting', {
    parameter_key: 'PAYROLL.PETTY_CASH.AMOUNT',
    parameter_value: avant,
    effective_from: '',
    source: 'Fin du parcours',
  });
  const { name, seen } = (await lue()).pending;
  await appeler('direction', 'decide_setting', { name, decision: 'approve', seen });
  expect((await lue()).current.value).toBe(avant);
});

test('le compte de banque : demandé d’un bloc, accordé par une autre personne, lu par l’ordre de virement', async ({
  browser,
}) => {
  await retirerLesDemandes();
  const lue = async () => (await reglages()).bank;
  const avant = (await lue()).current.value; // donné au bureau, avant la page
  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  await expect(ligne(admin, 'banque')).toContainText(JSON.parse(avant).number);
  await ligne(admin, 'banque')
    .getByRole('button', { name: /^Demander un changement/ })
    .click();
  await expect(tiroir(admin).getByLabel('La banque', { exact: true })).toHaveValue(JSON.parse(avant).bank);
  await tiroir(admin).getByLabel('La banque', { exact: true }).fill('Banque fictive du port');
  await tiroir(admin).getByLabel('Le numéro du compte').fill('');
  await tiroir(admin).getByLabel('D’après quoi ?').fill('Relevé d’identité bancaire fictif');
  await admin.locator('[data-envoyer="demander_banque"]').click();
  await attendreRefus(admin, /À remplir : Le numéro du compte/);
  await tiroir(admin).getByLabel('Le numéro du compte').fill('FICTIF-PORT-0007');
  await envoyer(admin, 'demander_banque');
  await expect(ligne(admin, 'banque').locator('[data-demande]')).toContainText('FICTIF-PORT-0007');
  await expect(ligne(admin, 'banque').getByRole('button', { name: /^Accorder/ })).toHaveCount(0);
  expect((await lue()).current.value).toBe(avant);

  const direction = await ouvrir(browser, RH, 'direction', '/parametres');
  await ligne(direction, 'banque')
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await expect(tiroir(direction)).toContainText('Un ordre déjà préparé garde le sien');
  await envoyer(direction, 'accorder_reglage');
  await expect(ligne(direction, 'banque')).toContainText('Banque fictive du port');
  expect(JSON.parse((await lue()).current.value)).toMatchObject({
    bank: 'Banque fictive du port',
    number: 'FICTIF-PORT-0007',
    branch: JSON.parse(avant).branch,
  });

  // Rendue comme elle était.
  await appeler('admin', 'request_setting', {
    parameter_key: 'PAYROLL.BANK.ACCOUNT',
    parameter_value: avant,
    effective_from: (await lue()).current.since,
    source: 'Fin du parcours',
  });
  const { name, seen } = (await lue()).pending;
  await appeler('direction', 'decide_setting', { name, decision: 'approve', seen });
  expect((await lue()).current.value).toBe(avant);
});

test('l’employeur : l’administration l’écrit, la direction le lit, la paie ne le voit pas', async ({ browser }) => {
  const lire = async () => {
    const base = await Base.ouvrir('direction');
    const lu = await base.lire(`${CONFIG}.get_employer`);
    await base.fermer();
    return lu;
  };
  const { fields: avant } = await lire();
  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  const bloc = (page: Page) => page.locator('[data-employeur]');
  try {
    await admin.getByRole('button', { name: 'Modifier l’employeur' }).click();
    await tiroir(admin).getByLabel(/^IFU/).fill('123');
    await admin.locator('[data-envoyer="ecrire_employeur"]').click();
    await attendreRefus(admin, /treize chiffres/);
    await tiroir(admin).getByLabel(/^IFU/).fill('3201 0000 00001');
    await tiroir(admin)
      .getByLabel(/^Téléphone/)
      .fill('01 21 00 00 00');
    await envoyer(admin, 'ecrire_employeur');
    await expect(bloc(admin)).toContainText('3201000000001');
    await expect(bloc(admin)).toContainText(/Écrit par Rf-g Admin, le \d\d\/\d\d\/\d{4}/);
    expect((await lire()).fields).toMatchObject({
      ifu: '3201000000001',
      telephone: '01 21 00 00 00',
      ville: avant.ville,
    });

    const direction = await ouvrir(browser, RH, 'direction', '/parametres');
    await expect(bloc(direction)).toContainText('3201000000001');
    await expect(direction.getByRole('button', { name: 'Modifier l’employeur' })).toHaveCount(0);
    const paye = await Base.ouvrir('paie');
    expect(await paye.sonder(`${CONFIG}.get_employer`)).toBe(403);
    await paye.fermer();
  } finally {
    await appeler('admin', 'save_employer', { fields: JSON.stringify(avant), seen: (await lire()).seen });
  }
});

test('qui signe l’ordre, et un jour férié : demandés, lus en entier, accordés par une autre personne', async ({
  browser,
}) => {
  await retirerLesDemandes();
  const signent = async () => JSON.parse((await reglages()).signatories.current.value);
  const avant = await signent();
  const admin = await ouvrir(browser, RH, 'admin', '/parametres');
  await ligne(admin, 'signataires')
    .getByRole('button', { name: /^Demander un changement/ })
    .click();
  await expect(tiroir(admin).getByLabel('Première signature')).toHaveValue(avant[0]);
  await tiroir(admin)
    .getByLabel(/^Deuxième signature/)
    .fill('Le Comptable');
  await tiroir(admin).getByLabel('D’après quoi ?').fill('Convention fictive avec la banque');
  await envoyer(admin, 'demander_signataires');
  expect(await signent()).toEqual(avant);

  // L'année prochaine : un jour de plus. Un jour déjà pris est refusé.
  const an = ANNEE + 1;
  const bloc = (page: Page) => page.locator(`[data-feries="${an}"]`);
  const { days } = await calendrier(an);
  const demander = async (jour: string) => {
    await admin.getByRole('button', { name: `Ajouter un jour férié en ${an}` }).click();
    await tiroir(admin).getByLabel('Quel jour ?').fill(jour);
    await tiroir(admin).getByLabel('Son nom').fill('Fête fictive');
    await tiroir(admin).getByLabel('D’après quoi ?').fill('Communiqué fictif');
    await admin.locator('[data-envoyer="ajouter_ferie"]').click();
  };
  if (days.length) {
    await demander(days[0].date);
    await attendreRefus(admin, /est déjà au calendrier/);
    await admin.reload();
  }
  await demander(`${an}-02-17`);
  await expect(tiroir(admin)).toHaveCount(0);
  await expect(bloc(admin).locator(`[data-jour="${an}-02-17"]`)).toContainText('Ajouté');
  await expect(bloc(admin).getByRole('button', { name: /^Accorder/ })).toHaveCount(0);
  expect((await calendrier(an)).days).toEqual(days);

  const direction = await ouvrir(browser, RH, 'direction', '/parametres');
  await expect(bloc(direction).locator('[data-jour]')).toHaveCount(days.length + 1); // l'année entière, avant d'accorder
  await bloc(direction)
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await expect(tiroir(direction)).toContainText(`Ajouté : 17/02/${an}, Fête fictive`);
  await envoyer(direction, 'accorder_reglage');
  await expect(bloc(direction)).toContainText(/demandé par Rf-g Admin, accordé par Rf-g Direction/);
  await ligne(direction, 'signataires')
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await envoyer(direction, 'accorder_reglage');
  expect(await signent()).toEqual([avant[0], 'Le Comptable']);
  await expect(direction.getByRole('button', { name: /^Retirer : Fête fictive/ })).toHaveCount(0); // elle accorde, elle ne demande pas

  // Rendus comme ils étaient.
  await appeler('admin', 'request_setting', {
    parameter_key: 'PAYROLL.BANK.SIGNATORIES',
    parameter_value: JSON.stringify(avant),
    effective_from: (await reglages()).signatories.current.since,
    source: 'Fin du parcours',
  });
  await admin.reload();
  await admin.getByRole('button', { name: /^Retirer : Fête fictive/ }).click();
  await tiroir(admin).getByLabel('D’après quoi ?').fill('Fin du parcours');
  await envoyer(admin, 'retirer_ferie');
  for (const { name, seen } of [(await reglages()).signatories.pending, (await calendrier(an)).pending])
    await appeler('direction', 'decide_setting', { name, decision: 'approve', seen });
  expect([await signent(), (await calendrier(an)).days]).toEqual([avant, days]);
});
