/* Une année entière : changer de filière, un tiers qui paie, attester et relancer, compter pour un absent, préparer la grille d'après.
   Chaque geste se relit en base, par une session à part. Données : banc/annee.py, « RF-G21-… ». Les parcours se suivent. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';
import type { Compte } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const LIRE = 'university_finance.api.scolarite_lecture';
const compteDe = (rang: number) => `/scolarite/etudiant?matricule=RF-G21-0${rang}`;
const nombre = (texte: string | null): number => Number((texte ?? '').replace(/[^\d-]/g, ''));

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

const lireFrais = async (rang: number): Promise<any[]> =>
  (await base.lire(`${LIRE}.read_account`, { student_id: `RF-G21-0${rang}` })).fees;
const scolarite = async (rang: number): Promise<any> =>
  (await lireFrais(rang)).find((f) => f.fee_category === 'Scolarite' && f.financial_status !== 'ANN' && !f.replaced_by);
const sommes = (f: any) => [f.grand_total, f.paid_amount, f.outstanding_amount];
const blocDe = (page: Page, frais: string) => page.locator(`section[data-frais="${frais}"]`);
const somme = async (page: Page, quoi: string): Promise<number> =>
  nombre(await page.locator(`[data-somme="${quoi}"]`).first().textContent());
/** Le tiroir du geste : on y écrit, puis on envoie. */
async function faire(page: Page, geste: string, champs: Record<string, string> = {}): Promise<void> {
  const tiroir = page.locator(`#t-${geste}`);
  await expect(tiroir).toBeVisible();
  for (const [nom, valeur] of Object.entries(champs)) await tiroir.locator(`[name="${nom}"]`).fill(valeur);
  await tiroir.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir).toBeHidden();
}
async function autresGestes(page: Page, frais: string, lien: RegExp): Promise<void> {
  const bloc = blocDe(page, frais);
  await bloc.getByText('Autres gestes').click();
  await bloc.getByRole('link', { name: lien }).click();
}
const papier = async (page: Page, bouton: RegExp): Promise<{ nom: string; debut: string }> => {
  const [fichier] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: bouton }).first().click(),
  ]);
  return { nom: fichier.suggestedFilename(), debut: readFileSync(await fichier.path(), 'latin1').slice(0, 5) };
};

test('[S15] changer de filière : deux colonnes, deux personnes, l’argent suit, et tout se défait', async ({
  browser,
}) => {
  const avant = await scolarite(1);
  expect(sommes(avant)).toEqual([600000, 300000, 300000]);
  const page = await ouvrir(browser, RH, 'ajuste', compteDe(1));
  await autresGestes(page, avant.name, /^Changer de filière/);
  const choix = page.getByLabel('Où va-t-il ?');
  const sante = await choix.locator('option').filter({ hasText: 'Rf-g Santé' }).first().getAttribute('value');
  await expect(choix.locator('option').filter({ hasText: 'Rf-g Informatique' })).toHaveCount(0);
  await choix.selectOption(sante!);
  await page.getByRole('button', { name: 'Voir ce que cela change' }).click();
  const colonnes = page.locator('table[data-colonnes]');
  await expect(colonnes).toContainText('RFG21B');
  expect(nombre(await colonnes.locator('[data-reste-apres]').textContent())).toBe(450000);
  await page.getByRole('button', { name: 'Demander ce changement' }).click();
  await faire(page, 'demander_changement', { motif: 'Il se réoriente', piece: 'LETTRE-FICTIVE-1' });
  await page.waitForURL(/\/scolarite\/etudiant/);
  await expect(page.locator('[data-en-attente]')).toContainText(/RFG21 vers RFG21B/);
  expect(sommes(await scolarite(1))).toEqual([600000, 300000, 300000]); // rien ne bouge avant la seconde personne
  await page.goto(`${RH}/scolarite/a-approuver`);
  const ligne = (p: Page) => p.locator('[data-changement]').filter({ hasText: 'Wassi' });
  await expect(ligne(page)).toContainText('C’est votre demande');
  await expect(ligne(page).getByRole('button', { name: /^Confirmer/ })).toHaveCount(0);

  const autre = await ouvrir(browser, RH, 'ajuste2', '/scolarite/a-approuver');
  expect(nombre(await ligne(autre).locator('[data-reste-apres]').textContent())).toBe(450000);
  const ancienne = await autre.context().newPage(); // la même page, oubliée dans un onglet
  await ancienne.goto(`${RH}/scolarite/a-approuver`);
  await ligne(autre)
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await faire(autre, 'confirmer_changement');
  await expect(autre.getByText('Il est maintenant en RFG21B')).toBeVisible();
  const neuf = await scolarite(1);
  expect([neuf.program, ...sommes(neuf)]).toEqual(['RFG21B', 750000, 300000, 450000]);

  await page.goto(RH + compteDe(1));
  await expect(blocDe(page, neuf.name).locator('[data-change]')).toContainText('RFG21 vers RFG21B');
  await expect(blocDe(page, avant.name).locator('[data-remplace]')).toContainText(neuf.name);
  await expect(blocDe(page, avant.name).getByRole('button', { name: /^Encaisser/ })).toHaveCount(0);
  await blocDe(page, neuf.name).getByRole('button', { name: 'Défaire ce changement' }).click();
  await faire(page, 'defaire_changement', { motif: 'Il reste en informatique' });
  await expect(page.locator('[data-en-attente]').first()).toContainText('Retour en arrière');
  // Dans l'onglet oublié, « Confirmer » voulait dire « changer » : il ne défait rien.
  await ligne(ancienne)
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await ancienne.locator('[data-envoyer="confirmer_changement"]').click();
  await attendreRefus(ancienne, /a changé depuis que vous l.avez lue/);
  expect((await scolarite(1)).name).toBe(neuf.name);
  await autre.goto(`${RH}/scolarite/a-approuver`);
  await ligne(autre)
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await faire(autre, 'confirmer_changement');
  await expect(autre.getByText('Changement défait')).toBeVisible();
  const apres = await scolarite(1);
  expect([apres.name, ...sommes(apres)]).toEqual([avant.name, 600000, 300000, 300000]);
});

async function prendreEnCharge(browser: Browser, page: Page, rang: number, nom: string): Promise<void> {
  await page.goto(RH + compteDe(rang));
  await autresGestes(page, (await scolarite(rang)).name, /^Un tiers paie/);
  await page.getByLabel('Qui paie ?').selectOption({ label: nom });
  await page.getByLabel('Combien, en francs ?').fill('500 000');
  await page.getByRole('button', { name: 'Voir ce que cela change' }).click();
  expect([await somme(page, 'tiers'), await somme(page, 'etudiant'), await somme(page, 'reste')]).toEqual([
    500000, 100000, 100000,
  ]);
  await page.getByRole('button', { name: 'Demander la prise en charge' }).click();
  await faire(page, 'demander_prise', { motif: 'Convention d’essai', piece: 'CONV-FICTIVE' });
  await page.waitForURL(/\/scolarite\/etudiant/);
  const autre = await ouvrir(browser, RH, 'ajuste2', '/scolarite/a-approuver');
  await autre
    .locator('[data-prise]')
    .filter({ hasText: `RF-G21-0${rang}` })
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await faire(autre, 'confirmer_prise');
  await expect(autre.getByText('Prise en charge confirmée')).toBeVisible();
  await autre.context().close();
}

test('[S16] un tiers paie : sa part, un seul virement pour deux étudiants, sa facture, et tout s’annule', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const NOM = 'Rf-g Entreprise d’essai';
  const page = await ouvrir(browser, RH, 'ajuste', '/scolarite/payeurs');
  await page.getByRole('button', { name: 'Ajouter un payeur' }).click();
  await page.locator('#t-ajouter_payeur').getByLabel('Entreprise', { exact: true }).check();
  await faire(page, 'ajouter_payeur', { nom: NOM, telephone: '01 21 00 00 00' });
  await expect(page.locator('[data-payeur]').filter({ hasText: NOM })).toBeVisible();
  for (const rang of [2, 3]) await prendreEnCharge(browser, page, rang, NOM);

  // L'étudiant demande s'il doit quelque chose : le guichet sépare les deux comptes.
  await page.goto(RH + compteDe(2));
  await expect(page.locator('[data-couvert]')).toContainText(
    /Son payeur doit encore 500.000.F\. Ce n’est pas à l’étudiant/,
  );
  expect(sommes(await scolarite(2))).toEqual([100000, 0, 100000]);
  await page.getByRole('link', { name: 'Ouvrir le payeur' }).click();
  expect(await somme(page, 'reste')).toBe(1000000);
  const payeur = new URL(page.url()).searchParams.get('payeur');
  expect(await papier(page, /^Télécharger la facture 2026-2027/)).toMatchObject({ debut: '%PDF-' });

  // Le virement : une ligne au relevé, deux étudiants.
  await page.getByRole('link', { name: 'Enregistrer son paiement' }).click();
  await page.getByRole('button', { name: 'Proposer une répartition' }).click();
  await expect(page.getByText('Écrivez d’abord le montant reçu')).toBeVisible();
  await page.getByLabel('Montant reçu, en francs').fill('600 000');
  await page.getByRole('button', { name: 'Proposer une répartition' }).click();
  const parts = page.locator('[data-part]');
  await expect(parts.first()).toHaveValue('300000');
  await parts.first().fill('350 000');
  await expect(page.locator('[data-total]')).toContainText(/50.000.F de trop/);
  await page.getByLabel('Numéro du virement').fill('AVIS-FICTIF-1');
  await page.getByRole('button', { name: 'Relire, puis enregistrer' }).click();
  await expect(page.getByText(/Les deux doivent être égaux/)).toBeVisible();
  await parts.nth(1).fill('250000');
  await page.getByRole('button', { name: 'Relire, puis enregistrer' }).click();
  await expect(page.locator('[data-recap-parts] li')).toHaveCount(2);
  await page.locator('[data-envoyer="enregistrer_virement"]').dblclick();
  await page.waitForURL(/\/scolarite\/payeur\?/);
  await expect(page.getByText(/répartis sur 2 étudiants/)).toBeVisible();
  expect(await somme(page, 'reste')).toBe(400000);
  const virement = page.locator('[data-virement]');
  await expect(virement).toHaveCount(1); // deux clics, un seul virement
  await expect(virement).toContainText('Pas encore vu à la banque');
  await expect(virement.getByRole('button')).toHaveCount(0); // qui l'a saisi ne le voit pas au relevé, et ne l'annule pas

  const autre = await ouvrir(browser, RH, 'ajuste2', new URL(page.url()).pathname + new URL(page.url()).search);
  await autre.getByRole('button', { name: /^Je l’ai vu au relevé/ }).click();
  await faire(autre, 'voir_virement', { piece: 'RELEVE-FICTIF ligne 4' });
  await expect(autre.locator('[data-virement]')).toContainText('Vu au relevé');
  await autre.getByRole('button', { name: /^Annuler/ }).click();
  await autre.getByLabel('Il est revenu impayé').check();
  await faire(autre, 'annuler_virement', { motif: 'Provision insuffisante' });
  await expect(autre.locator('[data-virement]')).toContainText('Revenu impayé');
  expect(await somme(autre, 'reste')).toBe(1000000);

  // Il paie 50 000 F de trop : l'argent est à lui. Il se rend, ou il paie pour un autre étudiant, que le bouton nomme.
  await page.reload();
  await page.getByRole('link', { name: 'Enregistrer son paiement' }).click();
  await page.getByLabel('Montant reçu, en francs').fill('550 000');
  await page.getByLabel('Numéro du virement').fill('AVIS-FICTIF-2');
  await parts.first().fill('550 000');
  await parts.nth(1).fill('0');
  await page.getByRole('button', { name: 'Relire, puis enregistrer' }).click();
  await expect(page.locator('[data-dit="trop"]')).toContainText('jamais à l’étudiant');
  await page.locator('[data-envoyer="enregistrer_virement"]').click();
  await page.waitForURL(/\/scolarite\/payeur\?/);
  await page.getByRole('link', { name: /^Rendre au payeur/ }).click();
  await expect(page.locator('[data-bloc="a-rendre"]')).toContainText(NOM);
  await page.goBack();
  await page.getByRole('link', { name: /^Pour un autre étudiant/ }).click();
  await expect(page.locator('.rh-pagehead')).toContainText(NOM);
  await page.getByRole('button', { name: /^Payer Scolarité 2026-2027, pour .*[a-z]/ }).click();
  await faire(page, 'utiliser', { montant: '50 000', motif: 'À la demande du payeur' });
  await page.goto(RH + compteDe(2));
  await expect(page.getByRole('button', { name: 'Le payeur se retire' })).toHaveCount(0); // il a payé

  // L'université décide que l'étudiant paiera une part ; puis le payeur la reprend.
  await page.goto(RH + compteDe(3));
  await page.getByRole('button', { name: 'L’étudiant paiera à sa place' }).click();
  await faire(page, 'rendre_part', { montant: '40 000', motif: 'Le payeur réduit sa part', piece: 'LETTRE-FICTIVE-2' });
  await expect(page.locator('[data-couvert]')).toContainText(/Part que l’étudiant paie à sa place : 40.000.F/);
  expect(sommes(await scolarite(3))).toEqual([140000, 0, 140000]);
  await page.getByRole('button', { name: /^Rendre au payeur/ }).click();
  await faire(page, 'defaire_part', { motif: 'Le payeur a changé d’avis' });
  await expect(page.locator('[data-couvert]')).not.toContainText('à sa place : ');
  expect(sommes(await scolarite(3))).toEqual([100000, 0, 100000]);

  // Il se retire : à deux, une fois son argent parti ailleurs.
  await page.goto(`${RH}/scolarite/avoirs?matricule=${payeur}`);
  await page.getByRole('button', { name: /^Défaire/ }).click();
  await faire(page, 'defaire', { motif: 'Mauvais étudiant' });
  await page.goto(RH + compteDe(3));
  await page.getByRole('button', { name: 'Le payeur se retire' }).click();
  await faire(page, 'defaire_prise', { motif: 'Convention rompue' });
  await autre.goto(`${RH}/scolarite/a-approuver`);
  const retrait = autre.locator('[data-prise]').filter({ hasText: 'RF-G21-03' });
  await expect(retrait).toContainText('ne prend plus sa scolarité en charge');
  await retrait.getByRole('button', { name: /^Confirmer/ }).click();
  await faire(autre, 'confirmer_prise');
  expect(sommes(await scolarite(3))).toEqual([600000, 0, 600000]);
});

test('[S17] attester, donner la situation, vérifier le papier, et noter un appel', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'ajuste', compteDe(1));
  expect(await papier(page, /^Télécharger sa situation/)).toMatchObject({ debut: '%PDF-' });
  await blocDe(page, (await scolarite(1)).name)
    .getByText('Autres gestes')
    .click();
  const attestation = await papier(page, /^Télécharger l’attestation de paiement : Scolarité/);
  expect(attestation.debut).toBe('%PDF-');
  expect(attestation.nom).toMatch(/^attestation-RF-G21-01-.*\.pdf$/);

  // Rien n'est payé : rien à attester.
  await page.goto(RH + compteDe(4));
  await blocDe(page, (await scolarite(4)).name)
    .getByText('Autres gestes')
    .click();
  await expect(page.getByRole('link', { name: /^Un tiers paie : Scolarité/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Télécharger l’attestation/ })).toHaveCount(0); // rien n'est payé

  await page.goto(`${RH}/scolarite/retards`);
  await page.getByRole('link', { name: 'Liste d’appels' }).click();
  const zita = page.locator('[data-appel="RF-G21-04"]');
  await expect(zita).toContainText('01 97 21 00 04');
  await expect(zita).toContainText('Jamais appelé');
  await expect(zita).toContainText(/180.000.F/);
  await zita.getByRole('button', { name: /^Appelé : / }).click();
  await faire(page, 'noter_appel', { motif: 'Paiera lundi' });
  await expect(zita).toContainText('Appelé aujourd’hui');
  await expect(zita).toContainText('« Paiera lundi »');
  await expect(zita.getByRole('button')).toHaveCount(0);
  await page.goto(RH + compteDe(4));
  await page.getByText(/^Appels et rappels \(1\)/).click();
  await expect(page.locator('[data-relances]')).toContainText('« Paiera lundi »');
});

test('[S18] la caisse d’une absente, comptée par un responsable et close par une troisième personne', async ({
  browser,
}) => {
  const caisse = '/scolarite/caisse?caissier=rf-g-absente%40exemple.test';
  const simple = await ouvrir(browser, RH, 'ajuste', caisse);
  await expect(simple.getByRole('heading', { level: 1 })).toContainText('Absente');
  await expect(simple.getByRole('button', { name: /^Compter à sa place/ })).toHaveCount(0);
  const chef = await ouvrir(browser, RH, 'ajuste2', caisse);
  await chef.getByRole('button', { name: /^Compter à sa place/ }).click();
  await faire(chef, 'compter_absent', { absence: 'Hospitalisée', montant: '40 000' });
  await expect(chef.locator('[data-absence]')).toContainText('« Hospitalisée »');
  await expect(chef.locator('[data-compte-avant]')).toContainText(/35.000.F/); // ce qu'elle avait compté avant de partir
  await expect(chef.getByRole('button', { name: /^Clore/ })).toHaveCount(0);
  await simple.reload();
  await simple.getByRole('button', { name: /^Clore/ }).click();
  await faire(simple, 'clore');
  const { modes } = await base.lire(`${LIRE}.read_cash_day`, { cashier: 'rf-g-absente@exemple.test' });
  expect([modes[0].closing.status, modes[0].closing.counted_amount, modes[0].closing.absence_reason]).toEqual([
    'Clos',
    40000,
    'Hospitalisée',
  ]);
});

test('[S18] la grille d’après : proposée avec sa hausse, corrigée, puis activée par une autre personne', async ({
  browser,
}) => {
  const page = await ouvrir(browser, RH, 'ajuste2', '/scolarite/grille?annee=2031-2032');
  await page.getByRole('link', { name: 'Préparer 2032-2033' }).click();
  await page.getByRole('button', { name: 'Proposer 2032-2033' }).click();
  await faire(page, 'preparer_annee', { hausse: '5', debut: '2032-06-01' });
  const prix = (p: Page, nom: string) => p.locator('[data-prix]').filter({ hasText: nom });
  await expect(page.locator('[data-prix]')).toHaveCount(2);
  await expect(prix(page, 'RFG21,')).toContainText(/630.000.F/);
  await expect(prix(page, 'RFG21B,')).toContainText(/788.000.F/); // 787 500, au millier
  await prix(page, 'RFG21B,')
    .getByRole('button', { name: /^Corriger/ })
    .click();
  await faire(page, 'corriger_tarif', { scolarite: '780 000' });
  await expect(prix(page, 'RFG21B,')).toContainText(/780.000.F/);
  await page
    .locator('[data-dates]')
    .getByRole('button', { name: /^Corriger/ })
    .click();
  const dates = page.locator('#t-corriger_dates');
  await expect(dates.locator('[data-jour]').first()).toHaveValue('2032-10-31');
  await dates.locator('[data-jour]').nth(1).fill('2033-03-15');
  await dates.locator('[data-part]').first().fill('60');
  await expect(dates.locator('[data-somme-parts]')).toHaveText('Total : 110 %.');
  await dates.locator('[data-part]').nth(1).fill('40');
  await faire(page, 'corriger_dates');
  await expect(page.locator('[data-dates]')).toContainText('40 % au plus tard le 15/03/2033');
  await expect(page.locator('[data-activer]')).toContainText('un autre responsable');
  await expect(page.getByRole('button', { name: 'Tout activer' })).toHaveCount(0);

  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/grille-suivante?annee=2032-2033');
  await autre.getByRole('button', { name: 'Tout activer' }).click();
  await faire(autre, 'activer_annee');
  await expect(autre.locator('[data-activer]')).toHaveCount(0);
  const grille = await base.lire('university_finance.api.fee_tariff.read_next_year', { academic_year: '2032-2033' });
  expect(grille.lines.map((r: any) => [r.program, r.tuition_fee, r.is_active]).sort()).toEqual([
    ['RFG21', 630000, 1],
    ['RFG21B', 780000, 1],
  ]);
});

test('la direction lit chaque page et n’y agit pas ; les autres n’entrent pas', async ({ browser }) => {
  const [{ name: payeur }] = await base.liste('Fee Payer', { payer_name: ['like', 'Rf-g%'] });
  const frais = (await scolarite(1)).name;
  const pages: Record<string, RegExp> = {
    '/scolarite/payeurs': /Rf-g Entreprise d’essai/,
    [`/scolarite/payeur?payeur=${payeur}`]: /Xavière Rf-g Année/,
    [`/scolarite/virement?payeur=${payeur}`]: /Ce geste revient à la finance/,
    [`/scolarite/changer?matricule=RF-G21-01&frais=${frais}`]: /Où va-t-il/,
    [`/scolarite/tiers?matricule=RF-G21-01&frais=${frais}`]: /Qui paie/,
    '/scolarite/relances': /Zita Rf-g Année/,
    '/scolarite/grille-suivante?annee=2032-2033': /780.000.F/,
  };
  const page = await ouvrir(browser, RH, 'direction', '/scolarite');
  for (const [chemin, lu] of Object.entries(pages)) {
    await page.goto(RH + chemin);
    await expect(page.locator('main'), chemin).toContainText(lu);
    await expect(page.locator('main [data-ouvre]'), chemin).toHaveCount(0);
  }
  for (const compte of ['rh', 'paie', 'admin'] as Compte[]) {
    const autre = await ouvrir(browser, RH, compte, '/');
    for (const chemin of Object.keys(pages)) {
      await autre.goto(RH + chemin);
      expect(new URL(autre.url()).pathname, `${compte} ${chemin}`).not.toBe(chemin.split('?')[0]);
    }
    await autre.context().close();
  }
});
