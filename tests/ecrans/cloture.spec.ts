/* La fin de l'exercice : proposée, corrigée, préparée par l'un, validée par l'autre, défaite. L'AIB du mois. Le relevé de chacun.
   Chaque geste se relit en base, par une session à part. Données : banc/cloture.py, « RFG20-… ». */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ESS, ouvrir, RH } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const PAGE = '/cloture?exercice=2025-2026';
const LIRE = 'university_finance.api.year_end.get_year_end';
const GARDIEN = '[data-ligne^="due:"]';

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

const exercice = (): Promise<any> => base.lire(LIRE, { fiscal_year: '2025-2026' });
const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const papier = async (page: Page, clic: () => Promise<void>): Promise<{ nom: string; debut: string }> => {
  const [fichier] = await Promise.all([page.waitForEvent('download'), clic()]);
  return { nom: fichier.suggestedFilename(), debut: readFileSync(await fichier.path(), 'latin1').slice(0, 5) };
};

test('la fin de l’exercice : une ligne corrigée, une ajoutée, à deux, puis défaite', async ({ browser }) => {
  test.setTimeout(120_000);
  const avant = await exercice();
  expect(avant.piece).toBeNull();
  const gardien = avant.lines.find((l: any) => l.key.startsWith('due:'));
  expect(gardien.amount).toBe(62000); // 62 jours sur 92, comptés à la main

  const page = await ouvrir(browser, RH, 'compta', PAGE);
  await expect(page.locator(GARDIEN)).toContainText('Rf-g Gardiennage');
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
  expect(prepare.charges).toBe(avant.charges - 2000 + 150000);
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
  expect(await lire(fin)).toEqual({ jour: '2026-08-31', etat: 1, total: prepare.charges });
  expect(await lire(retour)).toEqual({ jour: '2026-09-01', etat: 1, total: prepare.charges });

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
  expect((await exercice()).charges).toBe(avant.charges);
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

test('l’AIB du mois : chaque facture dans son sens, une écriture expliquée par une autre personne', async ({
  browser,
}) => {
  const auteur = await ouvrir(browser, RH, 'compta', '/declarations');
  await expect(auteur.locator('[data-aib]')).toContainText('Rf-g Fournitures');
  const chef = await ouvrir(browser, RH, 'chefcompta', '/declarations');
  const bloc = chef.locator('[data-aib]');
  const audit = bloc.locator('[data-facture]').filter({ hasText: 'Rf-g Cabinet d' });
  await expect(audit).toContainText('L’IFU manque');
  await expect(audit).toContainText(/8.000.F/);
  await expect(audit).toContainText('soit 1 %');
  const du = async () => Number((await bloc.locator('[data-aib-du] dd').textContent())!.replace(/\D/g, ''));
  const avant = await du();
  const ecriture = bloc.locator('[data-ecriture-aib]').filter({ hasText: /7.000.F sans facture/ });
  await ecriture.getByRole('button', { name: /^Expliquer/ }).click();
  await tiroir(chef).locator('[name="motif"]').fill('Retenue oubliée sur une facture fictive');
  await envoyer(chef, 'expliquer_aib');
  await expect(ecriture).toContainText('Expliqué par une autre personne : Retenue oubliée');
  expect(await du()).toBe(avant + 7000);
});

test('le relevé de l’année : chacun le sien, et la paie celui de tous', async ({ browser }) => {
  const salarie = await ouvrir(browser, ESS, 'salarie', '/bulletins');
  await salarie.locator('#releve-annee').selectOption('2026');
  expect(await papier(salarie, () => salarie.locator('#releve-lire').click())).toEqual({
    nom: 'releve-2026.pdf',
    debut: '%PDF-',
  });
  const paie = await ouvrir(browser, RH, 'gestpaie', '/cloture?annee=2026');
  const releves = paie.locator('[data-releves]');
  await expect(releves).toBeVisible();
  if ((await releves.locator('details').getAttribute('open')) === null) await releves.locator('summary').click();
  const bouton = releves.getByRole('button', { name: /^Télécharger le relevé 2026 : .*Salarie/ });
  const lu = await papier(paie, () => bouton.click());
  expect(lu.debut).toBe('%PDF-');
});
