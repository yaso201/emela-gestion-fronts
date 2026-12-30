/* L'espace personnel ne montre que le dossier de la personne connectée, même quand son
   compte RH ou de responsable lui donne le droit de lire ceux des autres. */
import { expect, test } from '@playwright/test';
import { Base, ESS, ouvrir } from './outils';

test('espace personnel : un compte RH ou responsable n’y voit ni congé, ni contrat, ni bulletin d’un autre', async ({
  browser,
}) => {
  const base = await Base.ouvrir('rh');
  const moi = (await base.appeler('benin_hr.api.cockpit.get_my_employee_context')).employee;
  // Le test n'a de sens que si ce compte peut lire, au back, les dossiers des autres.
  const autrui = { employee: ['!=', moi] };
  expect((await base.liste('Leave Application', autrui)).length).toBeGreaterThan(0);
  expect((await base.liste('Localized Contract', { ...autrui, status: 'Actif' })).length).toBeGreaterThan(0);
  const [bulletin] = await base.liste('Payroll Slip', autrui);
  const miens = await base.liste('Leave Application', { employee: moi });
  await base.fermer();

  const rh = await ouvrir(browser, ESS, 'rh', '/conges');
  await expect(rh.locator('[data-conge]')).toHaveCount(miens.length);
  await rh.goto(`${ESS}/demandes`);
  await expect(rh.locator('tr[data-categorie="leave"]')).toHaveCount(miens.length);
  await rh.goto(`${ESS}/mes-contrats`);
  await expect(rh.locator('main')).toContainText('Aucun contrat actif');
  await rh.goto(`${ESS}/bulletin?id=${encodeURIComponent(bulletin.name)}`);
  await expect(rh).toHaveURL(`${ESS}/bulletins`);

  const responsable = await ouvrir(browser, ESS, 'responsable', '/conges');
  await expect(responsable.locator('[data-conge]')).toHaveCount(0);
});
