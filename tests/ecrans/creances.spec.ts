/* Les créances des étudiants (C05). Livrées éteintes : la page le dit, et le serveur refuse d'écrire. À deux, elles se décident pour un
   exercice à venir. Allumées, la scolarité et le grand livre disent la même chose, frais par frais. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 10_000 });
const API = 'university_finance.api.fee_receivable';
const PAGE = '/scolarite/creances';
const REGLAGE = { parameter_key: 'FINANCE.RECEIVABLE.METHOD', parameter_value: 'FACTURATION', is_active: 0 };
const nombre = (texte: string | null): number => Number((texte ?? '').replace('−', '-').replace(/[^\d-]/g, ''));
const somme = async (page: Page, quoi: string): Promise<number> =>
  nombre(await page.locator(`[data-somme="${quoi}"]`).first().textContent());

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('compta');
});
test.afterAll(() => base?.fermer());

/** Ce que les étudiants doivent, additionné frais par frais, hors de la page. */
const du = async (): Promise<number> =>
  (await base.liste('Student Fee', {}, ['outstanding_amount'])).reduce((n, f) => n + Number(f.outstanding_amount), 0);

if (process.env.EMELA_CREANCES === 'allumees') {
  // Après `banc/creances.py <site> allumer`.
  test('[C05 allumée] facturer, écrire, encaisser : la scolarité et le compte 4111 restent égaux au franc', async ({
    browser,
  }) => {
    const { on, proof } = await base.lire(`${API}.get_receivables`);
    expect([on, proof.gap, proof.gaps_count, proof.credits_gap]).toEqual([true, 0, 0, 0]);
    const page = await ouvrir(browser, RH, 'compta', PAGE);
    await expect(
      page.getByRole('heading', { name: 'La scolarité et le grand livre disent la même chose' }),
    ).toBeVisible();
    const avant = await somme(page, 'du');
    expect([avant, await somme(page, 'livre')]).toEqual([await du(), avant]);

    // Un étudiant de plus, dans la filière de banc/annee.py : 50 000 F de droits, 600 000 F de scolarité.
    const matricule = `RF-G25-${Date.now()}`;
    const chef = await Base.ouvrir('chefcompta');
    await chef.appeler('university_finance.api.takeover.bill_enrolled', {
      student_id: matricule,
      program: 'RFG21',
      academic_year: '2026-2027',
    });
    await chef.fermer();
    await page.reload();
    await expect(page.locator('[data-attente]')).toHaveAttribute('data-attente', '2');
    expect([await somme(page, 'du'), await somme(page, 'livre'), await somme(page, 'ecart')]).toEqual([
      avant + 650000,
      avant + 650000,
      0,
    ]);
    await page.getByRole('button', { name: 'Passer l’écriture maintenant' }).click();
    await expect(page.locator('[data-attente="0"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Passer l’écriture maintenant' })).toHaveCount(0);
    await page
      .getByRole('link', { name: /^Ouvrir la fiche/ })
      .first()
      .click();
    const fiche = page.locator('[data-fiche]');
    await expect(fiche.locator('li[data-frais]')).toHaveCount(2);
    await expect(fiche).toContainText(matricule);
    expect([await somme(page, 'creance'), await somme(page, 'produit'), await somme(page, 'avoir')]).toEqual([
      650000, 650000, 0,
    ]);

    // Le grand livre ne nomme personne.
    const nom = await fiche.getAttribute('data-fiche');
    const { journal_entry: ecriture } = await base.lire(`${API}.get_sheet`, { name: nom! });
    expect(JSON.stringify(await base.document('Journal Entry', ecriture))).not.toContain(matricule);

    // Il verse 100 000 F : la créance baisse au même instant, sans attendre l'écriture du soir.
    const [frais] = await base.liste('Student Fee', { student_id: matricule, fee_category: 'Scolarite' });
    await base.appeler('university_finance.api.cash_desk.record_payment', {
      fee_name: frais.name,
      amount: 100000,
      payment_mode: 'Virement',
      reference: matricule,
    });
    const direction = await ouvrir(browser, RH, 'direction', PAGE);
    expect([await somme(direction, 'du'), await somme(direction, 'livre'), await somme(direction, 'ecart')]).toEqual([
      avant + 550000,
      avant + 550000,
      0,
    ]);
    await expect(direction.locator('[data-attente="0"]')).toBeVisible();
    await expect(direction.getByRole('button', { name: 'Passer l’écriture maintenant' })).toHaveCount(0);
  });
} else {
  test('[C05] éteinte : la page le dit, le total est juste, et rien ne s’écrit', async ({ browser }) => {
    const page = await ouvrir(browser, RH, 'compta', '/scolarite');
    await page.getByRole('link', { name: 'Créances' }).first().click();
    await page.waitForURL(/\/scolarite\/creances/);
    await expect(page.locator('[data-methode="eteinte"]')).toContainText('le jour où il est payé');
    await expect(page.locator('[data-a-decider]')).toContainText('expert-comptable');
    expect(await somme(page, 'du')).toBe(await du());
    await expect(page.getByRole('button', { name: /écriture/ })).toHaveCount(0);
    expect(await base.essayer(`${API}.write_receivables`, {})).toBe(417);
    expect(await base.liste('Creance Jour', {})).toEqual([]);
    // La paie n'ouvre pas la page, et le serveur la lui refuse aussi.
    const paie = await Base.ouvrir('gestpaie');
    expect(await paie.sonder(`${API}.get_receivables`)).toBe(403);
    await paie.fermer();
  });

  test('[C05] elle se décide à deux, au premier jour d’un exercice à venir, et se retire avant', async ({
    browser,
  }) => {
    const chef = await Base.ouvrir('chefcompta');
    const direction = await Base.ouvrir('direction');
    const admin = await Base.ouvrir('admin');
    /** Repart d'un site sans réglage, même après un passage coupé. */
    const retirer = async () => {
      for (const { name } of await admin.liste('Finance Parameter', { parameter_key: REGLAGE.parameter_key }))
        await admin.supprimer('Finance Parameter', name);
    };
    await retirer();
    const debut = '2027-09-01';
    const milieu = { doctype: 'Finance Parameter', ...REGLAGE, effective_from: '2027-10-01' };
    expect(await chef.essayer('frappe.client.insert', { doc: milieu })).toBe(417);
    const nom = await chef.creer('Finance Parameter', { ...REGLAGE, effective_from: debut });
    try {
      const page = await ouvrir(browser, RH, 'chefcompta', PAGE);
      await expect(page.locator(`[data-propose="${debut}"]`)).toContainText('01/09/2027');
      expect(await chef.tenter('Finance Parameter', nom, { is_active: 1 })).toBe(403); // pas seul
      await page.reload();
      await expect(page.locator('[data-propose]')).toBeVisible();
      await direction.modifier('Finance Parameter', nom, { is_active: 1 });
      await page.reload();
      await expect(page.locator(`[data-depart="${debut}"]`)).toContainText('Décidé à deux');
      await expect(page.locator('[data-methode="eteinte"]')).toBeVisible(); // rien ne change avant ce jour
      expect(await base.essayer(`${API}.write_receivables`, {})).toBe(417);
    } finally {
      await retirer();
      for (const session of [chef, direction, admin]) await session.fermer();
    }
  });
}
