/* Les liaisons avec le campus et l'admission : ce qui a été refusé se lit, se corrige, et l'argent se compte. Un compte de machine
   parle au serveur comme eux (`banc/liaisons.py`) ; les gestes, eux, se font à l'écran. Chaque passage invente son étudiant et son
   programme : le parcours se rejoue sans relancer les données. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

test.describe.configure({ timeout: 90_000 });
const F = (n: number) => new RegExp(new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s') + '\\sF');
const UF = 'university_finance.api';
const ANNEE = '2026-2027';
const neuf = () => Date.now().toString(36).toUpperCase();

let machine: Base;
let admin: Base;
test.beforeAll(async () => {
  [machine, admin] = await Promise.all([Base.ouvrir('machine'), Base.ouvrir('admin')]);
});
test.afterAll(() => Promise.all([machine?.fermer(), admin?.fermer()]));

const refuse = (page: Page, sujet: string) => page.locator(`[data-sujet-ligne="${sujet}"]`);
const arrive = (page: Page, sujet: string) => page.locator(`[data-arrive="${sujet}"]`);

test('[T05] le campus envoie une inscription sans prix : refusée, lue, le prix posé, rejouée, facturée au franc', async ({
  browser,
}) => {
  const n = neuf();
  const [matricule, programme, personne] = [`RF-G26-${n}`, `RF-G26-${n}`, `PERS-26${String(Date.now()).slice(-7)}`];
  await admin.creer('UF Program Ref', { program_code: programme, program_name: `Rf-g Liaison ${n}` });
  await admin.creer('UF Person', { person_id: personne, first_name: 'Awa', last_name: `Rf-g Liaison ${n}` });
  const rendu = await machine.appeler(`${UF}.student_fees.create_student_fee`, {
    student_id: matricule,
    person_id: personne,
    program: programme,
    academic_year: ANNEE,
    academic_level: 'L1',
  });
  expect(rendu.status).toBe('rejected');

  // La finance lit qui, quoi et pourquoi. Rejouée trop tôt, la demande est refusée de nouveau, et l'écran le dit.
  const page = await ouvrir(browser, RH, 'chefcompta', '/liaisons');
  const ligne = refuse(page, matricule);
  await expect(ligne).toContainText('Inscription refusée');
  await expect(ligne).toContainText(`${programme} L1 ${ANNEE}`);
  await expect(ligne).toContainText(/Pourquoi\. .*tarif/i);
  const rejouer = async () => {
    await ligne.getByRole('button', { name: /^Rejouer la demande/ }).click();
    await page.getByRole('dialog', { name: 'Rejouer' }).getByRole('button', { name: 'Rejouer', exact: true }).click();
  };
  await rejouer();
  await attendreRefus(page, /Refusé de nouveau/);
  expect(await admin.liste('Student Fee', { student_id: matricule })).toEqual([]);

  // Elle pose le prix : 50 000 F de droits, 600 000 F de scolarité.
  await page.goto(`${RH}/scolarite/grille`);
  await page.getByRole('button', { name: `Ajouter un prix : Rf-g Liaison ${n}` }).click();
  const prix = page.getByRole('dialog', { name: 'Ajouter un prix' });
  await prix.getByLabel('Droits d’inscription, en francs').fill('50 000');
  await prix.getByLabel('Scolarité de l’année, en francs').fill('600 000');
  await prix.getByLabel('À partir du').fill('2026-09-01');
  await prix.getByRole('button', { name: 'Ajouter la ligne' }).click();
  const tarif = page.locator('[data-tarif]').filter({ hasText: `Rf-g Liaison ${n}` });
  await tarif.getByRole('button', { name: /^Activer/ }).click();
  await page.getByRole('dialog', { name: 'Activer un prix' }).getByRole('button', { name: 'Activer ce prix' }).click();
  await expect(tarif).toContainText('En vigueur');

  await page.goto(`${RH}/liaisons`);
  await rejouer();
  await expect(page.locator('.rh-toast.ok')).toContainText('C’est passé');
  await expect(ligne).toHaveCount(0);
  // 50 000 + 600 000 = 650 000 F, en deux frais.
  await expect(arrive(page, matricule)).toContainText(F(650_000));
  await expect(arrive(page, matricule)).toContainText('Facturé');
  const frais = await admin.liste('Student Fee', { student_id: matricule }, ['fee_category', 'grand_total']);
  expect(frais.map((f) => f.grand_total).sort((a, b) => a - b)).toEqual([50_000, 600_000]);
  await arrive(page, matricule).getByRole('link').click();
  await expect(page.locator('main')).toContainText(F(600_000));
  await page.context().close();

  // Le campus renvoie la même inscription : rien ne se facture deux fois.
  const encore = await machine.appeler(`${UF}.student_fees.create_student_fee`, {
    student_id: matricule,
    person_id: personne,
    program: programme,
    academic_year: ANNEE,
    academic_level: 'L1',
  });
  expect(encore.status).toBe('already_created');
  expect(await admin.liste('Student Fee', { student_id: matricule })).toHaveLength(2);
});

test('[T06] l’admission envoie un paiement : refusé, il se lit ici ; renvoyé juste, il est compté, et la ligne part', async ({
  browser,
}) => {
  const n = neuf();
  const dossier = `RF-G26-${n}`;
  const avis = {
    applicant_id: dossier,
    person_id: `PERS-26${String(Date.now()).slice(-7)}`,
    session_id: 'RF-G26',
    fee_type: 'enrollment',
    session_type: 'Essai',
    applicant_name: `Awa Rf-g Liaison ${n}`,
    applicant_first_name: 'Awa',
    applicant_last_name: `Rf-g Liaison ${n}`,
    applicant_email: 'rf-g26@exemple.test',
    payment_mode: 'Online',
    provider: 'essai',
    provider_reference: `RF-G26-TX-${n}`,
    idempotency_key: `RF-G26-IK-${n}`,
    source: 'online_provider',
    payment_status: 'Confirmed',
    paid_at: '2026-12-15 09:00:00',
  };
  const envoyer = (montant: number) =>
    machine.essayer(`${UF}.admission_payment_receiver.receive_payment_notification`, { ...avis, amount_paid: montant });
  // Deux fois sans montant : deux refus, une ligne, et rien d'autre en base.
  expect([await envoyer(0), await envoyer(0)]).toEqual([417, 417]);
  expect(await admin.liste('Applicant Fee', { applicant_id: dossier })).toEqual([]);

  const page = await ouvrir(browser, RH, 'chefcompta', '/liaisons');
  const ligne = refuse(page, dossier);
  await expect(ligne).toContainText('Paiement d’un candidat refusé');
  await expect(ligne).toContainText('2 essais');
  await expect(ligne).toContainText(/Pourquoi\. Le montant doit être strictement positif/);
  await expect(ligne).toContainText('l’admission doit le corriger et le renvoyer');
  await expect(ligne.getByRole('button', { name: /^Rejouer/ })).toHaveCount(0);
  // Ni le nom, ni le courriel de l'envoi n'ont été gardés.
  const [gardee] = await admin.liste('Integration Log', { source_name: dossier }, ['name', 'error_message']);
  const fiche = JSON.stringify(await admin.document('Integration Log', gardee.name));
  expect(fiche).not.toContain('Awa');
  expect(fiche).not.toContain('rf-g26@');

  // L'admission corrige : 25 000 F.
  expect(await envoyer(25_000)).toBe(200);
  await page.reload();
  await expect(ligne).toHaveCount(0);
  await expect(arrive(page, dossier)).toContainText(F(25_000));
  await expect(arrive(page, dossier)).toContainText('Reçu, pas encore sur un compte');
  await expect(page.locator('[data-cote="admission"]').getByRole('heading', { level: 2 })).toContainText('Aujourd’hui');
  const [frais] = await admin.liste('Applicant Fee', { applicant_id: dossier });
  const versements = await admin.liste('Applicant Fee Payment', { applicant_fee: frais.name }, ['amount_paid']);
  expect(versements.map((v) => v.amount_paid)).toEqual([25_000]);

  // Un désistement refusé ne se règle pas tout seul : la finance le classe, et dit comment.
  const renonce = { applicant_id: `${dossier}-D`, person_id: avis.person_id, status: 'PEUT-ETRE' };
  expect(await machine.essayer(`${UF}.admission_abandon_receiver.receive_admission_abandon`, renonce)).toBe(417);
  await page.reload();
  const autre = refuse(page, `${dossier}-D`);
  await expect(autre).toContainText('Désistement refusé');
  await autre.getByRole('button', { name: /^Réglé autrement/ }).click();
  const tiroir = page.getByRole('dialog', { name: 'Réglé autrement' });
  await tiroir.getByLabel('Comment c’est réglé').fill('Vu avec l’admission, elle le renvoie');
  await tiroir.getByRole('button', { name: 'Classer cette ligne' }).click();
  await expect(page.locator('.rh-toast.ok')).toContainText('Classé');
  await expect(autre).toHaveCount(0);
  await page.context().close();
});

test('la direction lit les liaisons sans un bouton ; les ressources humaines n’y voient ni montant, ni étudiant', async ({
  browser,
}) => {
  const direction = await ouvrir(browser, RH, 'direction', '/liaisons');
  await expect(direction.locator('[data-cote="campus"]')).toBeVisible();
  await expect(direction.locator('main').getByRole('button')).toHaveCount(0);
  await direction.context().close();
  const rh = await ouvrir(browser, RH, 'rh', '/liaisons');
  await expect(rh.locator('[data-cote="envois"]')).toContainText('Fiches du personnel');
  // Du campus, les heures de ses vacataires et elles seules ; de l'admission, rien.
  await expect(rh.locator('[data-cote="campus"] [data-porte]')).toHaveText([/Heures des vacataires/]);
  await expect(rh.locator('[data-cote="admission"]')).toHaveCount(0);
  await expect(rh.locator('main')).not.toContainText(/\sF\b/);
  await rh.context().close();
});
