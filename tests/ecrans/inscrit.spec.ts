/* Un inscrit du campus, de sa facture à ce que le campus sait de son solde. Une machine parle au serveur comme le campus et
   l'admission (`banc/liaisons.py`) ; la caisse, elle, lit et encaisse à l'écran. Chaque passage invente son étudiant et son
   programme : le parcours se rejoue sans relancer les données.

   [S09] reçoit l'envoi pour de bon : un faux campus s'allume ici, et la configuration du site le nomme le temps du parcours. Il lui
   faut l'ouvrier de Frappe (`bench worker`), et EMELA_SITES, le dossier « sites » du banc. */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';

test.describe.configure({ timeout: 90_000 });
const UF = 'university_finance.api';
const ANNEE = '2026-2027';
const F = (n: number) => new RegExp(`(?<!\\d)${new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s')}\\sF`);

let machine: Base;
let admin: Base;
test.beforeAll(async () => {
  [machine, admin] = await Promise.all([Base.ouvrir('machine'), Base.ouvrir('admin')]);
});
test.afterAll(() => Promise.all([machine?.fermer(), admin?.fermer()]));

type Inscrit = { matricule: string; personne: string; programme: string; nom: string };
/** Un programme neuf, à 50 000 F de droits et au prix dit, et une personne que le campus n'a pas encore inscrite. */
async function preparer(scolarite: number, echeances?: string): Promise<Inscrit> {
  const n = Date.now().toString(36).toUpperCase();
  const qui = {
    matricule: `RF-G26-${n}`,
    programme: `RF-G26-${n}`,
    personne: `PERS-26${String(Date.now()).slice(-7)}`,
    nom: `Rf-g Liaison ${n}`,
  };
  await admin.creer('UF Program Ref', { program_code: qui.programme, program_name: `Essai ${qui.nom}` });
  await admin.creer('UF Person', { person_id: qui.personne, first_name: 'Awa', last_name: qui.nom });
  await admin.creer('Fee Tariff', {
    program: qui.programme,
    academic_year: ANNEE,
    effective_from: '2026-09-01',
    registration_fee: 50_000,
    tuition_fee: scolarite,
    is_active: 1,
  });
  if (echeances)
    await admin.creer('Finance Parameter', {
      parameter_key: `FINANCE.FEE.${qui.programme}.SCHEDULE.${ANNEE}`,
      parameter_value: echeances,
      effective_from: '2026-01-01',
      is_active: 1,
    });
  return qui;
}
/** Le campus inscrit : ses frais naissent. */
const inscrire = (qui: Inscrit, champs: Record<string, unknown> = {}) =>
  machine.appeler(`${UF}.student_fees.create_student_fee`, {
    student_id: qui.matricule,
    person_id: qui.personne,
    program: qui.programme,
    academic_year: ANNEE,
    academic_level: 'L1',
    ...champs,
  });
/** La caisse le cherche par son nom, et ouvre son compte. */
async function auGuichet(page: Page, qui: Inscrit): Promise<void> {
  await page.goto(`${RH}/scolarite`);
  await page.getByLabel('Matricule, nom ou téléphone').fill(qui.nom);
  await page.getByRole('button', { name: 'Chercher' }).click();
  await page.locator(`[data-etudiant="${qui.matricule}"]`).getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(qui.nom);
}
const bloc = (page: Page, titre: string) => page.locator('section[data-frais]').filter({ hasText: titre });
const sommes = async (page: Page, titre: string, [du, paye, reste]: number[]) => {
  for (const [quoi, combien] of Object.entries({ du, paye, reste }))
    await expect(bloc(page, titre).locator(`[data-somme="${quoi}"]`)).toHaveText(
      new RegExp(`^\\s*${F(combien).source}\\s*$`),
    );
};
const DROITS = `Droits d’inscription ${ANNEE}`;
const SCOLARITE = `Scolarité ${ANNEE}`;

test('[S02] le campus inscrit : l’étudiant paraît au guichet avec ses deux frais, et jamais deux fois', async ({
  browser,
}) => {
  const qui = await preparer(600_000);
  const page = await ouvrir(browser, RH, 'compta', '/scolarite');
  // Avant l'inscription, la caisse ne le trouve pas : on n'encaisse rien pour quelqu'un que rien ne facture.
  await page.getByLabel('Matricule, nom ou téléphone').fill(qui.nom);
  await page.getByRole('button', { name: 'Chercher' }).click();
  await expect(page.locator('main')).toContainText(/Aucun/);
  await expect(page.locator('[data-etudiant]')).toHaveCount(0);

  expect((await inscrire(qui)).status).toBe('success');
  await auGuichet(page, qui);
  await expect(page.locator('section[data-frais]')).toHaveCount(2);
  await expect(bloc(page, SCOLARITE)).toContainText(`${qui.programme}, L1`);
  // Les droits d'un côté, la scolarité de l'autre : 50 000 + 600 000 = 650 000 F, et rien de payé.
  await sommes(page, DROITS, [50_000, 0, 50_000]);
  await sommes(page, SCOLARITE, [600_000, 0, 600_000]);

  // Le campus renvoie la même inscription : ni frais de plus, ni montant changé.
  expect((await inscrire(qui)).status).toBe('already_created');
  await page.reload();
  await expect(page.locator('section[data-frais]')).toHaveCount(2);
  await sommes(page, SCOLARITE, [600_000, 0, 600_000]);
  const frais = await admin.liste('Student Fee', { student_id: qui.matricule }, ['grand_total']);
  expect(frais.map((f) => f.grand_total).sort((a, b) => a - b)).toEqual([50_000, 600_000]);
  await page.context().close();
});

test('[S03] son échéancier : trois dates, trois montants en francs entiers, et le reste sur la dernière', async ({
  browser,
}) => {
  const qui = await preparer(600_001, '25@2027-06-30; 35@2027-07-31; 40@2027-08-31');
  expect((await inscrire(qui)).status).toBe('success');
  const page = await ouvrir(browser, RH, 'compta', '/scolarite');
  await auGuichet(page, qui);
  /* 600 001 F : 25 % font 150 000,25 → 150 000 F ; 35 % font 210 000,35 → 210 000 F ; la dernière prend le reste,
     600 001 − 150 000 − 210 000 = 240 001 F. */
  const attendu: [string, number][] = [
    ['30/06/2027', 150_000],
    ['31/07/2027', 210_000],
    ['31/08/2027', 240_001],
  ];
  const lignes = bloc(page, SCOLARITE).locator('[data-echeance]');
  await expect(lignes).toHaveCount(3);
  for (const [i, [date, montant]] of attendu.entries()) {
    await expect(lignes.nth(i)).toContainText(date);
    await expect(lignes.nth(i).locator('.combien')).toHaveText(new RegExp(`^\\s*${F(montant).source}\\s*$`));
  }
  // Les droits se paient en une fois.
  await expect(bloc(page, DROITS).locator('[data-echeance]')).toHaveCount(1);
  await expect(bloc(page, DROITS).locator('[data-echeance] .combien')).toContainText(F(50_000));
  await page.context().close();
});

test('[S04] l’acompte versé à l’admission est déduit : la caisse ne le redemande pas', async ({ browser }) => {
  const qui = await preparer(600_000, '30@2027-06-30; 40@2027-07-31; 30@2027-08-31');
  // À l'admission, il a payé en ligne 50 000 F de droits et 120 000 F d'acompte ; le campus transmet l'acompte avec l'inscription.
  const paye = await machine.appeler(`${UF}.admission_payment_receiver.receive_payment_notification`, {
    applicant_id: qui.matricule,
    person_id: qui.personne,
    session_id: 'RF-G26',
    fee_type: 'enrollment',
    session_type: 'Essai',
    applicant_name: `Awa ${qui.nom}`,
    applicant_first_name: 'Awa',
    applicant_last_name: qui.nom,
    applicant_email: 'rf-g26@exemple.test',
    amount_paid: 50_000,
    payment_mode: 'Online',
    provider: 'essai',
    provider_reference: `TX-${qui.matricule}`,
    idempotency_key: `IK-${qui.matricule}`,
    source: 'online_provider',
    payment_status: 'Confirmed',
    paid_at: '2026-12-15 09:00:00',
  });
  expect(paye).toBeTruthy();
  for (let envoi = 0; envoi < 2; envoi++) await inscrire(qui, { acompte_amount: 120_000 }); // répété, il ne se déduit qu'une fois

  const page = await ouvrir(browser, RH, 'compta', '/scolarite');
  await auGuichet(page, qui);
  await sommes(page, DROITS, [50_000, 50_000, 0]);
  await sommes(page, SCOLARITE, [600_000, 120_000, 480_000]); // 600 000 − 120 000
  // La première échéance, 30 % : 180 000 F, dont 120 000 déjà payés. Les autres sont entières.
  const lignes = bloc(page, SCOLARITE).locator('[data-echeance]');
  await expect(lignes.nth(0)).toContainText(F(180_000));
  await expect(lignes.nth(0)).toContainText(new RegExp(`Déjà payé : ${F(120_000).source}`));
  await expect(lignes.nth(1)).not.toContainText('Déjà payé');
  // Compté, et dit sans preuve : la finance doit encore le retrouver au relevé.
  const acompte = bloc(page, SCOLARITE).locator('[data-versement]');
  await expect(acompte).toHaveCount(1);
  await expect(acompte).toContainText(F(120_000));
  await expect(acompte).toContainText('Sans preuve');
  // Ses droits soldés, la caisse n'a plus que la scolarité à demander, et le tiroir dit le reste, pas le prix.
  await expect(bloc(page, DROITS).getByRole('button', { name: /^Encaisser/ })).toHaveCount(0);
  await bloc(page, SCOLARITE)
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Encaisser' })).toContainText(F(480_000));
  await page.context().close();
});
