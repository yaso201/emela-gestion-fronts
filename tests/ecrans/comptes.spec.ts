/* Les comptes : un mot de passe perdu, un métier retiré, un compte fermé puis rouvert.
   Le courriel part pour de vrai, vers une boîte ouverte ici, sur la machine. Il part par un travail de fond : le bench
   a besoin d'un ouvrier, `bench worker --queue short`, et d'un site qui n'est pas muet, `donnees.py … --courriel`. Ni clé ni mot de passe ne doit paraître dans un échec : on
   compare, et on n'attend que vrai ou faux. */
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { adresse, aller, attendreRefus, Base, ESS, motDePasse, ouvrir, RH, sessionVivante } from './outils';
import { ouvrirBoite } from './boite';

/** Le lien du dernier courriel reçu par ce compte. */
async function lienRecu(pour: string, deja: number): Promise<string> {
  const venus = () => boite.courriels.filter((c) => c.pour === pour).slice(deja);
  // Les frais du jeu d'essai s'annoncent d'abord au campus, un par un : le courriel attend derrière eux.
  await expect
    .poll(() => venus().length, { message: 'le courriel n’arrive pas : l’ouvrier tourne-t-il ?', timeout: 90_000 })
    .toBe(1);
  const [, lien] = /href="([^"]+#[^"]+)"/.exec(venus()[0].texte) ?? [];
  expect(Boolean(lien), 'le courriel porte un lien').toBe(true);
  return lien.replace(/&amp;/g, '&');
}

let admin: Base;
let boite: Awaited<ReturnType<typeof ouvrirBoite>>;
const courriel = (allume: 0 | 1) =>
  admin.modifier('Email Account', 'Parcours', { enable_outgoing: allume, default_outgoing: allume });
test.beforeAll(async () => {
  boite = await ouvrirBoite();
  admin = await Base.ouvrir('admin');
});
test.afterAll(async () => {
  await admin.fermer();
  await boite.fermer();
});

const neuve = async (browser: Browser, chemin: string): Promise<Page> => {
  const page = await (await browser.newContext()).newPage();
  await page.goto(chemin);
  return page;
};
async function demander(
  browser: Browser,
  application: string,
  pour: string,
): Promise<{ texte: string; delai: number }> {
  const page = await neuve(browser, `${application}/connexion`);
  await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click();
  await page.getByLabel('Email professionnel').fill(pour);
  const debut = Date.now();
  await page.getByRole('button', { name: 'Recevoir un lien' }).click();
  await expect(page.getByRole('status').first()).toContainText('Si cette adresse a un compte');
  const delai = Date.now() - debut;
  expect(page.url()).toBe(`${application}/mot-de-passe?demande=1`);
  return { texte: await page.locator('main').innerText(), delai };
}
async function choisir(page: Page, nouveau: string, encore = nouveau): Promise<void> {
  await page.getByLabel('Nouveau mot de passe').fill(nouveau);
  await page.getByLabel('Le même, encore une fois').fill(encore);
  await page.getByRole('button', { name: 'Enregistrer' }).click();
}

test('[T10] mot de passe perdu : un inconnu n’apprend rien, le lien sert une fois, les sessions d’avant se ferment', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  // Courriel non réglé : la page le dit avant de demander quoi que ce soit.
  await courriel(0);
  const muette = await neuve(browser, `${ESS}/mot-de-passe`);
  await expect(muette.getByRole('alert').first()).toContainText('Voyez l’administrateur du système');
  await expect(muette.getByLabel('Email professionnel')).toHaveCount(0);
  await courriel(1);

  const qui = adresse('oublieux');
  const avant = await ouvrir(browser, RH, 'oublieux', '/paie');
  const sid = (await avant.context().cookies()).find((c) => c.name === 'sid')!.value;
  const inconnu = await demander(browser, RH, 'personne@exemple.test');
  const connu = await demander(browser, RH, qui);
  expect(connu.texte).toBe(inconnu.texte);
  expect(Math.abs(connu.delai - inconnu.delai)).toBeLessThan(1000);
  const lien = await lienRecu(qui, 0);

  const nouveau = `Essai-${randomBytes(15).toString('base64url')}-7k`;
  const sorties: string[] = [];
  const page = await (await browser.newContext()).newPage();
  page.on('request', (r) => sorties.push(r.url(), JSON.stringify(r.headers())));
  page.on('console', (m) => sorties.push(m.text()));
  try {
    await page.goto(lien);
    const cle = lien.split('#')[1];
    await expect(page.getByLabel('Nouveau mot de passe')).toBeFocused();
    expect(page.url()).toBe(`${ESS}/mot-de-passe`);
    await choisir(page, nouveau, 'autre chose');
    await expect(page.getByRole('alert')).toContainText('ne sont pas les mêmes');
    await choisir(page, 'motdepasse');
    await expect(page.getByRole('alert')).toContainText('trop facile');
    await choisir(page, nouveau);
    await expect(page.getByRole('status').last()).toContainText('Votre mot de passe est changé');
    expect(
      (await page.context().cookies()).some((c) => c.name === 'sid'),
      'le lien ne connecte personne',
    ).toBe(false);
    expect(await sessionVivante(sid), 'la session d’avant est fermée').toBe(false);
    expect(sorties.some((s) => s.includes(cle) || s.includes(nouveau))).toBe(false);

    await page.getByRole('link', { name: 'Revenir à la connexion' }).click();
    await aller(page, `${RH}/connexion`);
    await page.locator('#usr').fill(qui);
    await page.locator('#pwd').fill(nouveau);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await page.waitForURL((u) => !/connexion|api/.test(u.pathname));

    // Le même lien, une seconde fois ; puis un lien inventé : la même phrase.
    for (const adresseLien of [lien, `${ESS}/mot-de-passe#invente`]) {
      const encore = await neuve(browser, adresseLien);
      await choisir(encore, `${nouveau}-2`);
      await expect(encore.getByRole('alert')).toContainText('Ce lien ne sert plus');
      await expect(encore.getByRole('link', { name: 'Demander un autre lien' })).toBeVisible();
    }
  } finally {
    // Tant que le courriel part, nul ne pose le mot de passe d'un autre : on l'éteint, le temps de rendre l'ancien.
    await courriel(0);
    await admin.modifier('User', qui, { new_password: motDePasse('oublieux') });
    await courriel(1);
  }
  expect(
    (await admin.liste('Email Queue', { message: ['like', '%mot-de-passe%'] }, ['name'])).length,
    'le lien reste dans la file',
  ).toBe(0);
});

/** Cherche la personne par son nom, et ouvre sa page. */
async function fiche(page: Page, nom: string): Promise<void> {
  await page.getByLabel('Son nom, ou son adresse').fill(nom);
  await page.getByRole('button', { name: 'Chercher' }).click();
  await page
    .locator('#trouves')
    .getByRole('link', { name: new RegExp(`${nom}(?!\\p{L})`, 'u') })
    .click();
  await expect(page.locator('[data-compte] h2')).toContainText(nom);
}
async function confirmer(page: Page, bouton: string, motif: string): Promise<void> {
  const tiroir = page.locator('.rh-drawer.is-open');
  await tiroir.getByLabel('Pourquoi ?').fill(motif);
  await tiroir.getByRole('button', { name: bouton, exact: true }).click();
}

test('[T11] retirer un métier : l’onglet d’à côté n’écrit plus, et la page dit ce qui reste', async ({ browser }) => {
  test.setTimeout(60_000);
  const partant = await ouvrir(browser, RH, 'partant', '/primes');
  await expect(partant.locator('main')).toBeVisible();
  const page = await ouvrir(browser, RH, 'gestion', '/comptes');
  await fiche(page, 'Partant');
  expect(page.url()).toMatch(/\/comptes\?compte=[0-9a-f]{20}$/);
  await expect(page.locator('[data-metier]')).toHaveCount(2);

  await page.getByRole('button', { name: 'Retirer : Prépare la paie' }).click();
  const tiroir = page.locator('.rh-drawer.is-open');
  await expect(tiroir).toContainText('Cette personne peut encore agir comme « Gestionnaire RH »');
  await tiroir.getByRole('button', { name: 'Retirer', exact: true }).click();
  await attendreRefus(page, /Pourquoi/);
  await confirmer(page, 'Retirer', 'Change de poste');
  await expect(page.locator('[data-suite]')).toContainText('« Prépare la paie » est retiré, tout de suite');
  await expect(page.locator('[data-suite]')).toContainText('peut encore agir comme « Gestionnaire RH »');
  await expect(page.locator('[data-metier]')).toHaveCount(1);
  await expect(page.locator('[data-geste-fait]')).toContainText('Change de poste');

  const rendu = await partant.evaluate(async () => {
    const r = await fetch('/api/primes/affecter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prime: 'X', salarie: 'X', depuis: '2026-12', valeur: '1000' }),
    });
    return r.ok && !r.redirected; // renvoyé à la connexion : rien n’est écrit
  });
  expect(rendu, 'l’onglet resté ouvert écrit encore').toBe(false);
  await partant.reload();
  await expect(partant).toHaveURL(/\/connexion/);
});

test('fermer, puis rouvrir : jamais la même personne, et la page le dit avant', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await ouvrir(browser, RH, 'admin', '/comptes');
  await fiche(page, 'Partant');
  await page.getByRole('button', { name: 'Fermer le compte' }).click();
  const tiroir = page.locator('.rh-drawer.is-open');
  await expect(tiroir).toContainText('Un autre administrateur pourra le rouvrir');
  await expect(tiroir).toContainText('Sa paie ne bouge pas');
  await confirmer(page, 'Fermer le compte', 'A quitté l’université');
  await expect(page.locator('[data-suite]')).toContainText('Le compte est fermé');
  await expect(page.locator('[data-compte]')).toContainText('jamais la personne qui l’a fermé');
  await expect(page.getByRole('button', { name: 'Rouvrir le compte' })).toHaveCount(0);

  const dehors = await neuve(browser, `${RH}/connexion`);
  await dehors.locator('#usr').fill(adresse('partant'));
  await dehors.locator('#pwd').fill(motDePasse('partant'));
  await dehors.getByRole('button', { name: 'Se connecter' }).click();
  await expect(dehors.getByRole('alert')).toBeVisible();

  const autre = await ouvrir(browser, RH, 'admin2', new URL(page.url()).pathname + new URL(page.url()).search);
  await autre.getByRole('button', { name: 'Rouvrir le compte' }).click();
  await expect(autre.locator('.rh-drawer.is-open')).toContainText('Rouvert, ce compte redonne :');
  await confirmer(autre, 'Rouvrir le compte', 'Revient en janvier');
  await expect(autre.locator('[data-suite]')).toContainText('avec ses métiers d’avant');
  await expect(autre.locator('[data-geste-fait]').first()).toContainText('Compte rouvert');
});

test('la revue : la direction note « à retirer », l’administration retire, la revue dit qui et quand', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const direction = await ouvrir(browser, RH, 'direction', '/audit-acces');
  await expect(direction.locator('[data-endormis]')).toContainText('Endormi');
  await direction
    .locator('[data-endormis]')
    .getByRole('link', { name: /Endormi/ })
    .click();
  await expect(direction.getByRole('button', { name: /^Retirer|Fermer le compte/ })).toHaveCount(0);
  await direction.getByRole('button', { name: 'À retirer : Gestionnaire RH' }).click();
  await confirmer(direction, 'Noter « à retirer »', 'Ne vient plus');
  await expect(direction.locator('[data-marque]')).toContainText('Ne vient plus');

  const page = await ouvrir(browser, RH, 'admin', '/audit-acces');
  const ligne = page.locator('tr', { hasText: 'Endormi' });
  await expect(ligne).toContainText('Gestionnaire RH : à retirer');
  await ligne.getByRole('link').click();
  await page.getByRole('button', { name: 'Retirer : Gestionnaire RH' }).click();
  await confirmer(page, 'Retirer', 'Revue de décembre');
  await expect(page.locator('[data-suite]')).toContainText('Aucun métier ne lui reste');
  await page.goto(`${RH}/audit-acces`);
  await expect(page.locator('[data-gestes] li').first()).toContainText('Métier retiré : Gestionnaire RH');
  await expect(page.locator('[data-gestes] li').nth(1)).toContainText('À retirer : Gestionnaire RH');
});

test('ouvrir un compte : chaque métier dit ce qu’il permet, et la RH ne voit que les siens', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'admin', '/onboarding');
  const metiers = page.locator('.ob-metier:visible');
  await expect(metiers).toHaveCount(11);
  for (const m of ['Payment User', 'Payment Manager'])
    await expect(metiers.filter({ has: page.locator(`[value="${m}"]`) })).toContainText('Pas la même personne');
  for (const m of await metiers.all()) await expect(m.locator('.ob-permet')).not.toBeEmpty();
  // Un refus dit ce qui manque, pas « échec ».
  await page.getByLabel('Nom complet').fill('Rf-g Sans dossier');
  await page.getByLabel('E-mail (identifiant)').fill('rf-g-sans-dossier@lanem.bj');
  await page.getByRole('checkbox', { name: /^Comptable/ }).check();
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(page.getByText(/indiquez le matricule.*Aucun compte n’est ouvert/)).toBeVisible();

  const rh = await ouvrir(browser, RH, 'gestion', '/onboarding');
  await expect(rh.locator('.ob-metier:visible')).toHaveCount(3);
  await expect(rh.getByRole('checkbox', { name: /Valide et paie|Direction/ })).toHaveCount(0);
});

test('son propre compte : aucun geste ; un comptable n’entre pas', async ({ browser }) => {
  const page = await ouvrir(browser, RH, 'admin', '/comptes');
  await fiche(page, 'Rf-g Admin');
  await expect(page.locator('[data-soi]')).toBeVisible();
  await expect(page.locator('[data-compte] button')).toHaveCount(0);
  // Le serveur dit non, même si l'on force l'écran.
  const rendu = await page.evaluate(async (compte) => {
    const r = await fetch('/api/comptes/geste', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ geste: 'fermer', compte, motif: 'Essai' }),
    });
    return { statut: r.status, texte: (await r.json()).error };
  }, adresse('admin'));
  expect(rendu).toEqual({ statut: 403, texte: expect.stringContaining('ses propres droits') });

  const compta = await ouvrir(browser, RH, 'compta', '/comptes');
  await expect(compta).toHaveURL(/\/acces-refuse$/);
});
