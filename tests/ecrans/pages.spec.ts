/* Toutes les pages des deux applications, au format d'un téléphone (390 px) : rien ne déborde, le titre
   ne colle pas au bord, les icônes se voient, les dates sont françaises et aucun mot d'atelier ne reste.
   La liste vient du dossier des pages : une page nouvelle est contrôlée sans rien ajouter ici. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { Base, ESS, ouvrir, RH } from './outils';
import type { Compte } from './outils';

const LARGEUR = 390;
const pages = (application: string): string[] =>
  readdirSync(join(__dirname, '../../apps', application, 'src/pages'))
    .filter((f) => f.endsWith('.astro'))
    .map((f) => '/' + f.replace(/(^index)?\.astro$/, ''));

/** Ce que nos équipes se disent entre elles, et qu'un salarié n'a pas à lire. */
const JARGON = [
  /\b(DEC|MANDAT|CH|MEP)-[\dA-ZÔ]+/, // nos numéros
  /réf\. [A-Z]\d/,
  /\b[A-Z]{3,}(\.[A-Z_]{3,})+/, // une clé de réglage
  /\bback\b(?!-office)/i,
  /\b(doctype|custom person|self-service|endpoint|SoD|Desk|L6a|ISO 27001)\b/i,
  /provision(ing|n)/i,
  /HR-administr/i,
  /permission [A-Z]/,
];

async function controler(page: Page, adresse: string): Promise<void> {
  const vu = await page.evaluate(() => {
    const main = document.querySelector('main') ?? document.body;
    const visible = (e: Element) => e.getClientRects().length > 0;
    // Le texte des tiroirs fermés compte aussi : il s'ouvrira.
    const copie = main.cloneNode(true) as HTMLElement;
    copie.querySelectorAll('script, style').forEach((e) => e.remove());
    const milieu = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.left + r.width / 2;
    };
    const titre = [...main.querySelectorAll('h1')].find(visible);
    return {
      largeur: document.documentElement.scrollWidth,
      marge: titre ? titre.getBoundingClientRect().left : null,
      texte: (copie.textContent ?? '').replace(/\s+/g, ' '),
      icones: [...document.querySelectorAll('svg.ico, svg.ico-sm, svg.ico-lg')]
        .filter((e) => getComputedStyle(e).fill !== getComputedStyle(e).color)
        .map((e) => e.innerHTML.trim()),
      // Une icône seule au-dessus d'un texte centré l'est aussi.
      decentrees: [...main.querySelectorAll('.em-empty-icon, svg.ico-lg')]
        .filter((e) => visible(e) && e.nextElementSibling && getComputedStyle(e.parentElement!).textAlign === 'center')
        .filter((e) => getComputedStyle(e.nextElementSibling!).display !== 'inline')
        .filter((e) => Math.abs(milieu(e) - milieu(e.parentElement!)) > 1)
        .map((e) => e.parentElement!.textContent!.trim()),
      // Ouvert, un tiroir rend `main` inerte : posé dedans, ses propres boutons ne répondent plus.
      tiroirs: main.querySelectorAll('.rh-drawer').length,
      points: [...main.querySelectorAll('*')].filter((e) => !e.children.length && e.textContent!.trim() === '·').length,
    };
  });
  expect.soft(vu.largeur, `${adresse} : largeur de la page`).toBe(LARGEUR);
  if (vu.marge !== null) expect.soft(vu.marge, `${adresse} : marge du titre`).toBeGreaterThanOrEqual(16);
  expect.soft(vu.icones, `${adresse} : icônes qui n'ont pas la couleur de leur texte`).toEqual([]);
  expect.soft(vu.decentrees, `${adresse} : icônes d'état vide décentrées`).toEqual([]);
  expect.soft(vu.tiroirs, `${adresse} : tiroirs posés dans la page`).toBe(0);
  expect.soft(vu.points, `${adresse} : lignes réduites à un point`).toBe(0);
  expect.soft(vu.texte, `${adresse} : date à l'anglaise`).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
  for (const mot of JARGON) expect.soft(vu.texte, `${adresse} : mot d'atelier`).not.toMatch(mot);
}

async function parcourir(page: Page, application: string, adresses: string[]): Promise<void> {
  await page.setViewportSize({ width: LARGEUR, height: 844 });
  for (const adresse of adresses) {
    await page.goto(application + adresse);
    // Une page qui renvoie ailleurs ne serait pas contrôlée : l'essai doit le dire.
    if (adresse !== '/' && adresse !== '/connexion')
      expect.soft(new URL(page.url()).pathname, `${adresse} : la page s'ouvre`).toBe(adresse.split('?')[0]);
    await controler(page, adresse);
  }
}

test('pages du salarié sur un téléphone : largeur, marges, icônes, dates, mots', async ({ browser }) => {
  test.setTimeout(60_000);
  const base = await Base.ouvrir('gestpaie');
  const [bulletin] = await base.liste('Payroll Slip', {});
  await base.fermer();
  const page = await ouvrir(browser, ESS, 'salarie');
  await parcourir(
    page,
    ESS,
    pages('self-service').map((p) => (p === '/bulletin' ? `${p}?id=${encodeURIComponent(bulletin.name)}` : p)),
  );
});

// La direction voit tout, sauf l'ouverture des comptes et les réglages.
const AILLEURS = ['/onboarding', '/parametres'];
const PAR_COMPTE: [Compte, string[]][] = [
  ['direction', pages('rh').filter((p) => !AILLEURS.includes(p))],
  ['admin', AILLEURS],
  // Les mêmes pages, avec les boutons et les lignes propres à ces métiers.
  [
    'gestrh',
    [
      '/personnel',
      '/demandes',
      '/contrats',
      '/recrutement',
      '/separations',
      '/absences',
      '/courriers',
      '/retraite',
      '/primes',
    ],
  ],
  ['responsable', ['/cockpit', '/demandes', '/validation', '/recrutement']],
  ['gestion', AILLEURS],
  ['paie', ['/paie', '/declarations', '/retraite', '/courriers']],
  [
    'rh',
    [
      '/augmentations?preparer=1&groupe=Tous&hausse=5',
      '/vacataires',
      ...['heures', 'saisie', 'notes', 'comptes'].map((p) => `/vacataires/${p}`),
    ],
  ],
  ['drh', ['/vacataires/reglages', '/services']],
  ['finance', ['/paiement/vacataires', '/vacataires/notes', '/vacataires/registre', '/vacataires/comptes']],
];
for (const [compte, adresses] of PAR_COMPTE) {
  test(`pages RH sur un téléphone, compte « ${compte} » : largeur, marges, icônes, dates, mots`, async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    const base = await Base.ouvrir('gestrh');
    const [fiche] = await base.liste('Employee', { user_id: 'rf-g-salarie@exemple.test' });
    await base.fermer();
    const page = await ouvrir(browser, RH, compte);
    await parcourir(
      page,
      RH,
      adresses.map((p) => (p === '/fiche' ? `${p}?id=${encodeURIComponent(fiche.name)}` : p)),
    );
  });
}
