/* Le premier jour, d'un site vide à la première paie et au premier encaissement, sans ouvrir le bureau. Un administrateur existe, et
   personne d'autre (banc/naitre.sh). Chaque personne reçoit un vrai courriel et choisit son mot de passe. Il se joue une fois par naissance. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { adresse, Base, choisirCaisse, ESS, motDePasse, ouvrir, RH } from '../ecrans/outils';
import type { Compte } from '../ecrans/outils';
import { ouvrirBoite } from '../ecrans/boite';
import type { Boite } from '../ecrans/boite';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const maintenant = new Date();
const AN = maintenant.getFullYear();
const MOIS = `${AN}-${String(maintenant.getMonth() + 1).padStart(2, '0')}`;
const AVIS = 'Lettre fictive de l’expert-comptable';

const tiroir = (page: Page) => page.locator('.rh-drawer.is-open');
const ligne = (page: Page, nom: string) => page.locator(`[data-reglage="${nom}"]`);
const envoyer = async (page: Page, geste: string): Promise<void> => {
  await page.locator(`[data-envoyer="${geste}"]`).click();
  await expect(tiroir(page)).toHaveCount(0);
};
const date = (iso: string) => iso.split('-').reverse().join('/');

let boite: Boite;
/** Une fenêtre par personne, gardée d'une étape à l'autre. */
const fenetres = new Map<Compte, Page>();
test.beforeAll(async () => {
  boite = await ouvrirBoite();
});
test.afterAll(async () => {
  await boite.fermer();
});

const chez = async (browser: Browser, qui: Compte, chemin: string): Promise<Page> => {
  const page = fenetres.get(qui) ?? (await ouvrir(browser, RH, qui, chemin));
  fenetres.set(qui, page);
  await page.goto(RH + chemin);
  return page;
};

/** Elle suit le lien reçu par courriel, et choisit son mot de passe. */
async function choisirSonMotDePasse(browser: Browser, qui: Compte): Promise<void> {
  const venu = () => boite.courriels.find((c) => c.pour === adresse(qui) && /href="[^"]+#[^"]+"/.test(c.texte));
  await expect
    .poll(() => Boolean(venu()), { message: `l’invitation de ${qui} n’arrive pas`, timeout: 90_000 })
    .toBe(true);
  const [, lien] = /href="([^"]+#[^"]+)"/.exec(venu()!.texte)!;
  const page = await (await browser.newContext()).newPage();
  await page.goto(lien.replace(/&amp;/g, '&'));
  await page.getByLabel('Nouveau mot de passe').fill(motDePasse(qui));
  await page.getByLabel('Le même, encore une fois').fill(motDePasse(qui));
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('status').last()).toContainText('Votre mot de passe est changé');
  await page.context().close();
}

type Embauche = {
  compte: Compte;
  nom: string;
  fonction: string;
  salaire: string;
  payer: 'Bank' | 'Mobile Money' | 'Cash';
};
const GENS: Embauche[] = [
  {
    compte: 'drh',
    nom: 'Rf-g Ressources',
    fonction: 'Personnel administratif et technique',
    salaire: '400 000',
    payer: 'Bank',
  },
  {
    compte: 'gestpaie',
    nom: 'Rf-g Prepare',
    fonction: 'Finance et comptabilité',
    salaire: '300 000',
    payer: 'Mobile Money',
  },
  { compte: 'finance', nom: 'Rf-g Finance', fonction: 'Finance et comptabilité', salaire: '450 000', payer: 'Bank' },
  { compte: 'compta', nom: 'Rf-g Comptable', fonction: 'Finance et comptabilité', salaire: '300 000', payer: 'Bank' },
  { compte: 'chefcompta', nom: 'Rf-g Chef', fonction: 'Finance et comptabilité', salaire: '350 000', payer: 'Bank' },
  { compte: 'caissiere', nom: 'Rf-g Caisse', fonction: 'Finance et comptabilité', salaire: '150 000', payer: 'Cash' },
];
const METIERS: Partial<Record<Compte, RegExp[]>> = {
  drh: [/^Gestionnaire RH/, /^Responsable RH/],
  gestpaie: [/^Prépare la paie/],
  finance: [/^Valide et paie/, /^Responsable comptable/], // un prix se relit à deux
  compta: [/^Comptable/],
  chefcompta: [/^Responsable comptable/],
  caissiere: [/^Tient la caisse du guichet/],
};
const matricules = new Map<Compte, string>();

/** Demandé, accordé par la direction, le dossier et le contrat écrits, le contrat approuvé par une autre personne. */
async function embaucher(browser: Browser, qui: Embauche, par: Compte, accorde: Compte): Promise<void> {
  let page = await chez(browser, par, '/recrutement');
  await page.getByLabel('Nom du candidat').fill(qui.nom);
  await page.getByRole('button', { name: 'Soumettre la demande' }).click();
  await expect(page.locator('.ob-row', { hasText: qui.nom })).toContainText('Vous avez initié cette demande');
  page = await chez(browser, accorde, '/recrutement');
  await page.locator('.ob-row', { hasText: qui.nom }).getByRole('button', { name: 'Valider' }).click();
  await expect(page.locator('.ob-row', { hasText: qui.nom })).toContainText('Validée');

  page = await chez(browser, par, '/onboarding');
  await page.getByRole('button', { name: `Créer le dossier de ${qui.nom}` }).click();
  const t = page.getByRole('dialog', { name: 'Créer le dossier' });
  await t.getByLabel('Genre').selectOption({ label: 'Femme' });
  await t.getByLabel('Date de naissance').fill('1990-05-12');
  await t.getByLabel('Sa fonction').selectOption({ label: qui.fonction });
  await t.getByLabel(/^Adresse de messagerie/).fill(adresse(qui.compte)); // son compte s'ouvrira à cette adresse, et à elle seule
  await t.getByLabel('Sorte de contrat').selectOption('CDI');
  await t.getByLabel('Premier jour').fill(`${MOIS}-01`);
  await t.getByLabel('Salaire de base par mois, en francs').fill(qui.salaire);
  await t.getByLabel('Comment la payer').selectOption(qui.payer);
  if (qui.payer === 'Bank') {
    await t.getByLabel('Banque', { exact: true }).fill('Banque fictive A');
    await t.getByLabel('Numéro de compte').fill(`FICTIF-${qui.compte}`);
  }
  if (qui.payer === 'Mobile Money') {
    await t.getByLabel('Opérateur').selectOption('MTN');
    await t.getByLabel('Numéro de mobile money').fill('01 61 00 00 01');
  }
  await t.getByRole('button', { name: 'Créer le dossier' }).click();
  await expect(tiroir(page)).toHaveCount(0);
  await expect(page.locator('[data-embauche]', { hasText: qui.nom })).toContainText('attend l’accord');
  // Son matricule se lit sous son nom : il servira à ouvrir son compte.
  const texte = await page.locator('[data-embauche]', { hasText: qui.nom }).innerText();
  matricules.set(qui.compte, /EMP-\d+/.exec(texte)![0]);

  page = await chez(browser, accorde, '/onboarding');
  await page
    .locator('[data-embauche]', { hasText: qui.nom })
    .getByRole('button', { name: /^Approuver/ })
    .click();
  await page
    .getByRole('dialog', { name: 'Approuver le contrat' })
    .getByRole('button', { name: 'Approuver ce contrat' })
    .click();
  await expect(tiroir(page)).toHaveCount(0);
}

async function ouvrirLeCompte(browser: Browser, qui: Embauche): Promise<void> {
  const page = await chez(browser, 'admin', '/onboarding');
  await page.getByLabel('Nom complet').fill(qui.nom);
  await page.getByLabel('E-mail (identifiant)').fill(adresse(qui.compte));
  await page.getByLabel(/Son matricule/).fill(matricules.get(qui.compte)!);
  for (const metier of [/^Salarié/, ...METIERS[qui.compte]!])
    await page.getByRole('checkbox', { name: metier }).check();
  await page.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(page.getByText(`Compte créé : ${adresse(qui.compte)}`)).toBeVisible();
  await choisirSonMotDePasse(browser, qui.compte);
}

/** L'administration demande, la direction accorde. */
async function regler(
  browser: Browser,
  nom: string,
  geste: string,
  remplir: (t: ReturnType<typeof tiroir>) => Promise<unknown>,
): Promise<void> {
  const admin = await chez(browser, 'admin', '/parametres');
  await ligne(admin, nom)
    .getByRole('button', { name: /^Demander un changement/ })
    .click();
  await remplir(tiroir(admin));
  if (await tiroir(admin).getByLabel('À partir du').isVisible())
    await tiroir(admin).getByLabel('À partir du').fill(`${MOIS}-01`);
  await tiroir(admin).getByLabel('D’après quoi ?').fill(AVIS);
  await envoyer(admin, geste);
  const direction = await chez(browser, 'direction', '/parametres');
  await ligne(direction, nom)
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await envoyer(direction, 'accorder_reglage');
  await expect(ligne(direction, nom).locator('[data-demande]')).toHaveCount(0);
  await expect(ligne(direction, nom)).not.toContainText('Pas réglé');
}

const geste = async (page: Page, nom: string, bouton?: RegExp): Promise<void> => {
  await page.locator(`[data-geste="${nom}"]`).click();
  if (bouton) await page.getByRole('dialog').getByRole('button', { name: bouton }).click();
  await expect(page.locator(`[data-geste="${nom}"]`)).toHaveCount(0, { timeout: 60_000 }); // fait : le serveur a répondu
};

test('la direction : son compte s’ouvre une fois, par l’administrateur, et elle choisit son mot de passe', async ({
  browser,
}) => {
  const admin = await chez(browser, 'admin', '/comptes');
  await admin.getByRole('button', { name: 'Ouvrir le compte de la direction' }).click();
  const t = tiroir(admin);
  await t.getByLabel('Son prénom').fill('Rf-g');
  await t.getByLabel('Son nom').fill('Direction');
  await t.getByLabel('Son adresse professionnelle').fill(adresse('direction'));
  await t.getByLabel('La même adresse, encore une fois').fill(adresse('direction'));
  await t.getByLabel('Genre').selectOption({ label: 'Homme' });
  await t.getByLabel('Date de naissance').fill('1970-01-01');
  await t.getByLabel('Date d’entrée à l’université').fill(`${MOIS}-01`);
  await envoyer(admin, 'direction');
  await choisirSonMotDePasse(browser, 'direction');
  await admin.reload();
  await expect(admin.locator('[data-premiere-direction]')).toHaveCount(0);
});

test('ce que l’université est, et d’où son argent sort : écrit, demandé, accordé par la direction', async ({
  browser,
}) => {
  const admin = await chez(browser, 'admin', '/parametres');
  await admin.getByRole('button', { name: 'Modifier l’employeur' }).click();
  for (const [case_, valeur] of [
    [/^Nom complet/, 'Université fictive du premier jour'],
    [/^Sigle/, 'UFPJ'],
    [/^IFU/, '3201000000001'],
    [/^Numéro d’employeur/, 'FICTIF-CNSS-1'],
    [/^Adresse/, 'Lot fictif 1'],
    [/^Ville( \(facultatif\))?$/, 'Cotonou'],
    [/^Nom de qui signe/, 'Rf-g Direction'],
    [/^Fonction de qui signe/, 'Le Directeur'],
    [/^Ville écrite/, 'Cotonou'],
  ] as [RegExp, string][])
    await tiroir(admin).getByLabel(case_).fill(valeur);
  await envoyer(admin, 'ecrire_employeur');
  await expect(admin.locator('[data-employeur]')).toContainText('Université fictive du premier jour');
  // Le calendrier est relié dès la naissance : un congé peut se demander.
  await expect(admin.locator('[data-sans-liste]')).toHaveCount(0);

  await regler(browser, 'banque', 'demander_banque', async (t) => {
    await t.getByLabel('La banque', { exact: true }).fill('Banque fictive A');
    await t.getByLabel('L’agence').fill('Agence fictive');
    await t.getByLabel('L’adresse de la banque').fill('Lot fictif 2, Cotonou');
    await t.getByLabel(/^Au nom de/).fill('Université fictive du premier jour');
    await t.getByLabel('Le numéro du compte').fill('FICTIF-UNIV-0001');
  });
  // La banque au plan comptable est livrée. Pour le reste, le premier compte que propose chaque liste : les vrais numéros sont des données, que l'expert donne.
  for (const nom of ['mtn', 'frais'])
    await regler(browser, nom, 'demander_reglage', (t) =>
      t.locator('select:visible').first().selectOption({ index: 1 }),
    );
  await regler(browser, 'signataires', 'demander_signataires', (t) =>
    t.getByLabel(/^Deuxième signature/).fill('Le Comptable'),
  );
});

test('la responsable RH est embauchée, et son compte s’ouvre', async ({ browser }) => {
  await embaucher(browser, GENS[0], 'admin', 'direction');
  await ouvrirLeCompte(browser, GENS[0]);
});

test('elle embauche les autres ; chacun reçoit son compte et son métier', async ({ browser }) => {
  test.setTimeout(600_000);
  for (const qui of GENS.slice(1)) {
    await embaucher(browser, qui, 'drh', 'direction');
    await ouvrirLeCompte(browser, qui);
  }
});

test('la première paie : ouverte, contrôlée, validée deux fois, émise, en comptabilité', async ({ browser }) => {
  const paie = await chez(browser, 'gestpaie', `/paie?mois=${MOIS}`);
  await expect(paie.locator('[data-comptes-manquants]')).toHaveCount(0);
  await geste(paie, 'open');
  await paie.locator('[data-geste="generate"]').click(); // il reste, pour refaire
  await expect(paie.getByRole('heading', { name: 'Compte rendu de la génération' })).toBeVisible();
  const finance = await chez(browser, 'finance', `/paie?mois=${MOIS}`);
  await geste(finance, 'validate_finance', /^Valider/);
  const direction = await chez(browser, 'direction', `/paie?mois=${MOIS}`);
  await geste(direction, 'validate_direction', /^Valider/);
  await paie.reload();
  await geste(paie, 'issue', /^Émettre/);
  await geste(paie, 'transmit', /^Envoyer/);
  await expect(paie.locator('[data-mois-paie]')).toContainText('En comptabilité');

  // Une personne lit son premier bulletin, avec le nom de son employeur.
  const sien = await ouvrir(browser, ESS, 'compta', '/bulletins');
  await sien.locator('a[href*="/bulletin?id="]').first().click();
  const [pdf] = await Promise.all([
    sien.waitForEvent('download'),
    sien.getByRole('button', { name: 'Télécharger le PDF' }).click(),
  ]);
  const lu = readFileSync(await pdf.path());
  expect(lu.subarray(0, 4).toString()).toBe('%PDF');
  await sien.context().close();
});

// Le droit s'ouvre la nuit du premier du mois : deux jours. Du samedi au lundi, trois jours au calendrier ; le dimanche ne se compte pas.
test('un congé se demande et s’accorde : du samedi au lundi, deux jours comptés', async ({ browser }) => {
  const page = await ouvrir(browser, ESS, 'compta', '/conges');
  await page.locator('[data-drawer-open="drawer-conge"]').first().click();
  await expect(page.locator('#drawer-conge')).toContainText('Aucun droit à congé n’est ouvert');
  // L'horloge du serveur, pas un geste : le travail du premier du mois, avancé.
  const horloge = await Base.ouvrir('admin');
  await horloge.appeler('frappe.core.doctype.scheduled_job_type.scheduled_job_type.execute_event', {
    doc: JSON.stringify({ name: 'leave_accrual.accrue_monthly_leave' }),
  });
  await horloge.fermer();
  await expect(async () => {
    await page.reload();
    await page.locator('[data-drawer-open="drawer-conge"]').first().click();
    await expect(page.locator('#dc-type')).toContainText('2 j restants', { timeout: 1000 });
  }).toPass({ timeout: 60_000 });

  const samedi = new Date(AN, maintenant.getMonth() + 1, 15, 12);
  while (samedi.getDay() !== 6) samedi.setDate(samedi.getDate() + 1);
  const lundi = new Date(samedi);
  lundi.setDate(lundi.getDate() + 2);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  await page.getByLabel('Du', { exact: true }).fill(iso(samedi));
  await page.getByLabel('Au', { exact: true }).fill(iso(lundi));
  await page.getByRole('button', { name: 'Envoyer la demande' }).click();
  await expect(page.locator('.hr-toast.ok')).toContainText('Demande de congé transmise');

  const rh = await chez(browser, 'drh', '/demandes');
  const approuver = rh.locator('[data-act="conge"][data-approve="true"]');
  await expect(approuver).toHaveCount(1);
  await expect(rh.locator('main')).toContainText(' · 2 j');
  await approuver.click();
  await tiroir(rh).locator('[data-envoyer]').click();
  await expect(approuver).toHaveCount(0);
  await page.goto(`${ESS}/conges`);
  await expect(page.locator('[data-conge]').first()).toContainText(/Approuvé|Validé|Accordé/i);

  // Après l'accord, son lundi devient férié : demandé, accordé par la direction. La RH rend le jour.
  const annee = iso(lundi).slice(0, 4);
  const admin = await chez(browser, 'admin', '/parametres');
  await admin.getByRole('button', { name: `Ajouter un jour férié en ${annee}` }).click();
  await tiroir(admin).getByLabel('Quel jour ?').fill(iso(lundi));
  await tiroir(admin).getByLabel('Son nom').fill('Fête fictive');
  await tiroir(admin).getByLabel('D’après quoi ?').fill('Communiqué fictif');
  await envoyer(admin, 'ajouter_ferie');
  const direction = await chez(browser, 'direction', '/parametres');
  await direction
    .locator(`[data-feries="${annee}"]`)
    .getByRole('button', { name: /^Accorder/ })
    .click();
  await envoyer(direction, 'accorder_reglage');
  await rh.reload();
  await expect(rh.locator('[data-ferie]')).toContainText(`Férié depuis : le ${date(iso(lundi))}, Fête fictive`);
  await rh.getByRole('button', { name: /^Rendre ce jour/ }).click();
  await tiroir(rh).locator('[data-envoyer]').click();
  await expect(rh.locator('[data-ferie]')).toHaveCount(0);
  await page.goto(`${ESS}/conges`);
  await expect(page.locator('[data-conge]').first()).toContainText(/\b1\b/);
  await page.context().close();
});

test('elle est payée : un ordre de virement, une liste MTN, les espèces', async ({ browser }) => {
  const page = await chez(browser, 'finance', `/paiement?mois=${MOIS}`);
  await page.getByRole('button', { name: 'Préparer l’ordre de virement' }).click();
  await tiroir(page).getByRole('button', { name: 'Préparer' }).click();
  await expect(page.locator('[data-mode="Bank"]')).toContainText('Dans l’ordre');
  await page.getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await tiroir(page).getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await expect(tiroir(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Préparer la liste MTN' }).click();
  await tiroir(page).getByRole('button', { name: 'Préparer' }).click();
  await expect(page.locator('[data-mode="Mobile Money"]')).toContainText('Dans');
  await page.getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await tiroir(page).getByLabel('Référence donnée par l’opérateur').fill('MTN-FICTIF-1');
  await tiroir(page).getByRole('button', { name: 'Noter qu’il est payé' }).click();
  await expect(tiroir(page)).toHaveCount(0);
  // Les espèces sortent d'un tiroir : la comptable y fait entrer un retrait de banque, sa responsable le valide.
  const compta = await chez(browser, 'compta', '/scolarite/caisse');
  await compta.getByRole('button', { name: 'Préparer un retrait' }).click();
  await tiroir(compta).locator('[name="banque"]').selectOption({ index: 1 });
  await tiroir(compta).getByLabel('Montant, en francs').fill('200 000');
  await tiroir(compta).getByLabel('Numéro du chèque ou du bordereau').fill('CHQ-FICTIF-1');
  await choisirCaisse(tiroir(compta));
  await envoyer(compta, 'retirer_banque');
  const chef = await chez(browser, 'chefcompta', '/scolarite/caisse');
  await chef.getByRole('button', { name: /^Valider : Retrait de banque/ }).click();
  await envoyer(chef, 'valider_mouvement');
  await page.reload();
  await page.getByRole('button', { name: 'Noter les espèces remises' }).click();
  await choisirCaisse(tiroir(page));
  await tiroir(page).getByRole('button', { name: 'Noter ce paiement' }).click();
  await expect(tiroir(page)).toHaveCount(0);

  // En base : les six nets sont payés, chacun une fois, par une écriture.
  const base = await Base.ouvrir('finance');
  const { payroll_run } = await base.lire('benin_hr.api.payroll_cycle.get_cycle', {
    period_year: String(AN),
    period_month: MOIS.slice(5),
  });
  const { groups } = await base.appeler('benin_hr.api.payroll_payment.get_net_payment_list', { payroll_run });
  await base.fermer();
  const lignes = groups.flatMap((g: any) => g.lines.map((l: any) => [g.payment_mode, !!l.payment_journal_entry]));
  expect(lignes.sort()).toEqual([
    ['Bank', true],
    ['Bank', true],
    ['Bank', true],
    ['Bank', true],
    ['Cash', true],
    ['Mobile Money', true],
  ]);
});

test('la comptabilité des versements s’allume : l’administration demande, la direction accorde', async ({
  browser,
}) => {
  const bloc = (page: Page) => page.locator('[data-ecritures]');
  const admin = await chez(browser, 'admin', '/parametres');
  await expect(bloc(admin).locator('[data-etat]')).toHaveText('Éteinte');
  await expect(bloc(admin).locator('[data-manque]')).toHaveCount(0);
  await bloc(admin).getByRole('button', { name: 'Demander à l’allumer' }).click();
  await tiroir(admin).getByLabel('D’après quoi ?').fill(AVIS);
  await envoyer(admin, 'demander_ecritures');
  await expect(bloc(admin).locator('[data-etat]')).toHaveText('Éteinte');
  const direction = await chez(browser, 'direction', '/parametres');
  await bloc(direction).getByRole('button', { name: 'Accorder' }).click();
  await envoyer(direction, 'accorder_ecritures');
  await expect(bloc(direction).locator('[data-etat]')).toHaveText('Allumée');
});

test('un programme, ses échéances, son prix ; le campus inscrit, le guichet encaisse, la comptabilité l’écrit', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const debut = maintenant.getMonth() >= 8 ? AN : AN - 1; // l'année commence en septembre
  const annee = `${debut}-${debut + 1}`;
  const chef = await chez(browser, 'chefcompta', '/scolarite/grille');
  await chef.getByRole('button', { name: 'Ajouter un programme' }).click();
  await tiroir(chef).getByLabel('Son nom').fill('Licence fictive');
  await tiroir(chef).getByLabel('Son code').fill('FICTIF-L');
  await envoyer(chef, 'ajouter_programme');
  await chef.getByRole('button', { name: 'Ajouter un prix : Licence fictive' }).click();
  await tiroir(chef).getByLabel('Année', { exact: true }).fill(annee);
  await tiroir(chef).getByLabel('Droits d’inscription, en francs').fill('50 000');
  await tiroir(chef).getByLabel('Scolarité de l’année, en francs').fill('600 000');
  await tiroir(chef).getByLabel('À partir du').fill(`${debut}-09-01`);
  await tiroir(chef).getByRole('button', { name: 'Ajouter la ligne' }).click();
  await expect(tiroir(chef)).toHaveCount(0);
  await chef.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await expect(chef.locator('[data-tarif]').filter({ hasText: 'Licence fictive' })).toBeVisible();
  // Le logiciel livre les échéances de 2026-2027. Pour une autre année, deux personnes les posent.
  const sansDates = await chef.locator('[data-sans-dates]').count();
  if (sansDates) {
    await chef.getByRole('button', { name: 'Poser les échéances' }).click();
    for (const [rang, part, jour] of [
      [1, '40', `${debut}-10-31`],
      [2, '60', `${debut + 1}-02-28`],
    ] as const) {
      const echeance = tiroir(chef).getByRole('group', { name: `Échéance ${rang}` });
      await echeance.getByLabel('Part, en %').fill(part);
      await echeance.getByLabel('Au plus tard le').fill(jour);
    }
    await tiroir(chef).getByRole('button', { name: 'Proposer ces échéances' }).click();
    await expect(tiroir(chef)).toHaveCount(0);
    const autre = await chez(browser, 'finance', `/scolarite/grille-suivante?annee=${annee}`);
    await autre.getByRole('button', { name: 'Tout activer' }).click();
    await tiroir(autre).getByRole('button', { name: 'Tout activer' }).click();
    await expect(tiroir(autre)).toHaveCount(0);
  }
  await chef.goto(`${RH}/scolarite/grille?annee=${annee}`);
  const tarif = chef.locator('[data-tarif]').filter({ hasText: 'Licence fictive' });
  await tarif.getByRole('button', { name: /^Activer/ }).click();
  await tiroir(chef).getByRole('button', { name: 'Activer ce prix' }).click();
  await expect(tarif).toContainText('En vigueur');

  // Le campus inscrit : sa clé, et rien d'autre. La comptable écrit le nom d'après la pièce.
  const campus = await Base.ouvrir('machine');
  const rendu = await campus.appeler('university_finance.api.student_fees.create_student_fee', {
    student_id: 'FICTIF-0001',
    person_id: 'PERS-99001',
    program: 'FICTIF-L',
    academic_year: annee,
    academic_level: 'L1',
  });
  await campus.fermer();
  expect(rendu.status).toBe('success');
  const compta = await chez(browser, 'compta', '/scolarite/etudiant?matricule=FICTIF-0001');
  await compta.getByRole('button', { name: 'Écrire son nom' }).click();
  await tiroir(compta).getByLabel('Nom', { exact: true }).fill('Essai');
  await tiroir(compta).getByLabel('Prénoms').fill('Awa Rf-g');
  await tiroir(compta).getByLabel('Date de naissance').fill('2007-03-04');
  await tiroir(compta).getByLabel('Passeport').check();
  await tiroir(compta).getByRole('button', { name: 'Enregistrer le nom' }).click();
  await expect(tiroir(compta)).toHaveCount(0);

  const caisse = await chez(browser, 'caissiere', '/scolarite');
  await caisse.getByLabel('Matricule, nom ou téléphone').fill('awa rf-g');
  await caisse.getByRole('button', { name: 'Chercher' }).click();
  await caisse.getByRole('link', { name: /Ouvrir le compte : Awa/ }).click();
  const scolarite = caisse.locator('section[data-frais]').filter({ hasText: `Scolarité ${annee}` });
  await scolarite.getByRole('button', { name: /^Encaisser/ }).click();
  await tiroir(caisse).getByLabel('Montant reçu, en francs').fill('240 000');
  await tiroir(caisse).getByLabel('Espèces', { exact: true }).check();
  await tiroir(caisse).getByRole('button', { name: 'Relire avant d’encaisser' }).click();
  await tiroir(caisse)
    .getByRole('button', { name: /^Encaisser / })
    .click();
  await expect(caisse.locator('[data-recu]')).toContainText(/Reçu REC-/);
  const versement = (await caisse.locator('[data-recu]').getAttribute('data-recu'))!;
  await expect(scolarite.locator('[data-somme="reste"]')).toContainText(/360\s000/);

  // Au grand livre, le jour même : une écriture, de la caisse à la scolarité.
  const livre = await Base.ouvrir('chefcompta');
  const ecrites = await livre.liste('Journal Entry', { cheque_no: ['like', `%${versement}`], docstatus: 1 }, [
    'name',
    'total_debit',
    'total_credit',
  ]);
  await livre.fermer();
  expect(ecrites).toEqual([{ name: expect.any(String), total_debit: 240_000, total_credit: 240_000 }]);
});
