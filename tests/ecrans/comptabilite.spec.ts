/* La comptabilité à l'écran : un mois passé par deux personnes. Les montants sont comptés à la main dans le corpus,
   gestion/G24/MOIS-FICTIF.md ; chaque essai les écrit, avec leur calcul. Données : banc/comptabilite.py, juin 2026, « RF-G24- ».
   Les parcours se suivent, comme un mois : ils partent de données neuves. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, PDF, RH } from './outils';
import type { Compte } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const API = 'university_finance.api';
const PIECE = { name: 'facture-fictive.pdf', mimeType: 'application/pdf', buffer: PDF };
const nombre = (texte: string | null): number => Number((texte ?? '').replace(/[^\d-]/g, ''));

let base: Base;
const pages: Partial<Record<Compte, Page>> = {};
/** Une page par personne, gardée d'un essai à l'autre : se connecter à chaque fois ne prouve rien de plus. */
async function chez(browser: Browser, compte: Compte, chemin: string): Promise<Page> {
  if (!pages[compte]) pages[compte] = await ouvrir(browser, RH, compte, chemin);
  else await pages[compte]!.goto(RH + chemin);
  return pages[compte]!;
}
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(async () => {
  await base?.fermer();
  for (const page of Object.values(pages)) await page?.context().close();
});

/** Le solde d'un compte sur juin 2026, lu en base par une session à part : au débit s'il est positif. */
async function solde(numero: string, du = '2026-06-01', au = '2026-06-30'): Promise<number> {
  const lignes = await base.liste(
    'GL Entry',
    { account: ['like', `${numero} -%`], posting_date: ['between', [du, au]], is_cancelled: 0 },
    ['debit', 'credit'],
  );
  return lignes.reduce((somme, l) => somme + l.debit - l.credit, 0);
}
const soldes = async (...numeros: string[]) =>
  Object.fromEntries(await Promise.all(numeros.map(async (n) => [n, await solde(n)])));

/** Une adresse de l'application, demandée par la session de cette page : ce que rend le serveur, sans bouton. */
const demander = (page: Page, adresse: string, corps?: Record<string, unknown>) =>
  page.evaluate(
    async ([vers, envoi]) => {
      const r = await fetch(
        vers as string,
        envoi ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envoi) } : {},
      );
      const texte = await r.text();
      return {
        status: r.status,
        type: r.headers.get('content-type'),
        debut: texte.slice(0, 4),
        corps: texte.slice(0, 2000),
      };
    },
    [adresse, corps] as const,
  );

type Saisie = {
  fournisseur: string;
  objet: string;
  montant: string;
  jour: string;
  numero?: string;
  precision?: string;
};
async function saisir(page: Page, s: Saisie): Promise<void> {
  await page.getByRole('button', { name: 'Saisir une dépense' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Saisir une dépense' });
  await tiroir.getByLabel('Fournisseur').selectOption({ label: s.fournisseur });
  await tiroir.getByLabel('Pour quoi').selectOption({ label: s.objet });
  await tiroir.getByLabel('Montant de la facture').fill(s.montant);
  await tiroir.getByLabel('Date de la facture').fill(s.jour);
  if (s.numero) await tiroir.getByLabel('Numéro de la facture').fill(s.numero);
  if (s.precision) await tiroir.getByLabel('Précision').fill(s.precision);
  await tiroir.getByLabel('La facture', { exact: true }).setInputFiles(PIECE);
  await tiroir.getByRole('button', { name: 'Enregistrer la dépense' }).click();
}
/** Le geste a réussi : la page revient et le dit. */
const attendreFait = (page: Page, phrase: RegExp) => expect(page.locator('.rh-toast.ok')).toContainText(phrase);
const depense = (page: Page, fournisseur: string) => page.locator('[data-depense]').filter({ hasText: fournisseur });

type Reglement = { fournisseur: string; moyen: string; jour: string; reference?: string; montant?: string };
async function payer(page: Page, r: Reglement): Promise<void> {
  await depense(page, r.fournisseur)
    .getByRole('button', { name: /^Payer/ })
    .click();
  const tiroir = page.getByRole('dialog', { name: 'Payer une dépense' });
  await tiroir.getByRole('checkbox', { name: /J’ai ouvert la pièce/ }).check();
  if (r.montant) await tiroir.getByLabel('Montant payé').fill(r.montant);
  await tiroir.getByLabel(r.moyen, { exact: true }).check();
  if (r.reference) await tiroir.getByLabel(/Numéro du chèque/).fill(r.reference);
  await tiroir.getByLabel('Jour du paiement').fill(r.jour);
  await tiroir.getByRole('button', { name: 'J’ai payé' }).click();
}

test('[C02] les exercices se lisent : celui qui est ouvert, celui qui vient, et leurs dates', async ({ browser }) => {
  const page = await chez(browser, 'direction', '/comptabilite/mois');
  const exercice = (nom: string) => page.locator(`[data-exercice="${nom}"]`);
  await expect(exercice('2026-2027')).toContainText('Du 01/09/2026 au 31/08/2027');
  await expect(exercice('2026-2027').locator('.em-badge')).toHaveText('Ouvert');
  await expect(exercice('2027-2028')).toContainText('Du 01/09/2027 au 31/08/2028');
  await expect(exercice('2027-2028').locator('.em-badge')).toHaveText('À venir');
  await expect(exercice('2025-2026').locator('.em-badge')).toHaveText('Fini, à clore');
  // Mai à août 2026 : la première écriture est du 31 mai. Quatre mois finis, aucun fermé.
  await expect(exercice('2025-2026')).toContainText('4 mois finis et encore ouverts');
  await exercice('2025-2026').getByRole('link').click();
  await expect(page.locator('[data-mois]')).toHaveCount(12);
  await expect(page.getByRole('link', { name: 'Avril 2026 : rien à fermer' })).toBeVisible(); // avant la première écriture
  await expect(page.getByRole('link', { name: 'Mai 2026 : à fermer' })).toBeVisible();
});

test('[C03] un loyer : la comptable le saisit avec sa pièce, une autre personne le paie, au franc', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', '/comptabilite/depenses');
  await saisir(comptable, {
    fournisseur: 'RF-G24-Bailleur',
    objet: "Loyer d'un bâtiment",
    montant: '600 000',
    jour: '2026-06-05',
    numero: 'RF-G24-L6',
    precision: 'Loyer de juin',
  });
  await attendreFait(comptable, /Dépense enregistrée : 600.000.F/);
  await expect(comptable.locator('[data-suite]')).toContainText(
    /Une autre personne vérifie la pièce, puis paie\. Peuvent payer : .*Chef comptable/,
  );
  // E2 : la charge au débit, la dette au crédit. La banque n'a pas bougé : 1 500 000 reçus le 3.
  expect(await soldes('6222', '4011', '5211')).toEqual({ '6222': 600_000, '4011': -600_000, '5211': 1_500_000 });
  // Celle qui a saisi ne voit pas de quoi payer ; la page dit qui le peut.
  const sienne = depense(comptable, 'RF-G24-Bailleur');
  await expect(sienne).toContainText('Vous l’avez saisie : une autre personne la paie.');
  await expect(sienne.getByRole('button', { name: /^Payer/ })).toHaveCount(0);

  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  // La pièce s'ouvre dans un autre onglet ; ce que l'onglet reçoit se lit ici.
  const piece = await depense(chef, 'RF-G24-Bailleur')
    .getByRole('link', { name: /Voir la pièce/ })
    .getAttribute('href');
  expect(await demander(chef, piece!)).toMatchObject({ status: 200, type: 'application/pdf', debut: '%PDF' });
  await payer(chef, {
    fournisseur: 'RF-G24-Bailleur',
    moyen: 'Par virement',
    jour: '2026-06-08',
    reference: 'RF-G24-VE-0801',
  });
  await attendreFait(chef, /Dépense payée : 600.000.F/);
  // E3 : la dette est éteinte. Banque : 1 500 000 − 600 000 = 900 000.
  expect(await soldes('6222', '4011', '5211')).toEqual({ '6222': 600_000, '4011': 0, '5211': 900_000 });
  await chef.goto(`${RH}/comptabilite/depenses?vue=payees`);
  await expect(depense(chef, 'RF-G24-Bailleur').locator('[data-paiement]')).toContainText(
    /600.000.F · Virement RF-G24-VE-0801, le 08\/06\/2026, par Rf-g Chef comptable/,
  );
});

test('[C03] qui saisit ne paie pas, ni par l’écran ni par un appel direct ; une facture saisie deux fois se voit avant', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', '/comptabilite/depenses');
  const courant = { fournisseur: 'RF-G24-Électricité', objet: 'Électricité', montant: '85400', jour: '2026-06-10' };
  await saisir(comptable, courant);
  await attendreFait(comptable, /85.400.F/);
  // Sans numéro : le même montant, chez le même fournisseur, deux jours après. Rien n'est enregistré.
  await saisir(comptable, { ...courant, jour: '2026-06-12' });
  await attendreRefus(
    comptable,
    /Rf-g Comptable a déjà saisi une dépense de ce fournisseur qui ressemble à celle-ci : 85 400 F, le 10\/06\/2026/,
  );
  await expect(comptable.getByLabel('J’ai vérifié : ce sont deux dépenses différentes.')).toBeVisible();
  expect(await solde('6052')).toBe(85_400); // E4, une seule fois

  // Elle coche. Le serveur enregistre, mais la réponse se perd : elle renvoie, et la page lui montre celle qui vient de naître.
  const tiroir = comptable.getByRole('dialog', { name: 'Saisir une dépense' });
  const deuxieme = tiroir.getByRole('checkbox', { name: /ce sont deux dépenses différentes/ });
  await deuxieme.check();
  await comptable.route('**/api/comptabilite/geste', async (route) => {
    await route.fetch();
    await route.fulfill({ status: 502, json: { error: 'Le serveur n’a pas répondu.' } });
  });
  await tiroir.getByRole('button', { name: 'Enregistrer la dépense' }).click();
  await attendreRefus(comptable, /n’a pas répondu/);
  await comptable.unroute('**/api/comptabilite/geste');
  await tiroir.getByRole('button', { name: 'Enregistrer la dépense' }).click();
  await attendreRefus(comptable, /85 400 F, le 12\/06\/2026/);
  await expect(deuxieme).not.toBeChecked();
  expect(await solde('6052')).toBe(170_800); // deux fois 85 400, pas trois
  // C'était bien la même : elle reprend la seconde, qui reste au dossier avec son motif.
  await comptable.goto(`${RH}/comptabilite/depenses`);
  await comptable.getByLabel('Fournisseur ou numéro de facture').fill('électricité');
  await comptable.getByRole('button', { name: 'Chercher' }).click();
  await expect(depense(comptable, 'RF-G24-')).toHaveCount(2);
  await depense(comptable, 'Le 12/06/2026')
    .getByRole('button', { name: /^Reprendre/ })
    .click();
  const annuler = comptable.getByRole('dialog', { name: 'Annuler cette dépense' });
  await annuler.getByLabel('Pourquoi').fill('RF-G24 saisie deux fois');
  await annuler.getByRole('button', { name: 'Annuler la dépense' }).click();
  await attendreFait(comptable, /Dépense annulée : 85.400.F/);
  await comptable.goto(`${RH}/comptabilite/depenses?vue=annulees`);
  await expect(depense(comptable, 'RF-G24-Électricité').first()).toContainText(
    'Annulée par Rf-g Comptable : RF-G24 saisie deux fois',
  );
  expect(await soldes('6052', '4011')).toEqual({ '6052': 85_400, '4011': -85_400 });

  const [{ name }] = await base.liste('Purchase Invoice', { supplier: 'RF-G24-Électricité', docstatus: 1 });
  const [{ name: banque }] = await base.liste('Account', { account_number: '5211' });
  const paiement = {
    expense_name: name,
    due: 85_400,
    amount: 85_400,
    way: 'cheque',
    account: banque,
    date: '2026-06-12',
    reference: 'RF-G24-X',
  };
  expect(await base.essayer(`${API}.expense_desk.pay_expense`, paiement)).toBe(403);
  // Par la route de la page, sans bouton : le même refus, dit en français.
  const parLaRoute = await demander(comptable, '/api/comptabilite/geste', {
    geste: 'payer_depense', depense: name, reste: '85400', montant: '85400', moyen: 'cheque', banque, reference: 'RF-G24-X', jour: '2026-06-12',
  }); // prettier-ignore
  expect(parLaRoute.status).toBe(403);
  expect(parLaRoute.corps).toContain('Peuvent payer');
  expect(await solde('5211')).toBe(900_000);

  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  await payer(chef, {
    fournisseur: 'RF-G24-Électricité',
    moyen: 'Par chèque',
    jour: '2026-06-12',
    reference: 'RF-G24-0000321',
  });
  await attendreFait(chef, /85.400.F/);
  expect(await soldes('4011', '5211')).toEqual({ '4011': 0, '5211': 814_600 }); // E5 : 900 000 − 85 400
});

test('[C03] un fournisseur neuf, et une dépense payée en deux fois ; un chèque jamais remis, un virement revenu', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', '/comptabilite/depenses');
  await comptable.getByRole('button', { name: 'Saisir une dépense' }).click();
  await expect(comptable.getByRole('dialog', { name: 'Saisir une dépense' })).toContainText(
    /Rf-g Chef comptable.* peut l’ajouter/,
  );
  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  await chef.getByRole('button', { name: 'Saisir une dépense' }).click();
  await chef.getByRole('button', { name: /Il n’est pas dans la liste/ }).click();
  const ajout = chef.getByRole('dialog', { name: 'Ajouter un fournisseur' });
  await ajout.getByLabel(/^Nom/).fill('RF-G24-Papeterie');
  await ajout.getByRole('button', { name: 'Ajouter' }).click();
  await attendreFait(chef, /RF-G24-Papeterie est dans la liste/);

  await comptable.reload();
  await saisir(comptable, {
    fournisseur: 'RF-G24-Papeterie',
    objet: 'Fournitures de bureau',
    montant: '42500',
    jour: '2026-06-20',
    numero: 'RF-G24-P1',
  });
  await attendreFait(comptable, /42.500.F/);
  await chef.goto(`${RH}/comptabilite/depenses`);
  await payer(chef, {
    fournisseur: 'RF-G24-Papeterie',
    moyen: 'Par chèque',
    jour: '2026-06-20',
    reference: 'RF-G24-0000322',
    montant: '20000',
  });
  await attendreFait(chef, /20.000.F payés\. Il reste 22.500.F/); // 42 500 − 20 000
  await expect(depense(chef, 'RF-G24-Papeterie').locator('.combien')).toHaveText(/22.500.F\s*sur 42.500.F/);

  // Le chèque n'a jamais été remis : le paiement s'annule.
  const defaire = async (page: Page, devenu: string, motif: string, retour?: [string, string]) => {
    await depense(page, 'RF-G24-Papeterie')
      .getByRole('button', { name: /^Défaire/ })
      .click();
    const tiroir = page.getByRole('dialog', { name: 'Défaire un paiement' });
    await tiroir.getByRole('radio', { name: devenu }).check();
    if (retour) {
      await tiroir.getByLabel('Jour où il est revenu').fill(retour[0]);
      await tiroir.getByLabel('Référence du retour').fill(retour[1]);
    } else await expect(tiroir.getByLabel('Référence du retour')).toBeHidden();
    await tiroir.getByLabel('Pourquoi').fill(motif);
    await tiroir.getByRole('button', { name: 'Défaire le paiement' }).click();
  };
  await defaire(chef, 'Il n’est jamais parti', 'RF-G24 chèque resté au tiroir');
  await attendreFait(chef, /Paiement annulé : 20.000.F/);
  expect(await soldes('4011', '5211')).toEqual({ '4011': -42_500, '5211': 814_600 });

  // Qui la paiera lit qu'elle a déjà été payée une fois, et pourquoi cela ne compte plus.
  await comptable.reload();
  await expect(depense(comptable, 'RF-G24-Papeterie').locator('[data-annule]')).toContainText(
    /^Annulé le .* par Rf-g Chef comptable : RF-G24 chèque resté au tiroir$/,
  );

  // Deux onglets la paient au même instant : un seul virement part.
  const [papier] = await base.liste('Purchase Invoice', { supplier: 'RF-G24-Papeterie', docstatus: 1 });
  const [{ name: banque }] = await base.liste('Account', { account_number: '5211' });
  const virement = {
    geste: 'payer_depense', depense: papier.name, reste: '42500', montant: '42500', moyen: 'virement', banque, reference: 'RF-G24-VE-2001', jour: '2026-06-20',
  }; // prettier-ignore
  const deux = await Promise.all([1, 2].map(() => demander(chef, '/api/comptabilite/geste', virement)));
  expect(deux.map((d) => d.status).sort()).toEqual([200, 400]);
  expect(deux.find((d) => d.status === 400)!.corps).toContain("n'est plus à payer");
  expect(await soldes('4011', '5211')).toEqual({ '4011': 0, '5211': 772_100 }); // 814 600 − 42 500
  // La banque rend le virement deux jours après : l'argent rentre, la dépense est de nouveau à payer.
  // Qui écrit le retour ne paie plus la dépense : celle qui l'a saisie l'écrit, et le chef la paiera de nouveau.
  await comptable.goto(`${RH}/comptabilite/depenses?vue=payees`);
  await defaire(comptable, 'Il est revenu', 'RF-G24 compte clos', ['2026-06-22', 'RF-G24-RET-1']);
  await attendreFait(comptable, /Retour écrit au 22\/06\/2026 : 42.500.F/);
  expect(await soldes('4011', '5211')).toEqual({ '4011': -42_500, '5211': 814_600 });
  await chef.goto(`${RH}/comptabilite/depenses`);
  await expect(
    depense(chef, 'RF-G24-Papeterie').locator('[data-paiement]').filter({ hasText: 'Virement' }),
  ).toContainText('revenu le 22/06/2026 : RF-G24 compte clos');
});

test('[C10] un mois se ferme dans l’ordre, par le chef comptable, et une autre personne le rouvre avec un motif', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', '/comptabilite');
  // L'accueil dit ce qui attend : la papeterie, 42 500 F, et mai 2026 avant tous les autres.
  await expect(comptable.locator('[data-attente="depenses"] .grand')).toHaveText(/42.500.F/);
  await expect(comptable.locator('[data-attente="depenses"]')).toContainText(
    'Vous en avez saisi 1 : une autre personne les paie.',
  );
  await expect(comptable.locator('[data-attente="mois"] .grand')).toHaveText('Mai 2026');
  await comptable.locator('[data-attente="mois"]').getByRole('link').click();
  await expect(comptable.locator('[data-mois-lu="2026-05"]')).toContainText(
    /Le chef comptable ferme le mois : .*Rf-g Chef comptable/,
  );
  await expect(comptable.getByRole('button', { name: /^Fermer/ })).toHaveCount(0);
  expect(await base.essayer(`${API}.period_closing.close_month`, { month: '2026-05', reason: 'x', read: 'x' })).toBe(
    403,
  );

  // Juin d'abord : non. Le point dit lequel, et y mène.
  const chef = await chez(browser, 'chefcompta', '/comptabilite/mois?mois=2026-06');
  const avant = chef.locator('[data-point="PREVIOUS_MONTH_OPEN"]');
  await expect(avant).toContainText('À régler');
  await expect(chef.getByRole('button', { name: 'Fermer juin' })).toHaveCount(0);
  await avant.getByRole('link', { name: 'Fermer d’abord mai 2026' }).click();
  await fermer(chef, 'mai', 'RF-G24 ouverture seule');
  await attendreFait(chef, /Mai 2026 est fermé/);

  // Juin : les écritures de banque attendent encore le relevé, le chef l'écrit.
  await chef.goto(`${RH}/comptabilite/mois?mois=2026-06`);
  const banque = chef.locator('[data-point="BANK_ENTRY_NOT_CLEARED"]');
  await expect(banque).toContainText('À expliquer');
  await banque.locator('summary').click();
  await expect(banque.locator('li').filter({ hasText: 'RF-G24-Bailleur, RF-G24-VE-0801' })).toContainText(/600.000.F/);
  await chef.getByRole('button', { name: 'Fermer juin' }).click();
  await chef.getByRole('dialog', { name: 'Fermer ce mois' }).getByRole('button', { name: 'Fermer le mois' }).click();
  await attendreRefus(chef, /Expliquez les points qui restent/); // sans un mot, il ne se ferme pas
  await chef.reload();
  await fermer(chef, 'juin', 'RF-G24 relevé attendu de la banque');
  await attendreFait(chef, /Juin 2026 est fermé/);
  await expect(chef.locator('[data-mois="2026-06"]')).toContainText('Fermé');
  await expect(chef.locator('[data-qui-rouvre]')).toContainText('une autre personne que celle qui l’a fermé');

  // Plus rien n'y entre : ni une dépense, ni un paiement.
  await comptable.goto(`${RH}/comptabilite/depenses`);
  const charges = await solde('6055');
  await saisir(comptable, {
    fournisseur: 'RF-G24-Papeterie',
    objet: 'Fournitures de bureau',
    montant: '1000',
    jour: '2026-06-25',
    numero: 'RF-G24-P2',
  });
  await attendreRefus(comptable, /Juin 2026 est fermé : aucune écriture n'y entre plus/);
  expect(await solde('6055')).toBe(charges);

  // La direction le rouvre, avec un motif : c'est son seul geste ici.
  const direction = await chez(browser, 'direction', '/comptabilite/mois?mois=2026-06');
  await expect(direction.locator('[data-motif]')).toContainText('RF-G24 relevé attendu de la banque');
  await direction.getByRole('button', { name: 'Rouvrir juin' }).click();
  const tiroir = direction.getByRole('dialog', { name: 'Rouvrir ce mois' });
  await tiroir.getByRole('button', { name: 'Rouvrir le mois' }).click();
  await attendreRefus(direction, /Pourquoi le rouvrir/);
  await tiroir.getByLabel('Pourquoi le rouvrir').fill('RF-G24 une facture oubliée');
  await tiroir.getByRole('button', { name: 'Rouvrir le mois' }).click();
  await attendreFait(direction, /Juin 2026 est rouvert/);
  await expect(direction.locator('[data-motif]')).toContainText('Rouvert par Rf-g Direction');
});
async function fermer(page: Page, mois: string, motif: string): Promise<void> {
  await page.getByRole('button', { name: `Fermer ${mois}` }).click();
  const tiroir = page.getByRole('dialog', { name: 'Fermer ce mois' });
  await tiroir.getByLabel('Expliquez les points qui restent').fill(motif);
  await tiroir.getByRole('button', { name: 'Fermer le mois' }).click();
}

test('[C03] la dernière dépense du mois se paie en espèces', async ({ browser }) => {
  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  const caisse = await solde('5711');
  await payer(chef, { fournisseur: 'RF-G24-Papeterie', moyen: 'En espèces', jour: '2026-06-21' });
  await attendreFait(chef, /Dépense payée : 42.500.F/);
  expect(await solde('5711')).toBe(caisse - 42_500); // E8
  // Charges du mois, sans les frais de banque : 600 000 + 85 400 + 42 500 = 727 900. Tout est payé.
  expect(await soldes('6222', '6052', '6055', '4011')).toEqual({
    '6222': 600_000,
    '6052': 85_400,
    '6055': 42_500,
    '4011': 0,
  });
});

const PAGES: Record<string, RegExp> = {
  '/comptabilite': /Dépenses à payer/,
  '/comptabilite/depenses': /Une personne de la comptabilité saisit la facture/,
  '/comptabilite/depenses?vue=payees': /RF-G24-Bailleur/,
  '/comptabilite/mois?mois=2026-06': /Juin 2026/,
};
const GESTES = ['enter_expense', 'pay_expense', 'drop_expense', 'undo_payment', 'return_payment', 'add_supplier'];
const CORPS = {
  supplier: 'RF-G24-Bailleur', object: 'loyer', amount: 1, date: '2026-06-05', content: PDF.toString('base64'), expense_name: 'x', due: 1, way: 'virement',
  account: 'x', reason: 'x', payment: 'x', reference: 'x', name: 'RF-G24-Intrus',
}; // prettier-ignore

test('la direction ouvre chaque page de la comptabilité et n’écrit rien ; la RH et la paie reçoivent un refus du serveur', async ({
  browser,
}) => {
  const direction = await chez(browser, 'direction', '/comptabilite');
  for (const [adresse, lu] of Object.entries(PAGES)) {
    await direction.goto(RH + adresse);
    await expect(direction.locator('main'), adresse).toContainText(lu);
    // Aucun bouton qui écrit ; rouvrir un mois est à elle, et juin est ouvert.
    await expect(direction.locator('main [data-ouvre], [data-envoyer]'), adresse).toHaveCount(0);
  }
  for (const compte of ['direction', 'rh', 'paie', 'gestrh', 'salarie'] as const) {
    const session = await Base.ouvrir(compte);
    for (const geste of GESTES)
      expect(await session.essayer(`${API}.expense_desk.${geste}`, CORPS), `${compte} ${geste}`).toBe(403);
    if (compte !== 'direction') {
      for (const lecture of ['expense_desk.read_expenses', 'compta_lecture.read_today', 'compta_lecture.read_years'])
        expect(await session.essayerLire(`${API}.${lecture}`), `${compte} ${lecture}`).toBe(403);
    }
    await session.fermer();
  }
  for (const compte of ['rh', 'paie'] as const) {
    const page = await chez(browser, compte, '/comptabilite');
    for (const adresse of Object.keys(PAGES)) {
      await page.goto(RH + adresse);
      expect(new URL(page.url()).pathname, `${compte} ${adresse}`).toBe('/acces-refuse');
    }
    expect(
      (await demander(page, '/api/comptabilite/geste', { geste: 'fermer_mois', mois: '2026-06', lu: 'x' })).status,
    ).toBe(403);
    expect((await demander(page, '/api/comptabilite/piece?depense=x')).status).toBe(403);
  }
});
