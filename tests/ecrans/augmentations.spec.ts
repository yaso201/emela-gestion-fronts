/* Une augmentation : lue avant et après, demandée, accordée, puis le rappel d'un mois déjà émis. La base relue à chaque pas.
   Contrat : corpus, gestion/G19/CONTRAT-API-RESTER.md. */
import { expect, test } from '@playwright/test';
import { amenerMois, attendreRefus, Base, libererPaiements, ouvrir, PDF, RH, tiroirPose } from './outils';
import type { Periode } from './outils';

const API = 'benin_hr.api.revisions';
const MOTIF = 'Parcours d’écran';
const NOM = 'Rf-g Sortant';
const JOUR = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' });
const MOIS: Periode = { period_year: JOUR.slice(0, 4), period_month: JOUR.slice(5, 7) };
let rh: Base;
let augmente: string;

const revisions = async (): Promise<any[]> => {
  const { revisions: toutes } = await rh.lire(`${API}.list_revisions`);
  const lues = await Promise.all(toutes.map((r: any) => rh.lire(`${API}.get_revision`, { revision: r.name })));
  return lues.filter((r) => r.lines.some((l: any) => l.employee === augmente));
};
const contrat = async () => {
  const [{ name }] = await rh.liste('Localized Contract', { employee: augmente, status: 'Actif' });
  return rh.document('Localized Contract', name);
};
const rappels = async (): Promise<any[]> =>
  (await rh.lire('benin_hr.api.rappels.list_rappels', { employee: augmente })).filter(
    (r: any) => r.status === 'Demande',
  );
async function nettoyer(): Promise<void> {
  const direction = await Base.ouvrir('direction');
  for (const { name } of await rappels())
    await direction.appeler('benin_hr.api.rappels.reject_rappel', { rappel: name, reason: MOTIF });
  await direction.fermer();
  await libererPaiements(MOIS);
}
test.beforeAll(async () => {
  rh = await Base.ouvrir('rh');
  [{ name: augmente }] = await rh.liste('Employee', { last_name: 'Sortant' });
  await nettoyer();
});
test.afterEach(nettoyer);
test.afterAll(() => rh.fermer());

test('[P24] une augmentation : lue, demandée, accordée, et le rappel du mois émis', async ({ browser }) => {
  test.setTimeout(180_000);
  await amenerMois(MOIS, 'Generee');
  const avant = (await contrat()).base_salary;
  const apres = Math.round(avant * 1.05);
  const deja = (await revisions()).length;

  const ecran = await ouvrir(browser, RH, 'rh', '/augmentations');
  await ecran.getByRole('link', { name: 'Préparer une augmentation' }).click();
  await ecran.getByLabel('Qui ?').selectOption('Choix');
  await ecran.getByLabel('Ajouter une personne').fill(NOM);
  await ecran.getByRole('button', { name: new RegExp(augmente) }).click();
  await ecran.getByLabel('Mois', { exact: true }).selectOption(MOIS.period_month);
  await ecran.getByLabel('Année', { exact: true }).selectOption(MOIS.period_year);
  await ecran.getByLabel('Augmenter de combien').fill('5');
  await ecran.getByRole('button', { name: 'Voir la liste avant et après' }).click();
  const liste = ecran.getByRole('region', { name: /\+ 5\s%/ });
  await expect(liste).toContainText(NOM);
  const chiffres = (n: number) => new RegExp(n.toLocaleString('fr-FR').replace(/\s/g, '\\s'));
  await expect(liste).toContainText(chiffres(avant));
  await expect(liste).toContainText(chiffres(apres));
  await expect(liste).toContainText('déjà émis');
  expect(await revisions()).toHaveLength(deja);

  // Sans personne, rien à demander ; sans la décision, rien ne part.
  const demander = ecran.getByRole('button', { name: 'Demander cette augmentation' });
  await liste.getByRole('checkbox').uncheck();
  await expect(demander).toBeDisabled();
  await liste.getByRole('checkbox').check();
  await demander.click();
  const tiroir = ecran.getByRole('dialog', { name: 'Demander cette augmentation' });
  await tiroir.getByLabel('Motif', { exact: true }).fill(MOTIF);
  await tiroir.getByRole('button', { name: 'Demander l’accord' }).click();
  await attendreRefus(ecran, /décision/);
  await tiroir.getByLabel('Décision').setInputFiles({ name: 'note.pdf', mimeType: 'application/pdf', buffer: PDF });
  await tiroir.getByRole('button', { name: 'Demander l’accord' }).dblclick();
  await expect.poll(async () => (await revisions()).length).toBe(deja + 1);
  const { name: nom, status } = (await revisions()).find((r) => r.status === 'Demande');
  expect(status).toBe('Demande');
  expect((await contrat()).base_salary).toBe(avant);

  // Qui demande ne décide pas.
  await ecran.getByRole('link', { name: 'Ouvrir la demande' }).click();
  await expect(ecran.getByRole('heading', { level: 1 })).toContainText('+ 5');
  await expect(ecran.getByRole('button', { name: 'Accorder cette augmentation' })).toHaveCount(0);
  const direction = await ouvrir(browser, RH, 'direction', `/augmentations?revision=${nom}`);
  await direction.getByRole('button', { name: 'Accorder cette augmentation' }).click();
  const accord = await tiroirPose(direction.getByRole('dialog', { name: 'Accorder cette augmentation' }));
  await accord.getByRole('button', { name: 'Accorder' }).dblclick();
  await expect.poll(async () => (await contrat()).base_salary).toBe(apres);

  // Le mois émis n'a pas bougé : sa différence se demande en rappel, et une autre personne l'approuvera.
  await ecran.reload();
  await expect(ecran.getByRole('region', { name: 'Rappels des mois déjà émis' })).toContainText(NOM);
  await ecran.getByRole('button', { name: 'Demander les rappels cochés' }).click();
  const demande = await tiroirPose(ecran.getByRole('dialog', { name: 'Demander ces rappels' }));
  await demande.getByRole('button', { name: 'Demander ces rappels' }).dblclick();
  // Un autre parcours a pu laisser un mois d'après émis : seul celui-ci se compte.
  const duMois = async () =>
    (await rappels()).filter((r) => r.origin_year === MOIS.period_year && r.origin_month === MOIS.period_month);
  await expect.poll(async () => (await duMois()).map((r) => r.amount)).toEqual([apres - avant]);
});

test('le gestionnaire RH ne lit aucun salaire ici, et la page dit pourquoi', async ({ browser }) => {
  const ecran = await ouvrir(browser, RH, 'gestrh', '/augmentations');
  await expect(ecran.locator('main')).toContainText('n’a pas le droit de les lire');
  await expect(ecran.getByRole('link', { name: 'Préparer une augmentation' })).toHaveCount(0);
});
