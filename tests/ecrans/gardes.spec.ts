/* Les gardes des deux applications : une adresse écrite autrement n'ouvre rien de plus, et la déconnexion ferme
   vraiment la session, à l'écran comme sur le serveur. */
import { readdirSync } from 'node:fs';
import { request as demander } from 'node:http';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { amenerMois, Base, ESS, ouvrir, RH, sessionVivante } from './outils';

const PAGES = join(__dirname, '../../apps/rh/src/pages');
/** Les routes viennent du dossier : une route nouvelle est éprouvée sans rien ajouter ici. */
const ROUTES = (readdirSync(PAGES, { recursive: true }) as string[])
  .filter((f) => /\.(astro|ts)$/.test(f))
  .map((f) => '/' + f.replace(/(^|\/)index\.astro$/, '').replace(/\.(astro|ts)$/, ''))
  .filter((r) => !['/connexion', '/acces-refuse', '/api/login', '/api/logout'].includes(r));

const encoder = (r: string) => r.replace(/[a-z](?=[^/]*$)/, (l) => `%${l.charCodeAt(0).toString(16)}`);
const VARIANTES: Record<string, (r: string) => string> = {
  'barre finale': (r) => `${r}/`,
  'deux barres finales': (r) => `${r}//`,
  'double barre au début': (r) => `/${r}`,
  'double barre au milieu': (r) => r.replace(/(.)\/([^/]*)$/, '$1//$2'),
  majuscule: (r) => r.replace(/[a-z](?=[^/]*$)/, (l) => l.toUpperCase()),
  'lettre encodée': encoder,
  'encodée deux fois': (r) => encoder(r).replace('%', '%25'),
  'barre encodée': (r) => r.replace(/(.)\/([^/]*)$/, '$1%2F$2'),
  'faux fichier': (r) => `${r}/x.css`,
  'extension ajoutée': (r) => `${r}.html`,
  'point inutile': (r) => r.replace(/\/([^/]*)$/, '/./$1'),
};

/** Envoie l'adresse telle quelle : un navigateur la corrigerait avant de partir. */
const envoyer = (chemin: string, cookie: string, methode: 'GET' | 'POST') =>
  new Promise<{ status: number; vers: string; corps: string }>((ok, ko) => {
    const { hostname, port } = new URL(RH);
    const r = demander(
      {
        hostname,
        port,
        path: chemin,
        method: methode,
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      },
      (rep) => {
        let corps = '';
        rep.on('data', (d) => (corps += d));
        rep.on('end', () => ok({ status: rep.statusCode ?? 0, vers: rep.headers.location ?? '', corps }));
      },
    );
    r.on('error', ko);
    r.end(methode === 'POST' ? '{}' : undefined);
  });
/** Le cookie de session est « Secure » : demandé pour une adresse en http, il ne serait pas rendu. */
const sidDe = async (ecran: Page): Promise<string> =>
  (await ecran.context().cookies()).find((c) => c.name === 'sid')!.value;
const cookieDe = async (ecran: Page) => `sid=${await sidDe(ecran)}`;

test('[P10] une adresse écrite autrement n’ouvre aucune route gardée', async ({ browser }) => {
  test.setTimeout(300_000); // 1 min 42 seul : la moindre charge à côté le faisait tomber
  let fermees = 0;
  for (const compte of ['responsable', 'direction', 'paye'] as const) {
    const ecran = await ouvrir(browser, RH, compte);
    const cookie = await cookieDe(ecran);
    for (const route of ROUTES)
      for (const methode of route.startsWith('/api/') ? (['GET', 'POST'] as const) : (['GET'] as const)) {
        const refusee = (r: { status: number; vers: string }) =>
          r.status === 403 || (r.status === 302 && /^\/(acces-refuse|connexion)/.test(r.vers));
        if (!refusee(await envoyer(route, cookie, methode))) continue;
        fermees++;
        await Promise.all(
          Object.entries(VARIANTES).map(async ([nom, ecrire]) => {
            const r = await envoyer(ecrire(route), cookie, methode);
            const renvoi = r.status >= 300 && r.status < 400 && r.status !== 304;
            expect
              .soft(
                refusee(r) || r.status === 404 || renvoi,
                `${compte}, ${methode} ${ecrire(route)} (${nom}) : ${r.status}`,
              )
              .toBe(true);
          }),
        );
      }
    await ecran.context().close();
  }
  expect(fermees).toBeGreaterThan(40);
});

test('[P10] les montants de chacun restent fermés à qui ne fait pas la paie, quelle que soit l’adresse', async ({
  browser,
}) => {
  const campagne = await amenerMois({ period_year: '2027', period_month: '04' }, 'Validee finance');
  const base = await Base.ouvrir('gestpaie');
  const [{ name: bulletin }] = await base.liste('Payroll Slip', { payroll_run: campagne });
  await base.fermer();
  for (const compte of ['responsable', 'compta'] as const) {
    const cookie = await cookieDe(await ouvrir(browser, RH, compte));
    for (const [route, suite] of [
      ['/api/paie/bulletins', `?campagne=${campagne}`],
      ['/api/paie/bulletin-pdf', `?id=${bulletin}`],
    ])
      for (const [nom, ecrire] of [['telle quelle', (r: string) => r] as const, ...Object.entries(VARIANTES)]) {
        const r = await envoyer(ecrire(route) + suite, cookie, 'GET');
        expect.soft(r.status, `${compte}, ${route}, ${nom}`).toBeGreaterThanOrEqual(300);
        expect.soft(r.corps, `${compte}, ${route}, ${nom}`).not.toMatch(/net_salary|%PDF/);
      }
  }
});

for (const [nom, application, compte, chemin] of [
  ['salarié', ESS, 'paye', '/bulletins'],
  ['RH', RH, 'gestpaie', '/primes'],
] as const)
  test(`[P11] ${nom} : la déconnexion ferme la session du serveur, et « Précédent » ne remontre rien`, async ({
    browser,
  }) => {
    const ecran = await ouvrir(browser, application, compte);
    if (application === ESS) await ecran.setViewportSize({ width: 390, height: 800 }); // son bouton est dans la barre du téléphone
    const sid = await sidDe(ecran);
    // Un jeton de session existe dès la première écriture : c'est lui que Frappe exige alors pour fermer.
    await sessionVivante(sid, true);
    const rep = await ecran.goto(application + chemin);
    expect(rep!.headers()['cache-control']).toContain('no-store');
    await expect(ecran.locator('h1')).toBeVisible();
    // Sur un téléphone, celui de la barre est le premier ; l'autre attend dans le menu replié.
    await ecran.getByRole('button', { name: 'Se déconnecter' }).first().click();
    await ecran.waitForURL(/\/connexion/);
    expect(await sessionVivante(sid)).toBe(false);
    await ecran.goBack();
    await expect(ecran).toHaveURL(/\/connexion/);
  });
