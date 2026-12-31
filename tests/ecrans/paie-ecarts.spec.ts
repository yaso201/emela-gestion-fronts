/* Le mois devenu faux : une donnée change après la validation. La direction relit la liste et décide ;
   l'écran ne renvoie jamais seul l'empreinte d'une liste qu'elle n'a pas lue. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererMois, mois, ouvrir, RH } from './outils';

const MAI = { period_year: '2027', period_month: '05' };
const ECRAN = '/paie?mois=2027-05';
let admin: Base; // la paie ne supprime rien
const personnes: string[] = [];

/** Une prime de mai arrivée trop tard : ce qui est dû n'est plus ce que dit le bulletin. Zéro la retire. */
async function changerDu(rang: number, plus: number): Promise<void> {
  const prime = { prime_type: 'TRANSPORT', target_type: 'Salarié', target_employee: personnes[rang] };
  const mai = { ...prime, effective_from: '2027-05-01', effective_to: '2027-05-31' };
  for (const { name } of await admin.liste('Prime Assignment', mai)) await admin.supprimer('Prime Assignment', name);
  if (plus) await admin.creer('Prime Assignment', { ...mai, amount_type: 'Fixe', amount: plus, is_active: 1 });
}
const remettre = async () => {
  await changerDu(0, 0);
  await changerDu(1, 0);
};

test.beforeAll(async () => {
  admin = await Base.ouvrir('admin');
  for (const compte of ['paye', 'collegue'])
    personnes.push((await admin.liste('Employee', { user_id: `rf-g-${compte}@exemple.test` }))[0].name);
  await libererMois(MAI);
  await remettre();
});
test.afterAll(async () => {
  await libererMois(MAI);
  await remettre();
  await admin.fermer();
});

const valider = async (ecran: Page) => {
  await ecran.locator('[data-geste="validate_direction"]').click();
  await ecran.getByRole('dialog').getByRole('button', { name: 'Valider pour la direction' }).click();
};
const liste = (ecran: Page) => ecran.locator('[data-ecarts]');

test('[P10] écart avant la validation de la direction : liste, liste changée, motif, accord', async ({ browser }) => {
  test.setTimeout(60_000);
  await libererMois(MAI);
  await remettre();
  await amenerMois(MAI, 'Validee finance');
  await changerDu(0, 1111);
  const direction = await ouvrir(browser, RH, 'direction', ECRAN);
  await valider(direction);
  await expect(liste(direction)).toContainText('Rf-g Paye');
  await expect(liste(direction)).not.toContainText('Rf-g Collegue');
  expect((await mois(MAI)).status).toBe('Validee finance');

  // Sans motif, rien ne part.
  await liste(direction)
    .getByRole('button', { name: /^Valider malgré/ })
    .click();
  await attendreRefus(direction, /motif/);

  // La liste change pendant la lecture : la nouvelle est montrée, et rien n'est validé tout seul.
  await changerDu(1, 2222);
  const envois: string[] = [];
  direction.on('request', (r) => {
    if (r.url().endsWith('/api/paie/geste')) envois.push(r.postData() ?? '');
  });
  await liste(direction).getByRole('textbox').fill('Hausse de juin saisie trop tôt');
  await liste(direction)
    .getByRole('button', { name: /^Valider malgré/ })
    .click();
  await expect(liste(direction)).toContainText('La liste a changé');
  await expect(liste(direction)).toContainText('Rf-g Collegue');
  await direction.waitForTimeout(1500);
  expect(envois).toHaveLength(1);
  expect((await mois(MAI)).status).toBe('Validee finance');

  // Le motif saisi est gardé ; un nouveau clic, et c'est fait.
  await expect(liste(direction).getByRole('textbox')).toHaveValue('Hausse de juin saisie trop tôt');
  await liste(direction)
    .getByRole('button', { name: /^Valider malgré/ })
    .dblclick();
  await expect.poll(async () => (await mois(MAI)).status, { timeout: 15_000 }).toBe('Validee direction');
  const { accepted_gaps } = await mois(MAI);
  expect(accepted_gaps).toHaveLength(1);
  expect(accepted_gaps[0]).toMatchObject({ reason: 'Hausse de juin saisie trop tôt' });
  expect(accepted_gaps[0].gaps).toHaveLength(2);
  await expect(direction.getByText('Hausse de juin saisie trop tôt')).toBeVisible();
});

test('[P10 P11] écart après la validation : la paie voit et ne peut pas accepter, la direction accepte, la paie émet', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  await libererMois(MAI);
  await remettre();
  await amenerMois(MAI, 'Validee direction');
  await changerDu(0, 3333);
  const paie = await ouvrir(browser, RH, 'paie', ECRAN);
  await paie.locator('[data-geste="issue"]').click();
  await paie
    .getByRole('dialog')
    .getByRole('button', { name: /^Émettre/ })
    .click();
  await expect(liste(paie)).toContainText('Rf-g Paye');
  await expect(liste(paie).getByRole('button', { name: /malgré|Accepter/ })).toHaveCount(0);
  expect((await mois(MAI)).status).toBe('Validee direction');

  // La fiche est corrigée : la vérification retire la liste, elle ne laisse pas l'ancienne à l'écran.
  await remettre();
  await paie.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(paie.locator('[data-verdict]')).toContainText('Aucun écart');
  await expect(liste(paie)).toBeHidden();
  await changerDu(0, 3333);

  const direction = await ouvrir(browser, RH, 'direction', ECRAN);
  await direction.locator('[data-geste="accept_gaps"]').click();
  await liste(direction).getByRole('textbox').fill('Voulu');
  await liste(direction)
    .getByRole('button', { name: /^Accepter/ })
    .click();
  await expect.poll(async () => (await mois(MAI)).accepted_gaps.length, { timeout: 15_000 }).toBe(1);

  await paie.reload();
  await paie.locator('[data-geste="issue"]').click();
  await paie
    .getByRole('dialog')
    .getByRole('button', { name: /^Émettre/ })
    .click();
  await expect.poll(async () => (await mois(MAI)).status, { timeout: 15_000 }).toBe('Generee');

  // Émis, il ne se renvoie plus : l'écran ne le conseille plus.
  await paie.waitForLoadState();
  await expect(paie.locator('[data-mois-paie]')).toContainText('Bulletins émis');
  await changerDu(1, 4444);
  await paie.reload();
  await paie.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(liste(paie)).toContainText('corrigez sa date ; sinon, annulez tout le mois');
  await expect(liste(paie)).toContainText('ce mois ne se renvoie plus');
  await expect(liste(paie)).not.toContainText(/renvoyez le mois|renvoie le mois/i);
});
