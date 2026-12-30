/* Les écrans de la paie se lisent sur un téléphone comme sur un grand écran, au clavier, et le compte rendu dit
   tout : un code inconnu, une longue liste, rien du tout. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, Base, ouvrir, RH } from './outils';

const AVRIL = { period_year: '2027', period_month: '04' };
const LARGEURS = [
  ['téléphone', 360],
  ['grand écran', 1366],
] as const;

/** Ce qui dépasse à droite, dans la page ou dans le tiroir ouvert. */
const debordements = (ecran: Page): Promise<string[]> =>
  ecran.evaluate(async () => {
    const tiroir = document.querySelector('.rh-drawer.is-open');
    await Promise.all((tiroir?.getAnimations() ?? []).map((a) => a.finished)); // il a fini de glisser
    const zones = [document.querySelector('main')!, tiroir].filter((z) => !!z);
    const trop: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth)
      trop.push(`la page : ${document.documentElement.scrollWidth}`);
    for (const zone of zones) {
      const bord = Math.min(zone.getBoundingClientRect().right, innerWidth) + 1;
      for (const e of zone.querySelectorAll<HTMLElement>('*')) {
        if (e.closest('.em-table-wrap') || !e.checkVisibility()) continue;
        const { right, width } = e.getBoundingClientRect();
        // Une carte coupe ce qui la dépasse : la page ne s'élargit pas, mais le bouton est tronqué.
        const carte = e.parentElement?.closest('.rh-card');
        const limite = Math.min(bord, carte ? carte.getBoundingClientRect().right : bord);
        if (width && right > limite)
          trop.push(`${e.tagName}.${e.className} : ${Math.round(right)} > ${Math.round(limite)}`);
      }
    }
    return trop;
  });

for (const [nom, width] of LARGEURS)
  test(`[P10 P11] ${nom} : rien ne déborde, ni dans les pages ni dans les tiroirs`, async ({ browser }) => {
    test.setTimeout(60_000);
    await amenerMois(AVRIL, 'Validee finance');
    const base = await Base.ouvrir('gestpaie');
    const [{ name: paye }] = await base.liste('Employee', { user_id: 'rf-g-paye@exemple.test' });
    await base.fermer();
    for (const [compte, chemins] of [
      [
        'gestpaie',
        [
          '/paie?mois=2027-04',
          '/paie?mois=2028-10',
          '/paie?mois=2028-09',
          '/paie/controle?mois=2027-04',
          `/primes?pour=${paye}`,
        ],
      ],
      ['direction', ['/validation?mois=2027-04']],
    ] as const) {
      const ecran = await ouvrir(browser, RH, compte);
      await ecran.setViewportSize({ width, height: 800 });
      for (const chemin of chemins) {
        await ecran.goto(RH + chemin);
        const plies = ecran.locator('main details:not([open]):visible > summary');
        while (await plies.count()) await plies.first().click();
        expect(await debordements(ecran), `${chemin} à ${width} px`).toEqual([]);
        for (const bouton of await ecran.locator('main [data-drawer-open]:visible').all()) {
          await bouton.click();
          await expect(ecran.locator('.rh-drawer.is-open')).toBeInViewport({ ratio: 0.9 });
          expect(await debordements(ecran), `${chemin}, « ${await bouton.innerText()} »`).toEqual([]);
          await ecran.keyboard.press('Escape');
          await expect(ecran.locator('.rh-drawer.is-open')).toHaveCount(0);
        }
      }
      await ecran.context().close();
    }
  });

test('[P10] compte rendu : un code inconnu se lit, une longue liste se replie avec son nombre exact', async ({
  browser,
}) => {
  const ecran = await ouvrir(browser, RH, 'paie', '/paie?mois=2028-10');
  await expect(ecran.getByRole('link', { name: '13 laissés de côté, 0 à vérifier' })).toBeVisible();
  const rapport = ecran.locator('[data-rapport]');
  await expect(rapport.getByText('Rf-g Personne 10', { exact: true })).toBeVisible();
  await expect(rapport.getByText('Rf-g Personne 11', { exact: true })).toBeHidden();
  await rapport.getByText('Tout afficher : 3 de plus, 13 en tout').click();
  await expect(rapport.getByText('Rf-g Personne 11', { exact: true })).toBeVisible();
  await expect(rapport).toContainText('Une raison que l’écran ne connaît pas encore (CODE_NOUVEAU)');
  await expect(rapport).toContainText('ne demandez rien à la personne');
  await expect(rapport).toContainText('prévenez la paie si elle revient un jour');
  await expect(rapport).toContainText('ne ressaisissez pas ces heures : demandez un rappel');
});

test('[P10] compte rendu vide : il le dit', async ({ browser }) => {
  const ecran = await ouvrir(browser, RH, 'paie', '/paie?mois=2028-11');
  await expect(ecran.locator('[data-rapport]')).toContainText('Rien à signaler');
  await expect(ecran.getByRole('link', { name: /personne n’est laissé de côté/ })).toBeVisible();
});

test('[P07] un mois pas encore ouvert : « Validations » le dit et laisse en choisir un autre', async ({ browser }) => {
  const ecran = await ouvrir(browser, RH, 'finance', '/validation?mois=2028-09');
  await expect(ecran.getByText('Mois pas ouvert : septembre 2028')).toBeVisible();
  await ecran.getByLabel('Mois', { exact: true }).selectOption('10');
  await ecran.getByRole('button', { name: 'Voir' }).click();
  await expect(ecran.getByRole('heading', { name: 'octobre 2028' })).toBeVisible();
});

test('[P11] clavier : un tiroir fermé ne prend pas le curseur ; ouvert, il le garde et le rend', async ({
  browser,
}) => {
  await amenerMois(AVRIL, 'Validee direction');
  const ecran = await ouvrir(browser, RH, 'gestpaie', '/paie?mois=2027-04');
  const ou = () => ecran.evaluate(() => !!document.activeElement?.closest('.rh-drawer'));
  for (let i = 0; i < 45; i++) {
    await ecran.keyboard.press('Tab');
    expect(await ou(), `tabulation ${i + 1}, tiroirs fermés`).toBe(false);
  }
  const bouton = ecran.locator('[data-geste="issue"]');
  await bouton.focus();
  await ecran.keyboard.press('Enter');
  for (let i = 0; i < 6; i++) {
    await ecran.keyboard.press('Tab');
    expect(await ou(), `tabulation ${i + 1}, tiroir ouvert`).toBe(true);
  }
  await ecran.keyboard.press('Escape');
  await expect(bouton).toBeFocused();
});

test('[P10] les bulletins du mois : toute la liste, un PDF, et une liste trop courte se dit', async ({ browser }) => {
  test.setTimeout(60_000);
  const campagne = await amenerMois(AVRIL, 'Validee finance');
  const base = await Base.ouvrir('gestpaie');
  const attendus = await base.liste('Payroll Slip', { payroll_run: campagne });
  await base.fermer();
  const ecran = await ouvrir(browser, RH, 'gestpaie', '/paie?mois=2027-04');
  const carte = ecran.locator('[data-bulletins]');
  await ecran.getByRole('button', { name: 'Afficher les montants' }).click();
  await expect(carte.locator('tbody tr')).toHaveCount(attendus.length);
  await expect(carte).not.toContainText('Votre compte ne voit');
  const lien = await carte
    .getByRole('link', { name: /Voir le bulletin/ })
    .first()
    .getAttribute('href');
  const entete = await ecran.evaluate(async (adresse) => (await (await fetch(adresse)).text()).slice(0, 4), lien!);
  expect(entete).toBe('%PDF');

  // Le serveur ne rend que ce que le compte peut lire : un, puis aucun.
  for (const [garde, texte] of [
    [1, `Votre compte ne voit que 1 bulletin sur ${attendus.length}`],
    [0, `Votre compte ne voit aucun des ${attendus.length} bulletins`],
  ] as const) {
    await ecran.route('**/api/paie/bulletins?*', async (route) => {
      const reponse = await route.fetch();
      const lu = await reponse.json();
      await route.fulfill({ response: reponse, json: { ...lu, bulletins: lu.bulletins.slice(0, garde) } });
    });
    await ecran.reload();
    await ecran.getByRole('button', { name: 'Afficher les montants' }).click();
    await expect(carte).toContainText(texte);
    await ecran.unroute('**/api/paie/bulletins?*');
  }
});
