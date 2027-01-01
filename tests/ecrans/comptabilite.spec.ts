/* La comptabilité à l'écran : un mois passé par deux personnes. Les montants sont comptés à la main dans le corpus,
   gestion/G24/MOIS-FICTIF.md ; chaque essai les écrit, avec leur calcul. Données : banc/comptabilite.py, juin 2026, « RF-G24- ».
   Les parcours se suivent, comme un mois : ils partent de données neuves. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { adresse, attendreRefus, Base, choisirCaisse, ouvrir, PDF, RH } from './outils';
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
  if (r.moyen === 'En espèces') await choisirCaisse(tiroir);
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
  // E2 : la charge au débit, la dette au crédit. La banque n'a pas bougé : 1 500 000 reçus le 3, 50 000 retirés le 18.
  expect(await soldes('6222', '4011', '5211')).toEqual({ '6222': 600_000, '4011': -600_000, '5211': 1_450_000 });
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
  // E3 : la dette est éteinte. Banque : 1 450 000 − 600 000 = 850 000.
  expect(await soldes('6222', '4011', '5211')).toEqual({ '6222': 600_000, '4011': 0, '5211': 850_000 });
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
  expect(await solde('5211')).toBe(850_000);

  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  await payer(chef, {
    fournisseur: 'RF-G24-Électricité',
    moyen: 'Par chèque',
    jour: '2026-06-12',
    reference: 'RF-G24-0000321',
  });
  await attendreFait(chef, /85.400.F/);
  expect(await soldes('4011', '5211')).toEqual({ '4011': 0, '5211': 764_600 }); // E5 : 850 000 − 85 400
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
  expect(await soldes('4011', '5211')).toEqual({ '4011': -42_500, '5211': 764_600 });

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
  expect(await soldes('4011', '5211')).toEqual({ '4011': 0, '5211': 722_100 }); // 764 600 − 42 500
  // La banque rend le virement deux jours après : l'argent rentre, la dépense est de nouveau à payer.
  // Qui écrit le retour ne paie plus la dépense : celle qui l'a saisie l'écrit, et le chef la paiera de nouveau.
  await comptable.goto(`${RH}/comptabilite/depenses?vue=payees`);
  await defaire(comptable, 'Il est revenu', 'RF-G24 compte clos', ['2026-06-22', 'RF-G24-RET-1']);
  await attendreFait(comptable, /Retour écrit au 22\/06\/2026 : 42.500.F/);
  expect(await soldes('4011', '5211')).toEqual({ '4011': -42_500, '5211': 764_600 });
  await chef.goto(`${RH}/comptabilite/depenses`);
  await expect(
    depense(chef, 'RF-G24-Papeterie').locator('[data-paiement]').filter({ hasText: 'Virement' }),
  ).toContainText('revenu le 22/06/2026 : RF-G24 compte clos');
});

test('[C10] un mois se ferme dans l’ordre, par le chef comptable, et une autre personne le rouvre avec un motif', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', '/comptabilite');
  // L'accueil dit ce qui attend : la papeterie, 42 500 F, avec ce que d'autres parcours ont laissé ; et mai 2026 avant tous les autres.
  const autres = await base.liste(
    'Purchase Invoice',
    { docstatus: 1, outstanding_amount: ['>', 0], supplier: ['not like', 'RF-G24-%'] },
    ['outstanding_amount', 'owner'],
  );
  const attendu = 42_500 + autres.reduce((somme, f) => somme + f.outstanding_amount, 0);
  const saisies = 1 + autres.filter((f) => f.owner === adresse('compta')).length;
  expect(nombre(await comptable.locator('[data-attente="depenses"] .grand').textContent())).toBe(attendu);
  await expect(comptable.locator('[data-attente="depenses"]')).toContainText(
    `Vous en avez saisi ${saisies} : une autre personne les paie.`,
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
  expect(await points(chef)).toEqual([]); // un solde d'ouverture n'est pas une écriture de banque : rien à expliquer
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
/** Ce que le mois demande. Les contrats qu'un autre parcours laisse actifs, sans paie, ne sont pas de ce mois fictif. */
const points = async (page: Page) => {
  const lus = await page.locator('[data-point]').evaluateAll((l) => l.map((x) => x.getAttribute('data-point')));
  return lus.filter((code) => code !== 'NO_PAYROLL');
};
async function fermer(page: Page, mois: string, motif: string): Promise<void> {
  await page.getByRole('button', { name: `Fermer ${mois}` }).click();
  const tiroir = page.getByRole('dialog', { name: 'Fermer ce mois' });
  const pourquoi = tiroir.getByLabel('Expliquez les points qui restent');
  if (await pourquoi.isVisible()) await pourquoi.fill(motif); // un mois sans rien à expliquer ne demande rien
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

// ------------------------------------------------------------------ la banque

/** Le relevé de juin, comme la banque le donne : neuf lignes, dont un solde. */
const RELEVE = `Date;Libellé;Référence;Débit;Crédit
01/06/2026;SOLDE INITIAL;;;4 000 000
03/06/2026;VIR RECU SCOLARITES;RF-G24-VR-0301;;1 500 000
08/06/2026;VIR EMIS LOYER;RF-G24-VE-0801;600 000;
15/06/2026;CHEQUE 0000321;RF-G24-0000321;85 400;
18/06/2026;RETRAIT GUICHET;RF-G24-RG-1802;50 000;
20/06/2026;VIR EMIS PAPETERIE;RF-G24-VE-2001;42 500;
22/06/2026;VIR REJETE;RF-G24-RET-1;;42 500
27/06/2026;VIR RECU 4471;RF-G24-VR-4471;;120 000
30/06/2026;FRAIS TENUE DE CPTE;RF-G24-FT-3001;3 540;
`;
const ligneBanque = (page: Page, reference: string) => page.locator(`[data-ligne="RF-G24-${reference}"]`);
async function lireReleve(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Lire un relevé' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Lire un relevé' });
  await tiroir
    .getByLabel('Le relevé')
    .setInputFiles({ name: 'releve-juin.csv', mimeType: 'text/csv', buffer: Buffer.from(RELEVE) });
  await expect(tiroir.getByRole('button', { name: 'Enregistrer ces lignes' })).toBeHidden(); // rien ne s'écrit sans avoir vu
  await tiroir.getByRole('button', { name: 'Voir ce qu’il contient' }).click();
  return tiroir;
}
/** La page propose une écriture ; la personne dit que c'est elle. */
async function rapprocher(page: Page, reference: string, montant: RegExp): Promise<void> {
  const ligne = ligneBanque(page, reference);
  await expect(ligne.locator('[data-proposition]')).toHaveCount(1);
  await expect(ligne.locator('[data-proposition]')).toContainText('Même numéro');
  await ligne.getByRole('button', { name: /^C’est elle/ }).click();
  await page
    .getByRole('dialog', { name: 'Rapprocher cette ligne' })
    .getByRole('button', { name: 'C’est bien elle' })
    .click();
  await expect(ligne).toHaveCount(0);
  await attendreFait(page, montant);
}
/** La banque et nous, au dernier jour lu. */
const lesDeuxSoldes = async (page: Page) => {
  const [nous, releve] = await Promise.all(
    ['nos-comptes', 'releve'].map((q) => page.locator(`[data-${q}]`).textContent()),
  );
  return [nombre(nous), nombre(releve)];
};

test('[C04] le relevé de juin se lit une fois, et chaque ligne se rapproche de son écriture', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await chez(browser, 'compta', '/comptabilite/banque');
  const lues = () => base.liste('Bank Transaction', { reference_number: ['like', 'RF-G24-%'] }, ['name', 'status']);
  let tiroir = await lireReleve(page);
  // Reçus : 1 500 000 + 42 500 + 120 000 = 1 662 500. Sortis : 600 000 + 85 400 + 50 000 + 42 500 + 3 540 = 781 440.
  await expect(tiroir.locator('[data-apercu]')).toContainText(
    /8 lignes à enregistrer : 1.662.500.F reçus, 781.440.F sortis/,
  );
  await expect(tiroir.locator('[data-apercu]')).toContainText('1 ligne laissée de côté'); // le solde
  expect(await lues()).toHaveLength(0);
  await tiroir.getByRole('button', { name: 'Enregistrer ces lignes' }).click();
  await attendreFait(page, /8 lignes lues/);
  expect(await lues()).toHaveLength(8);
  // Le même fichier, une seconde fois : la page le dit, et n'offre rien à enregistrer.
  tiroir = await lireReleve(page);
  await expect(tiroir.locator('[data-apercu]')).toContainText('Toutes ces lignes sont déjà lues');
  await expect(tiroir.getByRole('button', { name: 'Enregistrer ces lignes' })).toBeHidden();
  await page.reload();

  // Nos comptes : 4 000 000 + 764 600 = 4 764 600, sans les frais ni l'inconnu. Le relevé : 4 000 000 + 1 662 500 − 781 440 = 4 881 060.
  expect(await lesDeuxSoldes(page)).toEqual([4_764_600, 4_881_060]);
  await expect(page.locator('[data-ligne]')).toHaveCount(8);
  await rapprocher(page, 'VR-0301', /1.500.000.F/);
  await rapprocher(page, '0000321', /85.400.F/);
  await rapprocher(page, 'RG-1802', /50.000.F/);

  // Le loyer : elle le choisit elle-même. Elle se trompe d'abord d'écriture, la page donne les deux montants, et rien n'est rapproché.
  await ligneBanque(page, 'VE-0801')
    .getByRole('button', { name: /^Choisir dans nos écritures/ })
    .click();
  tiroir = page.getByRole('dialog', { name: 'Rapprocher cette ligne' });
  await expect(tiroir.getByRole('checkbox', { name: /E1 Scolarités/ })).toHaveCount(0); // de l'argent reçu n'explique pas une sortie
  const nos = tiroir.getByRole('checkbox', { name: /RF-G24-/ });
  await expect(nos).toHaveCount(2); // le loyer et la papeterie ; les autres sont déjà rapprochées
  await tiroir.getByRole('checkbox', { name: /RF-G24-Papeterie/ }).check();
  await tiroir.getByRole('button', { name: 'C’est bien elle' }).click();
  await attendreRefus(page, /La ligne porte 600.000 F, et ce que vous avez choisi 42.500 F/);
  const quandMeme = tiroir.getByRole('checkbox', { name: /les montants diffèrent/ });
  await expect(quandMeme).toBeVisible();
  await tiroir.getByRole('checkbox', { name: /RF-G24-Papeterie/ }).uncheck();
  await expect(quandMeme).toBeHidden(); // une autre écriture : ce qui se confirmait ne vaut plus
  // Elle la cherche par son montant, comme on l'écrit.
  await tiroir.getByLabel('Chercher dans nos écritures').fill('700 000');
  await expect(tiroir).toContainText('Aucune écriture ne correspond');
  await tiroir.getByLabel('Chercher dans nos écritures').fill('600 000');
  await expect(nos).toHaveCount(1);
  await tiroir.getByRole('checkbox', { name: /RF-G24-Bailleur/ }).check();
  await tiroir.getByRole('button', { name: 'C’est bien elle' }).click();
  await expect(ligneBanque(page, 'VE-0801')).toHaveCount(0);
  await attendreFait(page, /600.000.F/);
  await rapprocher(page, 'VE-2001', /42.500.F/);
  await rapprocher(page, 'RET-1', /42.500.F/);
  // L'argent n'a pas bougé : rapprocher n'écrit rien aux comptes. Le relevé non plus.
  expect(await soldes('5211', '5711')).toEqual({ '5211': 764_600, '5711': 7_500 }); // caisse : 50 000 − 42 500
  expect(await lesDeuxSoldes(page)).toEqual([4_764_600, 4_881_060]);

  // Elle s'est trompée de retrait : elle sépare, avec son motif, puis rapproche de nouveau.
  await page.goto(`${RH}/comptabilite/banque?vue=expliquees`);
  await ligneBanque(page, 'RG-1802')
    .getByRole('button', { name: /^Ce n’était pas cela/ })
    .click();
  const separer = page.getByRole('dialog', { name: 'Séparer cette ligne de nos écritures' });
  await separer.getByLabel('Pourquoi').fill('RF-G24 un autre retrait');
  await separer.getByRole('button', { name: 'Séparer' }).click();
  await attendreFait(page, /de nouveau à expliquer : 50.000.F/);
  await page.goto(`${RH}/comptabilite/banque`);
  await rapprocher(page, 'RG-1802', /50.000.F/);
  await expect(page.locator('[data-ligne]')).toHaveCount(2); // les frais, et l'inconnu
});

test('[C04] des frais que nous n’avions pas écrits : la comptable les explique, une autre personne valide', async ({
  browser,
}) => {
  const page = await chez(browser, 'compta', '/comptabilite/banque');
  const frais = ligneBanque(page, 'FT-3001');
  await expect(frais).toContainText('Aucune de nos écritures ne lui ressemble');
  await frais.getByRole('button', { name: /l’expliquer/ }).click();
  const tiroir = page.getByRole('dialog', { name: 'Expliquer cette ligne' });
  await tiroir.getByRole('radio', { name: /^Frais et commissions/ }).check();
  await tiroir.getByLabel('Précision').fill('RF-G24 tenue de compte de juin');
  await tiroir.getByRole('button', { name: 'Écrire l’explication' }).click();
  await attendreFait(page, /Explication écrite : 3.540.F/);
  await expect(page.locator('[data-suite]')).toContainText(/Peuvent la valider : .*Chef comptable/);
  expect(await soldes('6318', '5211')).toEqual({ '6318': 0, '5211': 764_600 }); // rien n'est passé
  await expect(frais.locator('[data-attente]')).toContainText(/En face : 6318 /);
  await expect(frais.getByRole('button', { name: /^Valider/ })).toHaveCount(0);
  // Ni par un appel direct : qui explique ne valide pas.
  const [{ name: ligne }] = await base.liste('Bank Transaction', { reference_number: 'RF-G24-FT-3001' });
  const [{ modified }] = await base.liste('Journal Entry', { bill_no: ligne, docstatus: 0 }, ['name', 'modified']);
  expect(
    await base.essayer(`${API}.bank_matching.validate_explanation`, { line: ligne, due: 3540, read: modified }),
  ).toBe(403);

  // Le mois qui l'attend le dit, et y mène : ce brouillon ne se finit pas ailleurs.
  const chef = await chez(browser, 'chefcompta', '/comptabilite/mois?mois=2026-06');
  await chef
    .locator('[data-point="DRAFT"]')
    .getByRole('link', { name: /explications de banque attendent/ })
    .click();
  await expect(ligneBanque(chef, 'FT-3001').getByRole('button', { name: /^Valider/ })).toBeVisible();
  await chef.goto(`${RH}/comptabilite`);
  await expect(chef.locator('[data-attente="banque"]')).toContainText('1 est expliquée et attend une autre personne');
  await chef.locator('[data-attente="banque"]').getByRole('link').click();
  await ligneBanque(chef, 'FT-3001')
    .getByRole('button', { name: /^Valider/ })
    .click();
  const valider = chef.getByRole('dialog', { name: 'Valider cette explication' });
  await expect(valider).toContainText(/3.540.F.*RF-G24 tenue de compte de juin.*En face : 6318 /);
  await valider.getByRole('checkbox', { name: /J’ai vu cette ligne/ }).check();
  await valider.getByRole('button', { name: 'Valider', exact: true }).click();
  await attendreFait(chef, /Explication validée : 3.540.F/);
  expect(await soldes('6318', '5211')).toEqual({ '6318': 3_540, '5211': 761_060 }); // E9 : 764 600 − 3 540

  // Il reste une ligne, et l'écart entre la banque et nous est son montant : 4 881 060 − 4 761 060 = 120 000.
  expect(await lesDeuxSoldes(chef)).toEqual([4_761_060, 4_881_060]);
  await expect(chef.locator('[data-ligne]')).toHaveCount(1);
  await expect(ligneBanque(chef, 'VR-4471')).toContainText(/Reçu\s*120.000.F/);
  await chef.goto(`${RH}/comptabilite/banque?vue=pas-encore-vues`);
  await expect(chef.locator('[data-ecriture^="RF-G24-"]')).toHaveCount(0);
});

// ------------------------------------------------------------------ lire

/** La période se choisit à l'écran : l'exercice, puis juin. */
async function lireJuin(page: Page, unJour = false): Promise<void> {
  const periode = page.getByRole('search', { name: 'La période' });
  await periode.getByLabel('Exercice').selectOption('2025-2026');
  if (!unJour) await periode.getByLabel('Du', { exact: true }).fill('2026-06-01');
  await periode.getByLabel(unJour ? 'Le' : 'Au', { exact: true }).fill('2026-06-30');
  await periode.getByRole('button', { name: 'Lire' }).click();
  await expect(page.locator('main')).toContainText('30/06/2026');
}
/** Les montants d'une ligne de tableau, une case vide valant zéro. */
const cases = async (ligne: Locator, depuis: number) =>
  (await ligne.locator('td, th').allTextContents()).slice(depuis).map((t) => nombre(t));
const total = (page: Page, nom: string) => page.locator('[data-etat-lu] tr.total').filter({ hasText: nom });
/** Les montants que rend le rapport du bureau, lancé comme le bureau le lance, à côté de ceux de la page. */
async function commeAuBureau(page: Page, rapport: string): Promise<void> {
  const [{ name: societe }] = await base.liste('Company', { name: 'Universite LaNEM' });
  const { columns, result } = await base.appeler('frappe.desk.query_report.run', {
    report_name: rapport,
    filters: JSON.stringify({ company: societe, from_date: '2026-06-01', to_date: '2026-06-30' }),
    ignore_prepared_report: true,
  });
  const montants = columns.filter((c: any) => c.fieldtype === 'Currency').map((c: any) => c.fieldname);
  const attendus = result.flatMap((l: any) => montants.map((m: string) => l[m])).filter(Boolean);
  const lus = (await page.locator('[data-etat-lu] tbody .em-cell-num').allTextContents()).map(nombre).filter(Boolean);
  expect(attendus.length).toBeGreaterThan(2);
  expect(lus).toEqual(attendus);
}

test('[C01] le plan comptable se cherche par un mot ou un numéro, et mène au compte', async ({ browser }) => {
  const page = await chez(browser, 'compta', '/comptabilite/plan');
  const chercher = async (quoi: string) => {
    await page.getByLabel(/ou un mot du nom/).fill(quoi);
    await page.getByRole('button', { name: 'Chercher' }).click();
  };
  await chercher('banques en monnaie');
  await expect(page.locator('[data-compte]')).toHaveCount(1);
  await expect(page.locator('[data-compte="5211"]')).toContainText('A des écritures');
  await chercher('zzz');
  await expect(page.locator('main')).toContainText('Aucun compte ne correspond');
  await chercher('622');
  await expect(page.locator('[data-compte="6222"]')).toContainText('Locations de bâtiments');
  await expect(page.locator('[data-compte="5211"]')).toHaveCount(0);
  await page.locator('[data-compte="6222"]').getByRole('link').click();
  await lireJuin(page);
  // Le loyer de juin, et rien d'autre : 600 000.
  await expect(page.locator('[data-livre="6222"] [data-ecriture]')).toHaveCount(1);
  await expect(page.locator('[data-somme="fin"]')).toHaveText(/600.000.F/);
});

test('[C06] la balance et le grand livre retrouvent les écritures du mois, au franc', async ({ browser }) => {
  const page = await chez(browser, 'compta', '/comptabilite/etats?etat=balance');
  await lireJuin(page);
  await expect(page.locator('[data-juste="true"]')).toHaveText(/Tombe juste/);
  const lignes = Object.fromEntries(
    await Promise.all(
      (await page.locator('tr[data-compte]').all()).map(async (l) => [await l.getAttribute('data-compte'), await cases(l, 2)]),
    ),
  ); // prettier-ignore
  // Ouverture D, C ; juin D, C ; solde D, C. Fournisseurs : 600 000 + 85 400 + 42 500, et 42 500 payés, rendus, payés de nouveau.
  expect(lignes).toEqual({
    '1013': [0, 4_020_000, 0, 0, 0, 4_020_000],
    '4011': [0, 0, 770_400, 770_400, 0, 0],
    '5211': [4_000_000, 0, 1_542_500, 781_440, 4_761_060, 0],
    '5711': [20_000, 0, 50_000, 42_500, 27_500, 0],
    '6052': [0, 0, 85_400, 0, 85_400, 0],
    '6055': [0, 0, 42_500, 0, 42_500, 0],
    '6222': [0, 0, 600_000, 0, 600_000, 0],
    '6318': [0, 0, 3_540, 0, 3_540, 0],
    '7066': [0, 0, 0, 1_500_000, 0, 1_500_000],
  });
  // 1 542 500 + 50 000 + 770 400 + 731 440 de charges = 3 094 340, des deux côtés. Soldes : 4 761 060 + 27 500 + 731 440 = 5 520 000.
  expect(await cases(total(page, 'Total général'), 2)).toEqual([
    4_020_000, 4_020_000, 3_094_340, 3_094_340, 5_520_000, 5_520_000,
  ]);
  await commeAuBureau(page, 'Balance SYSCOHADA');

  // Du compte à ses écritures : le loyer payé le 8 y est, avec sa référence.
  await page.locator('tr[data-compte="5211"]').getByRole('link').click();
  const livre = page.locator('[data-livre="5211"]');
  for (const [
    quoi,
    combien,
  ] of [['debut', 4_000_000], ['debit', 1_542_500], ['credit', 781_440], ['fin', 4_761_060]] as const) // prettier-ignore
    expect(nombre(await livre.locator(`[data-somme="${quoi}"]`).textContent()), quoi).toBe(combien);
  const loyer = livre.locator('[data-ecriture]').filter({ hasText: 'RF-G24-VE-0801' });
  await expect(loyer).toContainText('08/06/2026');
  expect(await cases(loyer, 3)).toEqual([0, 600_000, 4_900_000]); // 4 000 000 + 1 500 000 − 600 000
});

test('[C07] le résultat, les soldes et le bilan de juin sont ceux que l’on compte à la main', async ({ browser }) => {
  const page = await chez(browser, 'direction', '/comptabilite/etats?etat=resultat');
  await lireJuin(page);
  const montant = async (nom: string) => (await cases(total(page, nom), 2)).at(-1);
  // Valeur ajoutée : 1 500 000 − (600 000 + 85 400 + 42 500 + 3 540) = 768 560. Ni salaire, ni impôt : le résultat est le même.
  expect(await montant('Valeur ajoutée')).toBe(768_560);
  expect(await montant('Résultat net')).toBe(768_560);
  await expect(page.locator('[data-juste="true"]')).toBeVisible();
  await commeAuBureau(page, 'Resultat et soldes');

  await page.getByRole('navigation', { name: 'Que lire' }).getByRole('link', { name: 'Bilan' }).click();
  await lireJuin(page, true);
  // Actif : 4 761 060 en banque + 27 500 en caisse. Passif : 4 020 000 de fonds + 768 560 de résultat.
  expect(await cases(page.locator('tr[data-compte="5211"]'), 2)).toEqual([4_761_060]);
  expect(await cases(page.locator('tr[data-compte="5711"]'), 2)).toEqual([27_500]);
  expect(await cases(page.locator('[data-etat-lu] tr').filter({ hasText: "Résultat de l'exercice" }), 2)).toEqual([768_560]); // prettier-ignore
  expect(await cases(total(page, "Total de l'actif"), 2)).toEqual([4_788_560]);
  expect(await cases(total(page, 'Total du passif'), 2)).toEqual([4_788_560]);
  await expect(page.locator('[data-juste="true"]')).toBeVisible();
  await commeAuBureau(page, 'Bilan SYSCOHADA');
});

test('[C08] les écritures de juin se prennent en un fichier : le loyer y est, et le débit égale le crédit', async ({
  browser,
}) => {
  const page = await chez(browser, 'compta', '/comptabilite/etats?etat=ecritures');
  await lireJuin(page);
  const vue = page.locator('[data-etat-lu="ecritures"]');
  await expect(vue.getByRole('heading')).toHaveText('22 lignes d’écriture'); // onze écritures, deux lignes chacune
  await expect(vue.locator('dd')).toHaveText([/^\s*3.094.340.F\s*$/, /^\s*3.094.340.F\s*$/]);

  const prendre = async (geste: () => Promise<void>) => {
    const [fichier] = await Promise.all([page.waitForEvent('download'), geste()]);
    return { nom: fichier.suggestedFilename(), contenu: await readFile(await fichier.path()) };
  };
  const texte = await prendre(() => page.getByRole('link', { name: 'Prendre le fichier texte' }).click());
  const [entetes, ...lignes] = texte.contenu
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(/[\t|]/));
  expect(entetes).toHaveLength(18);
  expect(lignes).toHaveLength(22);
  const colonne = (nom: string) => entetes.indexOf(nom);
  const somme = (nom: string) => lignes.reduce((n, l) => n + Number(l[colonne(nom)].replace(',', '.')), 0);
  expect([somme('Debit'), somme('Credit')]).toEqual([3_094_340, 3_094_340]);
  const loyer = lignes.find((l) => l[colonne('CompteNum')] === '6222')!;
  expect([loyer[colonne('EcritureDate')], Number(loyer[colonne('Debit')].replace(',', '.'))]).toEqual([
    '20260605',
    600_000,
  ]);
  const tableur = await prendre(() => page.getByRole('button', { name: 'Ouvrir dans un tableur' }).click());
  expect(tableur.nom).toMatch(/\.xlsx$/);
  expect(tableur.contenu.subarray(0, 2).toString()).toBe('PK');
});

test('[C09] l’impôt s’estime sur le résultat lu, et les échéances ont leur date', async ({ browser }) => {
  const page = await chez(browser, 'chefcompta', '/comptabilite/etats?etat=impot');
  await lireJuin(page);
  const montant = async (nom: string | RegExp) =>
    (await cases(page.locator('[data-etat-lu] tr').filter({ hasText: nom }), 1))[0];
  expect(await montant('Résultat comptable de la période')).toBe(768_560);
  expect(await montant('Impôt au taux de 25 %')).toBe(192_140); // le quart de 768 560
  await expect(page.locator('main')).toContainText("l'impôt est une estimation, il n'est pas dû");
  await commeAuBureau(page, 'Impot sur les societes');

  await page.goto(`${RH}/comptabilite/echeances?annee=2026`);
  // L'impôt sur les salaires se verse le 10 de chaque mois : douze dates dans l'année.
  const salaires = page.locator('[data-echeance]').filter({ hasText: 'ITS sur salaires' });
  await expect(salaires).toHaveCount(12);
  await expect(salaires.nth(5)).toContainText('mercredi 10/06/2026');
});

test('[C10] juin se ferme avec deux points, dits en clair ; l’inconnu s’explique plus tard sans toucher à juin', async ({
  browser,
}) => {
  const chef = await chez(browser, 'chefcompta', '/comptabilite/mois?mois=2026-06');
  expect(await points(chef)).toEqual(['STATEMENT_LINE_UNEXPLAINED', 'PAYMENT_CANCELLED']);
  const inconnue = chef.locator('[data-point="STATEMENT_LINE_UNEXPLAINED"]');
  await inconnue.locator('summary').click();
  await expect(inconnue.locator('li')).toHaveCount(1);
  await expect(inconnue.locator('li')).toContainText(/VIR RECU 4471.*120.000.F/);
  // Le chèque de 20 000 F dit « jamais parti » : le mois demande où est l'argent, et nomme qui l'a dit.
  const parti = chef.locator('[data-point="PAYMENT_CANCELLED"]');
  await parti.locator('summary').click();
  await expect(parti.locator('li')).toHaveCount(1);
  await expect(parti.locator('li')).toContainText(/RF-G24-0000322.*Rf-g Chef comptable.*20.000.F/);
  await fermer(chef, 'juin', 'RF-G24 virement 4471 : question posée à la banque');
  await attendreFait(chef, /Juin 2026 est fermé/);

  // La banque ne sait pas encore de qui il vient : l'argent s'écrit à part, au jour d'aujourd'hui. Juin est fermé, il ne bouge pas.
  const page = await chez(browser, 'compta', '/comptabilite/banque');
  await ligneBanque(page, 'VR-4471')
    .getByRole('button', { name: /l’expliquer/ })
    .click();
  const tiroir = page.getByRole('dialog', { name: 'Expliquer cette ligne' });
  await tiroir.locator('input[name="objet"][value="inconnu"]').check();
  await tiroir.getByRole('button', { name: 'Écrire l’explication' }).click();
  await attendreFait(page, /Ligne expliquée : 120.000.F/);
  await expect(page.locator('[data-ligne]')).toHaveCount(0);
  expect(await soldes('5211', '7066', '4712')).toEqual({ '5211': 761_060, '7066': -1_500_000, '4712': 0 }); // juin
  // Au 30 juin : nos comptes n'ont pas ces 120 000, et la page le dit. 4 761 060 + 120 000 = 4 881 060.
  expect(await lesDeuxSoldes(page)).toEqual([4_761_060, 4_881_060]);
  await expect(page.locator('[data-solde]')).toContainText(/écrit chez nous à une date d’après\s*\+ 120.000.F/);

  // C'était un étudiant : elle reprend l'explication, la ligne revient.
  await page.goto(`${RH}/comptabilite/banque?vue=expliquees`);
  await ligneBanque(page, 'VR-4471')
    .getByRole('button', { name: /^On sait de qui/ })
    .click();
  await direDeQui(page, 'RF-G24 un étudiant l’a réclamé');
  await attendreFait(page, /de nouveau à expliquer : 120.000.F/);
  await page.goto(`${RH}/comptabilite/banque`);
  await expect(ligneBanque(page, 'VR-4471')).toHaveCount(1);
});
async function direDeQui(page: Page, motif: string): Promise<void> {
  const tiroir = page.getByRole('dialog', { name: 'Défaire cette explication' });
  await expect(tiroir).toContainText('On sait de qui vient cet argent');
  await tiroir.getByLabel('Pourquoi').fill(motif);
  await tiroir.getByRole('button', { name: 'Défaire' }).click();
}

test('[C10] on sait de qui, et juin est déjà fermé : une écriture inverse aujourd’hui, à deux ; juin ne bouge pas', async ({
  browser,
}) => {
  // Juin rouvert, l'argent s'écrit à part au 27 juin, et juin se ferme : c'est l'ordre d'un mois ordinaire.
  const direction = await chez(browser, 'direction', '/comptabilite/mois?mois=2026-06');
  await direction.getByRole('button', { name: 'Rouvrir juin' }).click();
  const rouvrir = direction.getByRole('dialog', { name: 'Rouvrir ce mois' });
  await rouvrir.getByLabel('Pourquoi le rouvrir').fill('RF-G24 le virement 4471 est de juin');
  await rouvrir.getByRole('button', { name: 'Rouvrir le mois' }).click();
  await attendreFait(direction, /Juin 2026 est rouvert/);
  const page = await chez(browser, 'compta', '/comptabilite/banque');
  await ligneBanque(page, 'VR-4471')
    .getByRole('button', { name: /l’expliquer/ })
    .click();
  const tiroir = page.getByRole('dialog', { name: 'Expliquer cette ligne' });
  await tiroir.locator('input[name="objet"][value="inconnu"]').check();
  await tiroir.getByRole('button', { name: 'Écrire l’explication' }).click();
  await attendreFait(page, /Ligne expliquée : 120.000.F, au 27\/06\/2026/);
  const chef = await chez(browser, 'chefcompta', '/comptabilite/mois?mois=2026-06');
  expect(await points(chef)).toEqual(['PAYMENT_CANCELLED']); // plus rien à expliquer à la banque
  await fermer(chef, 'juin', 'RF-G24 chèque resté au tiroir');
  await attendreFait(chef, /Juin 2026 est fermé/);
  const juin = { '5211': 881_060, '4712': -120_000 }; // 761 060 + 120 000
  expect(await soldes('5211', '4712')).toEqual(juin);

  await page.goto(`${RH}/comptabilite/banque?vue=expliquees`);
  const ligne = ligneBanque(page, 'VR-4471');
  await ligne.getByRole('button', { name: /^On sait de qui/ }).click();
  await direDeQui(page, 'RF-G24 un étudiant l’a réclamé');
  await attendreFait(page, /Écriture inverse préparée/);
  await expect(page.locator('[data-suite]')).toContainText(/Peuvent la valider : .*Chef comptable/);
  await expect(ligne.locator('[data-attente]')).toContainText(/À défaire : attend une autre personne.*En face : 4712 /);
  await expect(ligne.getByRole('button', { name: /^Valider/ })).toHaveCount(0);

  // L'accueil le dit à l'autre personne, et la mène à la ligne.
  await chef.goto(`${RH}/comptabilite`);
  await chef.getByRole('link', { name: '1 explication à défaire' }).click();
  await ligneBanque(chef, 'VR-4471')
    .getByRole('button', { name: /^Valider/ })
    .click();
  const valider = chef.getByRole('dialog', { name: 'Valider cette explication' });
  await valider.getByRole('checkbox', { name: /J’ai vu cette ligne/ }).check();
  await valider.getByRole('button', { name: 'Valider', exact: true }).click();
  await attendreFait(chef, /de nouveau à expliquer : 120.000.F/);
  expect(await soldes('5211', '4712')).toEqual(juin); // juin est fermé : il n'a pas bougé
  expect(await solde('4712', '2026-06-01', '2099-12-31')).toBe(0); // et plus rien n'attend
  await chef.goto(`${RH}/comptabilite/banque`);
  await expect(ligneBanque(chef, 'VR-4471')).toHaveCount(1);
  // Le relevé de juin porte toujours la même somme : nos comptes ont ces 120 000, la banque aussi, et on ne sait plus par quoi.
  expect(await lesDeuxSoldes(chef)).toEqual([4_881_060, 4_881_060]);
});

test('[C04] ce que nous avons déjà se dit avant : une dépense prélevée par la banque, un paiement dit « jamais parti »', async ({
  browser,
}) => {
  const juillet = async (numero: string) => solde(numero, '2026-07-01', '2026-07-31');
  const comptable = await chez(browser, 'compta', '/comptabilite/depenses');
  await saisir(comptable, {
    fournisseur: 'RF-G24-Électricité', objet: 'Électricité', montant: '7000', jour: '2026-07-01', numero: 'RF-G24-E7',
  }); // prettier-ignore
  await attendreFait(comptable, /7.000.F/);
  await saisir(comptable, {
    fournisseur: 'RF-G24-Papeterie', objet: 'Fournitures de bureau', montant: '8000', jour: '2026-07-01', numero: 'RF-G24-P7',
  }); // prettier-ignore
  await attendreFait(comptable, /8.000.F/);
  const chef = await chez(browser, 'chefcompta', '/comptabilite/depenses');
  await payer(chef, {
    fournisseur: 'RF-G24-Papeterie', moyen: 'Par virement', jour: '2026-07-02', reference: 'RF-G24-VE-0702',
  }); // prettier-ignore
  await attendreFait(chef, /8.000.F/);

  // La banque a prélevé l'électricité, et montre le virement sous un autre numéro.
  const [{ name: banque }] = await base.liste('Bank Account', { is_company_account: 1, account: ['like', '5211%'] });
  const content = Buffer.from(
    'Date;Libellé;Référence;Débit;Crédit\n03/07/2026;PRLV ENERGIE;RF-G24-PR-1;7 000;\n03/07/2026;VIR EMIS DIVERS;RF-G24-OP-88;8 000;\n',
  ).toString('base64');
  const { digest } = await base.appeler(`${API}.bank_statement.preview_statement`, { bank_account: banque, content });
  await base.appeler(`${API}.bank_statement.import_statement`, { bank_account: banque, content, digest });

  await comptable.goto(`${RH}/comptabilite/banque`);
  const prelevee = ligneBanque(comptable, 'PR-1');
  await expect(prelevee.locator('[data-depense]')).toContainText(
    /RF-G24-Électricité\s*facture RF-G24-E7, du 01\/07\/2026/,
  );
  await prelevee.getByRole('button', { name: /l’expliquer/ }).click();
  const tiroir = comptable.getByRole('dialog', { name: 'Expliquer cette ligne' });
  await tiroir.getByRole('radio', { name: /^Frais et commissions/ }).check();
  await tiroir.getByRole('button', { name: 'Écrire l’explication' }).click();
  await attendreRefus(comptable, /Nous avons déjà ce montant : dépense à payer, RF-G24-Électricité RF-G24-E7/);
  expect([await juillet('6318'), await juillet('6052')]).toEqual([0, 7_000]); // comptée une fois

  // Elle dit que c'est un autre argent. Qui valide lit la même question, et refuse l'explication au lieu de la valider.
  await tiroir.getByRole('checkbox', { name: /c’est un autre argent/ }).check();
  await tiroir.getByRole('button', { name: 'Écrire l’explication' }).click();
  await attendreFait(comptable, /Explication écrite : 7.000.F/);
  await chef.goto(`${RH}/comptabilite/banque`);
  await ligneBanque(chef, 'PR-1')
    .getByRole('button', { name: /^Valider/ })
    .click();
  const valider = chef.getByRole('dialog', { name: 'Valider cette explication' });
  await valider.getByRole('checkbox', { name: /J’ai vu cette ligne/ }).check();
  await valider.getByRole('button', { name: 'Valider', exact: true }).click();
  await attendreRefus(chef, /Nous avons déjà ce montant : dépense à payer, RF-G24-Électricité RF-G24-E7/);
  await expect(valider.getByRole('checkbox', { name: /c’est un autre argent/ })).not.toBeChecked();
  await valider.getByRole('button', { name: 'Revenir' }).click();
  await ligneBanque(chef, 'PR-1')
    .getByRole('button', { name: /^Refuser/ })
    .click();
  const refuser = chef.getByRole('dialog', { name: 'Défaire cette explication' });
  await refuser.getByLabel('Pourquoi').fill('RF-G24 c’est l’électricité');
  await refuser.getByRole('button', { name: 'Défaire', exact: true }).click();
  await attendreFait(chef, /de nouveau à expliquer : 7.000.F/);
  expect([await juillet('6318'), await juillet('6052')]).toEqual([0, 7_000]);

  await chef.goto(`${RH}/comptabilite/depenses?vue=payees`);
  await depense(chef, 'RF-G24-Papeterie')
    .filter({ hasText: /8.000.F/ })
    .getByRole('button', { name: /^Défaire/ })
    .click();
  const defaire = chef.getByRole('dialog', { name: 'Défaire un paiement' });
  await defaire.getByRole('radio', { name: 'Il n’est jamais parti' }).check();
  await defaire.getByLabel('Pourquoi').fill('RF-G24 virement jamais envoyé');
  await defaire.getByRole('button', { name: 'Défaire le paiement' }).click();
  await attendreRefus(
    chef,
    /Le relevé montre, sans explication : une sortie de 8.000 F, le 03\/07\/2026, « VIR EMIS DIVERS »/,
  );
  expect(await juillet('5211')).toBe(-8_000); // rien n'est annulé
  await defaire.getByRole('checkbox', { name: /rien de ce que le relevé montre ici n’est ce paiement/ }).check();
  await defaire.getByRole('button', { name: 'Défaire le paiement' }).click();
  await attendreFait(chef, /Paiement annulé : 8.000.F/);
  expect([await juillet('5211'), await juillet('4011')]).toEqual([0, -15_000]); // 7 000 + 8 000 à payer
});

test('[S10] un versement du guichet se retrouve au grand livre : les droits et la scolarité à deux comptes', async ({
  browser,
}) => {
  const comptes = ['5711', '7066', '7068'];
  const page = await chez(browser, 'ajuste', '/comptabilite/compte?compte=5711');
  const lire = async (numero: string) => {
    await page.goto(`${RH}/comptabilite/compte?compte=${numero}`);
    return nombre(await page.locator('[data-somme="fin"]').textContent());
  };
  const avant: number[] = [];
  for (const numero of comptes) avant.push(await lire(numero));

  await page.goto(`${RH}/scolarite/etudiant?matricule=RF-G24-ETU`);
  const encaisser = async (titre: RegExp, montant: string) => {
    await page
      .locator('section[data-frais]')
      .filter({ hasText: titre })
      .getByRole('button', { name: /^Encaisser/ })
      .click();
    const tiroir = page.getByRole('dialog', { name: 'Encaisser' });
    await tiroir.getByLabel('Montant reçu, en francs').fill(montant);
    await tiroir.getByLabel('Espèces', { exact: true }).check();
    await tiroir.getByRole('button', { name: 'Relire avant d’encaisser' }).click();
    const recu = page.locator('[data-recu]');
    const dernier = (await recu.count()) ? await recu.getAttribute('data-recu') : null;
    await tiroir.getByRole('button', { name: /^Encaisser / }).click();
    await expect(recu).toBeVisible();
    if (dernier) await expect(recu).not.toHaveAttribute('data-recu', dernier);
  };
  await encaisser(/^\s*Scolarité 2026-2027/, '200000');
  await encaisser(/^\s*Droits d’inscription 2026-2027/, '50000');
  await expect(page.locator('[data-recu]')).toContainText('Ce compte est entièrement payé.');
  const versement = (await page.locator('[data-recu]').getAttribute('data-recu'))!;

  // La caisse a reçu 200 000 + 50 000 ; la scolarité va au 7066, les droits d'inscription au 7068, au crédit.
  const apres: number[] = [];
  for (const numero of comptes) apres.push(await lire(numero));
  expect(apres.map((n, i) => n - avant[i])).toEqual([250_000, -200_000, -50_000]);
  // La ligne de ce versement-là : un banc déjà joué en porte d'autres, du même jour.
  const recue = page.locator('[data-livre="7068"] [data-ecriture]').filter({ hasText: versement });
  expect((await cases(recue, 3)).slice(0, 2)).toEqual([0, 50_000]);
});

// ------------------------------------------------------------------ qui peut quoi

const PAGES: Record<string, RegExp> = {
  '/comptabilite': /Dépenses à payer/,
  '/comptabilite/depenses': /Une personne de la comptabilité saisit la facture/,
  '/comptabilite/depenses?vue=payees': /RF-G24-Bailleur/,
  '/comptabilite/mois?mois=2026-06': /Juin 2026/,
  '/comptabilite/banque': /VIR RECU 4471/,
  '/comptabilite/banque?vue=expliquees': /CHEQUE 0000321/,
  '/comptabilite/etats?etat=balance': /Total général/,
  '/comptabilite/etats?etat=resultat': /Résultat net/,
  '/comptabilite/etats?etat=bilan': /Total du passif/,
  '/comptabilite/etats?etat=impot': /Impôt au taux/,
  '/comptabilite/etats?etat=ecritures': /Total au débit/,
  '/comptabilite/compte?compte=5211': /Banques en monnaie nationale/,
  '/comptabilite/plan': /Le début d’un numéro/,
  '/comptabilite/echeances': /La prochaine|sont passées/,
};
const GESTES = [
  ...['enter_expense', 'pay_expense', 'drop_expense', 'undo_payment', 'return_payment', 'add_supplier'].map(
    (g) => `expense_desk.${g}`,
  ),
  ...['match_line', 'unmatch_line', 'explain_line', 'validate_explanation', 'drop_explanation'].map(
    (g) => `bank_matching.${g}`,
  ),
  'bank_statement.preview_statement',
  'bank_statement.import_statement',
];
const LECTURES: Record<string, Record<string, string>> = {
  'expense_desk.read_expenses': {},
  'bank_matching.read_bank': {},
  'compta_lecture.read_today': {},
  'compta_lecture.read_years': {},
  'compta_lecture.read_month': { month: '2026-06' },
  'compta_lecture.read_state': { state: 'balance', from_date: '2026-06-01', to_date: '2026-06-30' },
  'compta_lecture.read_ledger': { account: '5211', from_date: '2026-06-01', to_date: '2026-06-30' },
  'compta_lecture.read_export': { from_date: '2026-06-01', to_date: '2026-06-30' },
  'compta_lecture.read_accounts': {},
  'compta_lecture.read_deadlines': {},
};
const CORPS = {
  supplier: 'RF-G24-Bailleur', object: 'loyer', amount: 1, date: '2026-06-05', content: PDF.toString('base64'), expense_name: 'x', due: 1, way: 'virement',
  account: 'x', reason: 'x', payment: 'x', reference: 'x', name: 'RF-G24-Intrus', line: 'x', pieces: '[]', read: 'x', bank_account: 'x', digest: 'x',
}; // prettier-ignore

test('la direction ouvre chaque page de la comptabilité et n’écrit rien ; la RH et la paie reçoivent un refus du serveur', async ({
  browser,
}) => {
  const direction = await chez(browser, 'direction', '/comptabilite');
  for (const [adresse, lu] of Object.entries(PAGES)) {
    await direction.goto(RH + adresse);
    await expect(direction.locator('main'), adresse).toContainText(lu);
    // Aucun bouton qui écrit. Rouvrir un mois est à elle : juin est fermé, c'est le seul qu'elle voit.
    const boutons = await direction
      .locator('main [data-ouvre], main [data-geste], [data-envoyer]')
      .evaluateAll((l) => l.map((b) => b.getAttribute('data-ouvre') ?? b.textContent?.trim()));
    expect(boutons, adresse).toEqual(adresse.includes('/mois') ? ['rouvrir_mois', 'Rouvrir le mois'] : []);
  }
  for (const compte of ['direction', 'rh', 'paie', 'gestrh', 'salarie'] as const) {
    const session = await Base.ouvrir(compte);
    for (const geste of GESTES) expect(await session.essayer(`${API}.${geste}`, CORPS), `${compte} ${geste}`).toBe(403);
    if (compte !== 'direction') {
      for (const [lecture, avec] of Object.entries(LECTURES))
        expect(await session.sonder(`${API}.${lecture}`, avec), `${compte} ${lecture}`).toBe(403);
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
    expect((await demander(page, '/api/comptabilite/releve', { banque: 'x' })).status).toBe(403);
    expect(
      (await demander(page, '/api/comptabilite/classeur', { etat: 'balance', du: '2026-06-01', au: '2026-06-30' }))
        .status,
    ).toBe(403);
    expect((await demander(page, '/api/comptabilite/ecritures?societe=x&du=2026-06-01&au=2026-06-30')).status).toBe(
      403,
    );
  }
});

// ------------------------------------------------------------------ la fin de l'exercice (MANDAT-G27)

test('[C13] l’exercice dit son résultat avant d’être fermé, et après ; [C14] juillet reprend les mots écrits pour juin', async ({
  browser,
}) => {
  test.setTimeout(90_000); // trois mois et un exercice : 25 s sur une machine occupée
  // Le virement 4471 attend de nouveau son nom. Juin se rouvre, et se ferme avec cette raison ; juillet la redit.
  const session = await Base.ouvrir('direction');
  const rouvrirMois = (mois: string) =>
    session.appeler(`${API}.period_closing.reopen_month`, { month: mois, reason: 'RF-G24 pour le parcours' });
  await rouvrirMois('2026-06');
  const raison = 'RF-G24 la banque cherche encore le virement 4471';
  const chef = await chez(browser, 'chefcompta', '/comptabilite/mois?mois=2026-06');
  const deJuin = await points(chef);
  expect(deJuin).toEqual(['BANK_ENTRY_NOT_CLEARED', 'STATEMENT_LINE_UNEXPLAINED', 'PAYMENT_CANCELLED']);
  await expect(chef.locator('[data-avant]')).toHaveCount(0); // mai n'avait rien à expliquer
  await fermer(chef, 'juin', raison);
  await attendreFait(chef, /Juin 2026 est fermé/);

  // Juillet n'a aucun point que juin n'avait : la phrase se reprend d'un bouton.
  await chef.goto(`${RH}/comptabilite/mois?mois=2026-07`);
  expect(await points(chef)).toEqual(deJuin);
  await chef.getByRole('button', { name: 'Fermer juillet' }).click();
  const juillet = chef.getByRole('dialog', { name: 'Fermer ce mois' });
  await expect(juillet.locator('[data-avant]')).toContainText(
    `Pour juin 2026, Rf-g Chef comptable a écrit : « ${raison} »`,
  );
  // Deux paiements de plus attendent leur relevé : la page le dit, avec les deux nombres, avant que l'on reprenne la phrase.
  await expect(juillet.locator('[data-grossi]')).toContainText(/Juin 2026 : \d+ pièces? ; Juillet 2026 : \d+ pièces/);
  await juillet.getByRole('button', { name: 'Reprendre cette phrase' }).click();
  await expect(juillet.getByLabel('Expliquez les points qui restent')).toHaveValue(raison);
  await juillet.getByRole('button', { name: 'Fermer le mois' }).click();
  await attendreFait(chef, /Juillet 2026 est fermé/);

  // Août finit l'exercice : un point que juillet n'avait pas. Il veut ses propres mots.
  const exercice = (page: Page) => page.locator('[data-exercice="2025-2026"]');
  await expect(exercice(chef).getByRole('button', { name: 'Fermer l’exercice' })).toHaveCount(0); // août est ouvert
  await chef.goto(`${RH}/comptabilite/mois?mois=2026-08`);
  expect(await points(chef)).toContain('YEAR_END_NOT_DONE');
  await expect(chef.locator('[data-avant]')).toHaveCount(0);
  await fermer(chef, 'août', 'RF-G24 exercice d’essai, sans paie');
  await attendreFait(chef, /Août 2026 est fermé/);

  // Juin : 768 560. Juillet : 7 000 d'électricité et 8 000 de fournitures. 768 560 − 7 000 − 8 000 = 753 560.
  const resultat = async () => {
    await chef.goto(`${RH}/comptabilite/etats?etat=resultat&exercice=2025-2026`);
    return (await cases(total(chef, 'Résultat net'), 2)).at(-1);
  };
  expect(await resultat()).toBe(753_560);
  await chef.goto(`${RH}/comptabilite/mois`);
  await expect(exercice(chef).locator('[data-resultat]')).toHaveText(
    /Bénéfice de 753.560.F\. Tous ses mois sont fermés\./,
  );
  await exercice(chef).getByRole('button', { name: 'Fermer l’exercice' }).click();
  const fermerExercice = chef.getByRole('dialog', { name: 'Fermer cet exercice' });
  await expect(fermerExercice).toContainText(/Bénéfice de 753.560.F\./);
  // Un paiement d'août n'a pas d'écriture : ce résultat ne le compte pas. Le serveur refuse sans un motif, et le garde.
  const manque = /Ce résultat ne compte pas 1 pièce sans écriture : 45.000.F reçus\./;
  await expect(exercice(chef).locator('[data-manque]')).toHaveText(manque);
  await expect(fermerExercice).toContainText(manque);
  const chefAuServeur = await Base.ouvrir('chefcompta');
  expect(
    await chefAuServeur.essayer(`${API}.period_closing.close_year`, { fiscal_year: '2025-2026' }),
  ).toBeGreaterThanOrEqual(400);
  await chefAuServeur.fermer();
  await fermerExercice.getByLabel('Pourquoi fermer quand même').fill('RF-G24 reçu dans l’ancienne comptabilité');
  await fermerExercice.getByRole('button', { name: 'Fermer l’exercice' }).click();
  await attendreFait(chef, /L’exercice 2025-2026 est fermé/);
  await expect(exercice(chef)).toContainText('Clos');
  await expect(exercice(chef).locator('[data-resultat]')).toHaveText(
    /Bénéfice de 753.560.F\. Fermé par Rf-g Chef comptable, le /,
  );
  await expect(exercice(chef)).toContainText('Écrit en fermant : RF-G24 reçu dans l’ancienne comptabilité');
  await expect(exercice(chef).getByRole('button')).toHaveCount(0); // qui l'a fermé ne le rouvre pas
  expect(await resultat()).toBe(753_560); // fermer n'a changé aucun chiffre

  // La direction le rouvre avec un motif, puis les deux mois : les parcours suivants retrouvent leur été ouvert.
  const direction = await chez(browser, 'direction', '/comptabilite/mois');
  await exercice(direction).getByRole('button', { name: 'Rouvrir l’exercice' }).click();
  const rouvrir = direction.getByRole('dialog', { name: 'Rouvrir cet exercice' });
  await rouvrir.getByLabel('Pourquoi le rouvrir').fill('RF-G24 une facture oubliée');
  await rouvrir.getByRole('button', { name: 'Rouvrir l’exercice' }).click();
  await attendreFait(direction, /L’exercice 2025-2026 est rouvert/);
  await expect(exercice(direction).locator('[data-resultat]')).toHaveText(/Bénéfice de 753.560.F/);
  for (const mois of ['2026-08', '2026-07']) await rouvrirMois(mois);
  await session.fermer();
});
