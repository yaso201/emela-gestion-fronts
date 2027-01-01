/* Chaque métier, chaque lien de son menu : la page s'ouvre, ou dit qui elle sert. Jamais une panne qui n'en est pas une.
   Né d'une année jouée à l'écran : « Fin de l'exercice » disait « Le serveur n'a pas répondu » à la paie et à la finance. */
import { expect, test } from '@playwright/test';
import type { Compte } from './outils';
import { ESS, RH, ouvrir } from './outils';

const PANNE =
  /n['’]a pas répondu|Rechargez la page|Réessayez|Internal Server Error|Votre compte n’ouvre pas cette page/;
const METIERS: [string, string, string, Compte[]][] = [
  [
    'RH et paie',
    RH,
    '/',
    ['rh', 'gestrh', 'drh', 'paie', 'gestpaie', 'rolepayment', 'rolepayroll', 'finance', 'direction', 'admin'],
  ],
  ['comptabilité', RH, '/', ['compta', 'chefcompta', 'rolechef', 'caissiere']],
  ['espace personnel', ESS, '/', ['salarie', 'responsable', 'filiere', 'vacataire', 'direction']],
];

for (const [lieu, application, accueil, comptes] of METIERS)
  for (const compte of comptes)
    test(`${lieu}, « ${compte} » : aucun lien de son menu ne mène à une fausse panne`, async ({ browser }) => {
      test.setTimeout(120_000);
      const page = await ouvrir(browser, application, compte, accueil);
      const liens = await page
        .locator('nav a[href^="/"]')
        .evaluateAll((a) => [...new Set(a.map((l) => l.getAttribute('href')!))]);
      expect(liens.length, 'son menu').toBeGreaterThan(1);
      // La directrice RH valide et signe les courriers : son menu les lui montre (A-379).
      if (compte === 'drh') expect(liens).toContain('/courriers');
      const faux: string[] = [];
      for (const lien of liens) {
        const r = await page.goto(application + lien, { waitUntil: 'domcontentloaded' });
        const dit = (await page.locator('body').innerText()).match(PANNE)?.[0];
        if (!r?.ok() || dit || /\/(connexion|acces-refuse$)/.test(page.url()))
          faux.push(`${lien} : ${r?.status()} ${dit ?? page.url()}`);
      }
      expect(faux).toEqual([]);
      await page.context().close();
    });

test('une page du menu que le serveur ferme : elle le dit, et laisse revenir', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'rolechef', '/paie');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Votre compte n’ouvre pas cette page');
  await page.getByRole('link', { name: 'Revenir à mon accueil' }).click();
  await expect(page).toHaveURL(/\/scolarite$/);
  await page.context().close();
});
