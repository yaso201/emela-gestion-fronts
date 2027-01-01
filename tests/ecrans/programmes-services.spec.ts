/* Le premier jour sans le bureau (MANDAT-G27) : un programme, ses échéances et son premier prix se posent ici, et le campus les reprend ;
   nos filières et nos services s'ouvrent à l'écran ; la porte du premier compte de direction est fermée dès qu'une direction existe.
   Chaque passage invente son programme, son année et son service : il se rejoue sans relancer les données. */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

test.describe.configure({ timeout: 120_000 });
const F = (n: number) => new RegExp(new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s') + '\\sF');
const UF = 'university_finance.api';
const neuf = () => Date.now().toString(36).toUpperCase();

let machine: Base;
let admin: Base;
let finance: Base;
test.beforeAll(async () => {
  [machine, admin, finance] = await Promise.all(
    (['machine', 'admin', 'chefcompta'] as const).map((compte) => Base.ouvrir(compte)),
  );
});
test.afterAll(() => Promise.all([machine, admin, finance].map((base) => base?.fermer())));

const tiroir = (page: Page, nom: string | RegExp) => page.getByRole('dialog', { name: nom });
/** Un geste forcé, de la page même : le navigateur y joint la session, comme à qui contournerait le bouton. */
const envoyer = (page: Page, adresse: string, corps: object) =>
  page.evaluate(
    async ([a, c]) => {
      const r = await fetch(a as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(c),
      });
      return { status: r.status, dit: String((await r.json().catch(() => null))?.error ?? '') };
    },
    [adresse, corps] as const,
  );
const fait = (page: Page, texte: string | RegExp) => expect(page.locator('.rh-toast.ok')).toContainText(texte);

test('[A4] un programme posé ici se facture au franc, puis prend le code du campus à deux personnes, sans qu’un franc bouge', async ({
  browser,
}) => {
  const n = neuf();
  const code = `RF-G27-${n}`;
  const nom = `Licence d’essai ${n}`;
  const debut = 2100 + Math.floor(Math.random() * 90); // loin des autres parcours, qui lisent l'année en vigueur
  const annee = `${debut}-${debut + 1}`;
  const page = await ouvrir(browser, RH, 'chefcompta', '/scolarite/grille');

  // Un code mal écrit se refuse en clair, puis le programme naît, marqué « posé ici ».
  await page.getByRole('button', { name: 'Ajouter un programme' }).click();
  const ajout = tiroir(page, 'Ajouter un programme');
  await ajout.getByLabel('Son nom').fill(nom);
  await ajout.getByLabel('Son code').fill('É');
  await ajout.getByRole('button', { name: 'Ajouter le programme' }).click();
  await attendreRefus(page, /de 2 à 30 lettres sans accent/);
  await ajout.getByLabel('Son code').fill(code.toLowerCase());
  await ajout.getByRole('button', { name: 'Ajouter le programme' }).click();
  await fait(page, 'programme ajouté');
  const sansPrix = page
    .getByRole('region', { name: 'Programmes sans prix' })
    .getByRole('listitem')
    .filter({ hasText: nom });
  await expect(sansPrix).toContainText(`${code}, posé ici`);
  await expect(sansPrix.getByRole('button', { name: /^Retirer le programme/ })).toBeVisible();

  // Son prix : 50 000 F de droits, 600 000 F de scolarité.
  await sansPrix.getByRole('button', { name: `Ajouter un prix : ${nom}` }).click();
  const prix = tiroir(page, 'Ajouter un prix');
  await prix.getByRole('textbox', { name: /^Année/ }).fill(annee);
  await prix.getByLabel('Droits d’inscription, en francs').fill('50 000');
  await prix.getByLabel('Scolarité de l’année, en francs').fill('600 000');
  await prix.getByLabel('À partir du').fill('2026-09-01');
  await prix.getByRole('button', { name: 'Ajouter la ligne' }).click();
  await fait(page, 'Ligne ajoutée');

  // Sans échéances, la page le dit, et les fait poser : 40 % puis 60 %. 90 % se refuse.
  await page.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await expect(page.locator('[data-sans-dates]')).toContainText('aucune inscription ne passe');
  await page.getByRole('button', { name: 'Poser les échéances' }).click();
  const dates = tiroir(page, `Les échéances de ${annee}`);
  const ligne = (rang: number) => dates.getByRole('group', { name: `Échéance ${rang}` });
  await ligne(1).getByLabel('Part, en %').fill('40');
  await ligne(1).getByLabel('Au plus tard le').fill(`${debut}-10-31`);
  await ligne(2).getByLabel('Part, en %').fill('50');
  await ligne(2)
    .getByLabel('Au plus tard le')
    .fill(`${debut + 1}-02-28`);
  await expect(dates.getByRole('status')).toContainText('Total : 90 %');
  await dates.getByRole('button', { name: 'Proposer ces échéances' }).click();
  await attendreRefus(page, /100/);
  await ligne(2).getByLabel('Part, en %').fill('60');
  await dates.getByRole('button', { name: 'Proposer ces échéances' }).click();
  await fait(page, 'Échéances proposées');
  await page.goto(`${RH}/scolarite/grille-suivante?annee=${annee}`);
  await expect(page.locator('[data-activer]')).toContainText('un autre responsable de la finance active');

  // Une autre personne les relit et les active, puis le prix.
  const autre = await ouvrir(browser, RH, 'ajuste2', `/scolarite/grille?annee=${annee}`);
  await autre.getByRole('link', { name: 'Relire les échéances' }).click();
  await expect(autre.locator('[data-dates]')).toContainText(`40 % au plus tard le 31/10/${debut}`);
  await autre.getByRole('button', { name: 'Tout activer' }).click();
  await tiroir(autre, `Activer ${annee}`).getByRole('button', { name: 'Tout activer' }).click();
  await fait(autre, 'les échéances sont actives');
  await page.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await expect(page.locator('[data-sans-dates]')).toHaveCount(0);

  // En service, elles se corrigent encore à deux : d'ici là, elles s'arrêtent (A-357).
  await page.getByRole('link', { name: 'Échéances', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: `Échéances ${annee}` })).toBeVisible();
  await page.getByRole('button', { name: /^Corriger les échéances/ }).click();
  const correction = tiroir(page, 'Corriger les échéances');
  await correction
    .getByRole('group', { name: 'Échéance 2' })
    .getByLabel('Au plus tard le')
    .fill(`${debut + 1}-03-31`);
  await correction.getByRole('button', { name: 'Corriger les échéances' }).click();
  await fait(page, 'Échéances corrigées');
  await expect(page.locator('[data-dates]')).toContainText('À activer');
  await page.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await expect(page.locator('[data-sans-dates]')).toContainText('aucune inscription ne passe');
  await autre.goto(`${RH}/scolarite/grille-suivante?annee=${annee}`);
  await expect(autre.locator('[data-dates]')).toContainText(`60 % au plus tard le 31/03/${debut + 1}`);
  await autre.getByRole('button', { name: 'Tout activer' }).click();
  await tiroir(autre, `Activer ${annee}`).getByRole('button', { name: 'Tout activer' }).click();
  await fait(autre, 'les échéances sont actives');
  await page.goto(`${RH}/scolarite/grille?annee=${annee}`);
  const tarif = page.locator('[data-tarif]').filter({ hasText: nom });
  await expect(tarif).toContainText('Programme posé ici');
  await expect(tarif).toContainText(F(240_000)); // 40 % de 600 000
  await tarif.getByRole('button', { name: /^Activer/ }).click();
  await tiroir(page, 'Activer un prix').getByRole('button', { name: 'Activer ce prix' }).click();
  await expect(tarif).toContainText('En vigueur');

  const [matricule, personne] = [`RF-G27-E${n}`, `PERS-28${String(Date.now()).slice(-7)}`];
  await admin.creer('UF Person', { person_id: personne, first_name: 'Awa', last_name: `Essai Liaison ${n}` });
  const rendu = await machine.appeler(`${UF}.student_fees.create_student_fee`, {
    student_id: matricule,
    person_id: personne,
    program: code,
    academic_year: annee,
    academic_level: 'L1',
  });
  expect(rendu.status).toBe('success');
  const frais = async () =>
    (
      await admin.liste('Student Fee', { student_id: matricule }, ['program', 'grand_total', 'outstanding_amount'])
    ).sort((a, b) => a.grand_total - b.grand_total);
  const facture = (programme: string) => [
    { program: programme, grand_total: 50_000, outstanding_amount: 50_000 },
    { program: programme, grand_total: 600_000, outstanding_amount: 600_000 },
  ];
  expect(await frais()).toEqual(facture(code));

  // Le campus parle, et le nomme autrement. Une personne dit que c'est le même, une autre le confirme.
  const leur = `RF-G27-C${n}`;
  await admin.creer('UF Program Ref', {
    program_code: leur,
    program_name: `Licence du campus ${n}`,
    last_synced_on: '2027-01-01 03:00:00',
  });
  await page.reload();
  const etranger = page.locator(`[data-etranger="${code}"]`);
  await etranger.getByRole('button', { name: /^C’est le même que/ }).click();
  const meme = tiroir(page, 'C’est le même que…');
  await meme.getByLabel('Le programme du campus').selectOption(leur);
  await meme.getByRole('button', { name: 'C’est le même', exact: true }).click();
  await fait(page, 'C’est noté');
  await expect(etranger).toContainText('Un autre responsable de la finance le confirme');
  await expect(etranger.getByRole('button', { name: /^Confirmer/ })).toHaveCount(0);
  expect(await frais()).toEqual(facture(code));
  await autre.goto(`${RH}/liaisons`);
  await expect(autre.locator('[data-etrangers]')).toContainText(code);
  await autre.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await autre
    .locator(`[data-etranger="${code}"]`)
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await tiroir(autre, 'C’est le même que…').getByRole('button', { name: 'C’est le même', exact: true }).click();
  await fait(autre, `Un seul programme, sous le code ${leur}`);
  await expect(autre.locator('[data-tarif]').filter({ hasText: `Licence du campus ${n}` })).toContainText(F(600_000));
  expect(await frais()).toEqual(facture(leur));
  expect(await admin.liste('UF Program Ref', { name: code })).toEqual([]);
  await autre.goto(`${RH}/liaisons`);
  await expect(autre.locator('[data-etrangers]').filter({ hasText: code })).toHaveCount(0);

  // La grille s'ouvre sur l'année en vigueur : ce prix la déplacerait pour les autres parcours. Et le campus redevient muet.
  for (const t of await admin.liste('Fee Tariff', { program: leur }))
    await admin.modifier('Fee Tariff', t.name, { is_active: 0 });
  await admin.modifier('UF Program Ref', leur, { is_disabled: 1 });
  await Promise.all([page.context().close(), autre.context().close()]);
});

test('[A4] les dates d’une filière attendent un accord : elle s’arrête seule, et rien ne se facture sur les dates communes', async ({
  browser,
}) => {
  const n = neuf();
  const [code, voisin] = [`RF-G27-D${n}`, `RF-G27-V${n}`];
  const debut = 2200 + Math.floor(Math.random() * 90);
  const annee = `${debut}-${debut + 1}`;
  const activer = async (page: Page) => {
    await page.goto(`${RH}/scolarite/grille-suivante?annee=${annee}`);
    await page.getByRole('button', { name: 'Tout activer' }).click();
    await tiroir(page, `Activer ${annee}`).getByRole('button', { name: 'Tout activer' }).click();
    await fait(page, 'les échéances sont actives');
  };

  // Deux filières à 600 000 F, et des dates communes en trois fois : 180 000, 240 000 et 180 000.
  const prix: string[] = [];
  for (const programme of [code, voisin]) {
    await finance.appeler(`${UF}.referential_sync.add_program`, {
      program: programme,
      program_name: `Filière ${programme}`,
    });
    prix.push(
      await finance.creer('Fee Tariff', {
        program: programme,
        academic_year: annee,
        registration_fee: 50_000,
        tuition_fee: 600_000,
        effective_from: '2026-09-01',
        is_active: 1,
      }),
    );
  }
  await finance.appeler(`${UF}.fee_tariff.propose_schedule`, {
    academic_year: annee,
    value: `30@${debut}-10-31; 40@${debut + 1}-01-31; 30@${debut + 1}-03-31`,
  });
  const autre = await ouvrir(browser, RH, 'ajuste2', `/scolarite/grille?annee=${annee}`);
  await activer(autre);

  // L'une reçoit ses dates à elle, en deux fois : d'ici à l'accord, elle seule s'arrête.
  await finance.creer('Finance Parameter', {
    parameter_key: `FINANCE.FEE.${code}.SCHEDULE.${annee}`,
    parameter_value: `50@${debut}-11-30; 50@${debut + 1}-02-28`,
    effective_from: '2026-09-01',
    is_active: 0,
  });
  await autre.goto(`${RH}/scolarite/grille?annee=${annee}`);
  const alerte = autre.locator('[data-sans-dates]');
  await expect(alerte).toContainText(`Les échéances de Filière ${code} attendent un accord`);
  await expect(alerte).toContainText('aucune inscription n’y passe');
  const ligne = (programme: string) => autre.locator('[data-tarif]').filter({ hasText: programme });
  await expect(ligne(code)).toContainText('ce prix ne se facture pas encore');
  await expect(ligne(code)).not.toContainText(F(180_000));
  await expect(ligne(voisin)).toContainText(F(240_000)); // 40 % de 600 000

  const [matricule, personne] = [`RF-G27-E${n}`, `PERS-27${String(Date.now()).slice(-7)}`];
  await admin.creer('UF Person', { person_id: personne, first_name: 'Awa', last_name: `Essai Dates ${n}` });
  const inscrire = () =>
    machine.appeler(`${UF}.student_fees.create_student_fee`, {
      student_id: matricule,
      person_id: personne,
      program: code,
      academic_year: annee,
    });
  expect((await inscrire()).status).toBe('rejected');
  expect(await admin.liste('Student Fee', { student_id: matricule })).toEqual([]);

  // Accordées, elles servent : deux fois 300 000 F.
  await activer(autre);
  await autre.goto(`${RH}/scolarite/grille?annee=${annee}`);
  await expect(alerte).toHaveCount(0);
  await expect(ligne(code)).toContainText(F(300_000)); // 50 % de 600 000
  expect((await inscrire()).status).toBe('success');
  const [scolarite] = await admin.liste('Student Fee', { student_id: matricule, grand_total: 600_000 });
  const parts = await admin.liste('Fee Schedule Item', { fee_reference: scolarite.name }, ['amount']);
  expect(parts.map((p) => p.amount)).toEqual([300_000, 300_000]);

  // La grille s'ouvre sur l'année en vigueur : ces prix la déplaceraient pour les autres parcours.
  for (const t of prix) await admin.modifier('Fee Tariff', t, { is_active: 0 });
  await autre.context().close();
});

test('[A4] qui n’écrit pas la grille n’y ajoute aucun programme', async ({ browser }) => {
  for (const compte of ['compta', 'direction'] as const) {
    const page = await ouvrir(browser, RH, compte, '/scolarite/grille');
    await expect(page.getByRole('heading', { level: 1, name: 'Grille des prix' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ajouter un programme' })).toHaveCount(0);
    const essai = await envoyer(page, '/api/scolarite/geste', {
      geste: 'ajouter_programme',
      programme: 'RF-G27-NON',
      nom: 'Refusé',
    });
    expect(essai.status).toBe(403);
    await page.context().close();
  }
  expect(await admin.liste('UF Program Ref', { name: 'RF-G27-NON' })).toEqual([]);
});

test('[A5] une filière s’ajoute, se choisit, se ferme et se rouvre ; celles d’usine ne se proposent plus', async ({
  browser,
}) => {
  const nom = `Rf-g Filière ${neuf()}`;
  const page = await ouvrir(browser, RH, 'drh', '/services');
  await expect(page.locator('[data-service="Marketing"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await tiroir(page, 'Ajouter une filière ou un service').getByLabel('Son nom').fill(nom);
  await tiroir(page, 'Ajouter une filière ou un service').getByRole('button', { name: 'Ajouter', exact: true }).click();
  await fait(page, 'est ajouté');
  const ligne = page.locator(`[data-service="${nom}"]`);
  await expect(ligne).toContainText('Personne n’y est rattaché');

  // Elle se choisit à l'embauche ; un service d'usine, non.
  const recrute = await ouvrir(browser, RH, 'gestrh', '/recrutement');
  const choix = recrute.getByLabel('Filière ou service');
  await expect(choix.locator('option', { hasText: nom })).toHaveCount(1);
  await expect(choix.locator('option', { hasText: 'Marketing' })).toHaveCount(0);

  await ligne.getByRole('button', { name: `Fermer : ${nom}` }).click();
  await tiroir(page, 'Fermer ce service').getByRole('button', { name: 'Fermer ce service' }).click();
  await fait(page, 'est fermé');
  await recrute.reload();
  await expect(choix.locator('option', { hasText: nom })).toHaveCount(0);
  await ligne.getByRole('button', { name: `Rouvrir : ${nom}` }).click();
  await tiroir(page, 'Rouvrir ce service').getByRole('button', { name: 'Rouvrir' }).click();
  await fait(page, 'est rouvert');
  await recrute.context().close();

  // La direction lit ; le serveur refuse ses gestes.
  const direction = await ouvrir(browser, RH, 'direction', '/services');
  await expect(direction.locator(`[data-service="${nom}"]`)).toBeVisible();
  await expect(direction.getByRole('button', { name: /^(Ajouter|Fermer|Rouvrir)/ })).toHaveCount(0);
  const essai = await envoyer(direction, '/api/services/geste', { geste: 'ajouter_service', nom: 'Rf-g Refusé' });
  expect(essai.status).toBe(403);
  expect(await admin.liste('Department', { department_name: 'Rf-g Refusé' })).toEqual([]);
  await direction.context().close();

  // Refermée : les listes des autres parcours ne s'allongent pas à chaque passage.
  await ligne.getByRole('button', { name: `Fermer : ${nom}` }).click();
  await tiroir(page, 'Fermer ce service').getByRole('button', { name: 'Fermer ce service' }).click();
  await fait(page, 'est fermé');
  await page.context().close();
});

test('[A1] une direction existe : la porte du premier compte est fermée, à l’écran comme au serveur', async ({
  browser,
}) => {
  const page = await ouvrir(browser, RH, 'admin', '/comptes');
  await expect(page.getByRole('heading', { name: 'Chercher une personne' })).toBeVisible();
  await expect(page.locator('[data-premiere-direction]')).toHaveCount(0);
  const essai = await envoyer(page, '/api/comptes/direction', {
    adresse: 'rf-g27-intrus@exemple.test',
    adresse2: 'rf-g27-intrus@exemple.test',
    prenom: 'Awa',
    nom: 'Essai Intrus',
    genre: 'Female',
    naissance: '1980-01-01',
    entree: '2027-01-01',
  });
  expect(essai.status).toBe(403);
  expect(essai.dit).toContain('a déjà son compte');
  expect(await admin.liste('User', { name: 'rf-g27-intrus@exemple.test' })).toEqual([]);
  expect(await admin.liste('Employee', { company_email: 'rf-g27-intrus@exemple.test' })).toEqual([]);
  await page.context().close();
});
