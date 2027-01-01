/* La reprise depuis un classeur : le classeur vide se télécharge à l'écran, se remplit avec une faute, se lit, se corrige, s'écrit, puis
   s'efface. Les montants sont comptés à la main, puis lus deux fois : au compte-rendu, et sur la fiche. Chaque passage invente ses
   personnes et les efface : il se rejoue sans relancer les données (`banc/reprise.py` déclare le site d'essai). */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';
import { rangee, remplir } from './classeur';
import type { Case } from './classeur';

test.describe.configure({ timeout: 120_000 });
const FICHE = 'Lot3 Migration Run';
const jour = (a: number, m: number, j: number) => new Date(Date.UTC(a, m - 1, j));
const neuf = () => Date.now().toString(36).toUpperCase();
/** Le premier jour du mois, compté depuis le mois prochain : une reprise se prépare avant la bascule. */
const auMois = (ecart: number, j = 1) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + ecart, j));
};
const BASCULE = auMois(0);

let admin: Base;
test.beforeAll(async () => {
  admin = await Base.ouvrir('admin');
});
test.afterAll(() => admin?.fermer());

const etat = (page: Page, voulu: string) =>
  expect(page.locator('[data-etat]')).toContainText(voulu, { timeout: 60_000 });
/** Une faute, à l'endroit qu'Excel montre. */
const faute = (page: Page, ou: string) => page.locator('[data-anomalie="Error"]').filter({ hasText: ou });
/** Une ligne du compte-rendu : ce que dit le classeur, puis ce qui se relit dans emela. */
const relu = (page: Page, libelle: string) =>
  page
    .locator('[data-compte-rendu] tr')
    .filter({ has: page.getByRole('cell', { name: libelle, exact: true }) })
    .locator('td')
    .allInnerTexts()
    .then((cases) => cases.slice(1).map((c) => Number(c.replace(/\s/g, ''))));

async function telecharger(page: Page, nom: string): Promise<Buffer> {
  const [fichier] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: `Télécharger le classeur vide : ${nom}` }).click(),
  ]);
  return readFile(await fichier.path());
}
async function joindre(page: Page, bouton: string, octets: Buffer, name = 'classeur-rempli.xlsx'): Promise<void> {
  await page.getByRole('button', { name: bouton }).click();
  const tiroir = page.getByRole('dialog', { name: bouton });
  await tiroir
    .getByLabel('Le classeur rempli')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: octets });
  await tiroir.getByRole('button', { name: 'Lire ce classeur' }).click();
}
/** Les totaux se lisent, puis se confirment : sans la case, rien ne part. */
async function ecrire(page: Page, totaux: Record<string, string | RegExp>): Promise<void> {
  await page.getByRole('button', { name: 'Écrire dans emela' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Écrire dans emela' });
  for (const [cle, voulu] of Object.entries(totaux))
    await expect(tiroir.locator(`[data-total="${cle}"] dd`)).toHaveText(voulu);
  await tiroir.getByRole('button', { name: 'Écrire', exact: true }).click();
  await attendreRefus(page, /À cocher d’abord/);
  await tiroir.getByRole('checkbox').check();
  await tiroir.getByRole('button', { name: 'Écrire', exact: true }).click();
  await etat(page, 'Tout est écrit');
}
/** Tout ce que la reprise a créé s'efface, les noms de listes compris, et sa fiche part avec. */
async function effacer(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Effacer du site d’essai' }).click();
  await page
    .getByRole('dialog', { name: 'Effacer du site d’essai' })
    .getByRole('button', { name: 'Tout effacer' })
    .click();
  await etat(page, 'n’est plus là');
  await expect(page.locator('[data-compte-rendu]')).toContainText('Il en reste 0.');
  await admin.supprimer(FICHE, new URL(page.url()).searchParams.get('nom')!);
}

test('[T08 salariés] un classeur avec une faute : lue, corrigée, deux salariés écrits au franc, puis effacés', async ({
  browser,
}) => {
  const n = neuf();
  const [afi, koffi] = [`RF-G26-A${n}`, `RF-G26-K${n}`];
  const [service, fonction] = [`Rf-g26 Service ${n}`, `Rf-g26 Fonction ${n}`];
  const personne = { Nom: `RF-G26 ${n}`, Service: service, Fonction: fonction };
  const [mois, annee] = [BASCULE.getUTCMonth() + 1, BASCULE.getUTCFullYear()];
  /** `cdd` : la date de fin du CDD de Koffi, que la première version du classeur oublie. */
  const classeur = (cdd: Record<string, Case>) => ({
    Listes: [{ Services: service, Fonctions: fonction }],
    Salariés: [
      {
        ...personne,
        Matricule: afi,
        Prénoms: 'Afi',
        Sexe: 'Femme',
        'Date de naissance': jour(1988, 5, 14),
        "Date d'embauche": jour(2024, 1, 1),
      },
      {
        ...personne,
        Matricule: koffi,
        Prénoms: 'Koffi',
        Sexe: 'Homme',
        'Date de naissance': jour(1990, 9, 3),
        "Date d'embauche": auMois(-3),
      },
    ],
    Contrats: [
      {
        Matricule: afi,
        'Type de contrat': 'CDI',
        'Date de début': jour(2024, 1, 1),
        'Salaire de base mensuel': 250_000,
      },
      {
        Matricule: koffi,
        'Type de contrat': 'CDD',
        'Date de début': auMois(-3),
        'Salaire de base mensuel': 180_000,
        ...cdd,
      },
    ],
    Primes: [
      { Matricule: afi, Prime: 'TRANSPORT', 'Montant mensuel': 15_000, 'Versée depuis le': jour(2024, 1, 1) },
      { Matricule: koffi, Prime: 'LOGEMENT', 'Montant mensuel': 12_500, 'Versée depuis le': auMois(-3) },
    ],
    Congés: [
      {
        Matricule: afi,
        'Jours restants des années passées': 4,
        'Jours acquis cette année': 0,
        'Jours pris cette année': 0,
      },
      {
        Matricule: koffi,
        'Jours restants des années passées': 2,
        'Jours acquis cette année': 0,
        'Jours pris cette année': 0,
      },
    ],
    Acomptes: [
      {
        Matricule: koffi,
        'Montant à retenir ce mois-là': 20_000,
        'Argent remis le': auMois(-1, 15),
        'Mois de retenue': mois,
        'Année de retenue': annee,
      },
    ],
    Paiement: [
      { Matricule: afi, 'Mode de paiement': 'Chèque' },
      { Matricule: koffi, 'Mode de paiement': 'Espèces' },
    ],
  });

  const page = await ouvrir(browser, RH, 'admin', '/reprise');
  const vide = await telecharger(page, 'Salariés');
  await joindre(page, 'Joindre un classeur rempli', remplir(vide, BASCULE, classeur({})));

  // Lire : la faute a son onglet, sa ligne et sa colonne, comme dans Excel. Rien n'est écrit.
  await etat(page, 'à corriger dans le classeur');
  await expect(faute(page, `Contrats, ligne ${rangee(1)} : Date de fin prévue`)).toContainText(
    'Un CDD a une date de fin',
  );
  await expect(page.getByRole('button', { name: 'Écrire dans emela' })).toHaveCount(0);
  expect(await admin.liste('Employee', { employee_number: ['in', [afi, koffi]] })).toEqual([]);

  // Le service et la fonction ne sont pas encore dans emela : ils se créent d'ici, après les avoir lus.
  await page.getByRole('button', { name: 'Créer les noms manquants' }).click();
  const noms = page.getByRole('dialog', { name: 'Créer les noms manquants' });
  await expect(noms.locator('[data-noms-absents] li')).toHaveText([`Services : ${service}`, `Fonctions : ${fonction}`]);
  await noms.getByRole('button', { name: 'Créer ces noms' }).click();
  await expect(page.locator('.rh-toast.ok')).toContainText('2 noms créés');
  await etat(page, '1 erreur à corriger');

  // Corriger : le même classeur, avec la date de fin.
  await joindre(
    page,
    'Joindre le classeur corrigé',
    remplir(vide, BASCULE, classeur({ 'Date de fin prévue': auMois(9, 0) })),
  );
  await etat(page, 'Le classeur est juste');
  // Écrire : tout, une fois, et chaque total se relit dans emela.
  await ecrire(page, {
    salaries: '2',
    salaire: /^430\s000$/, // 250 000 + 180 000
    primes_montant: /^27\s500$/, // 15 000 + 12 500
    acomptes_montant: /^20\s000$/,
    conges_solde: '6', // 4 + 2 jours
  });
  expect(await relu(page, 'Salaires de base (F CFA)')).toEqual([430_000, 430_000]);
  expect(await relu(page, 'Primes en montant (F CFA)')).toEqual([27_500, 27_500]);
  expect(await relu(page, 'Acomptes à retenir (F CFA)')).toEqual([20_000, 20_000]);
  const fiches = await admin.liste('Employee', { employee_number: ['in', [afi, koffi]] }, ['name', 'employee_number']);
  expect(fiches).toHaveLength(2);
  const contrat = async (matricule: string) =>
    (
      await admin.liste('Localized Contract', { employee: fiches.find((f) => f.employee_number === matricule)!.name }, [
        'contract_type',
        'base_salary',
      ])
    )[0];
  expect(await contrat(afi)).toEqual({ contract_type: 'CDI', base_salary: 250_000 });
  expect(await contrat(koffi)).toEqual({ contract_type: 'CDD', base_salary: 180_000 });
  // Le classeur portait des salaires : il a quitté le serveur, et aucune version d'avant n'y reste.
  const nom = new URL(page.url()).searchParams.get('nom')!;
  // Il part juste après l'enregistrement du lot, que la page annonce déjà.
  await expect.poll(() => admin.liste('File', { attached_to_doctype: FICHE, attached_to_name: nom })).toEqual([]);

  // Effacer : plus personne, plus de service ni de fonction.
  await effacer(page);
  expect(await admin.liste('Employee', { employee_number: ['in', [afi, koffi]] })).toEqual([]);
  expect(await admin.liste('Department', { department_name: service })).toEqual([]);
  await page.context().close();
});

test('[T08 vacataires] un IFU trop court : lu, corrigé, deux vacataires écrits avec leur fiche de facturation, puis effacés', async ({
  browser,
}) => {
  const n = neuf();
  const [une, deux] = [`RF-G26-V${n}`, `RF-G26-W${n}`];
  const faculte = `Rf-g26 Faculté ${n}`;
  const commun = {
    Nom: `RF-G26 ${n}`,
    'Filière ou faculté': faculte,
    "Début d'intervention": auMois(-3, 5),
    "Fin d'intervention": auMois(7, 0),
  };
  const suite = String(Date.now()).slice(-12);
  const classeur = (ifu: string) => ({
    Listes: [{ Services: faculte }],
    Vacataires: [
      {
        ...commun,
        Référence: une,
        Prénoms: 'Sena',
        Sexe: 'Femme',
        'Date de naissance': jour(1979, 9, 3),
        'E-mail': `rf-g26-v${n.toLowerCase()}@exemple.test`,
        IFU: `1${suite}`,
        'Mode de paiement': 'Chèque',
      },
      {
        ...commun,
        Référence: deux,
        Prénoms: 'Mawuli',
        Sexe: 'Homme',
        'Date de naissance': jour(1982, 2, 20),
        'E-mail': `rf-g26-w${n.toLowerCase()}@exemple.test`,
        IFU: ifu,
        'Mode de paiement': 'Mobile money',
        Opérateur: 'MTN',
        'Numéro mobile money': '0197000126',
      },
    ],
  });

  const page = await ouvrir(browser, RH, 'admin', '/reprise');
  const vide = await telecharger(page, 'Vacataires');
  await joindre(page, 'Joindre un classeur rempli', remplir(vide, BASCULE, classeur(suite)));
  await etat(page, 'à corriger dans le classeur');
  await expect(faute(page, `Vacataires, ligne ${rangee(1)} : IFU`)).toContainText('treize chiffres');

  await page.getByRole('button', { name: 'Créer les noms manquants' }).click();
  await page
    .getByRole('dialog', { name: 'Créer les noms manquants' })
    .getByRole('button', { name: 'Créer ces noms' })
    .click();
  await etat(page, '1 erreur à corriger');

  await joindre(page, 'Joindre le classeur corrigé', remplir(vide, BASCULE, classeur(`2${suite}`)));
  await etat(page, 'Le classeur est juste');
  // Deux vacataires, deux IFU ; l'un au chèque, l'autre par téléphone.
  await ecrire(page, { vacataires: '2', ifu: '2', mode_Cheque: '1', 'mode_Mobile Money': '1' });
  expect(await relu(page, 'Vacataires avec IFU')).toEqual([2, 2]);
  const payes = await admin.liste('Beneficiaire Externe', { ifu: ['in', [`1${suite}`, `2${suite}`]] }, [
    'ifu',
    'payment_mode',
  ]);
  expect(payes.sort((a, b) => a.ifu.localeCompare(b.ifu))).toEqual([
    { ifu: `1${suite}`, payment_mode: 'Cheque' },
    { ifu: `2${suite}`, payment_mode: 'Mobile Money' },
  ]);

  await effacer(page);
  expect(await admin.liste('Employee', { employee_number: ['in', [une, deux]] })).toEqual([]);
  expect(await admin.liste('Beneficiaire Externe', { ifu: ['in', [`1${suite}`, `2${suite}`]] })).toEqual([]);
  await page.context().close();
});

test('un fichier qui n’est pas le classeur est refusé sans rien laisser ; les ressources humaines n’ont pas la page', async ({
  browser,
}) => {
  const avant = (await admin.liste(FICHE, {})).length;
  const page = await ouvrir(browser, RH, 'admin', '/reprise');
  await joindre(page, 'Joindre un classeur rempli', Buffer.from('%PDF-1.4 un contrat'), 'contrat.xlsx');
  await attendreRefus(page, /Joignez le classeur Excel/);
  expect((await admin.liste(FICHE, {})).length).toBe(avant);
  await page.context().close();

  const rh = await ouvrir(browser, RH, 'rh', '/reprise');
  await expect(rh.getByRole('heading', { name: 'Reprise des données' })).toHaveCount(0);
  await expect(rh.getByRole('link', { name: 'Reprise', exact: true })).toHaveCount(0);
  await rh.context().close();
});
