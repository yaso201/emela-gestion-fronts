/* Le premier jour (MANDAT-G27, A0) : la comptabilité des versements s'éteint et s'allume à deux, se dit tant qu'elle est éteinte,
   et un bouton rattrape ce qui attendait. Données : banc/comptabilite.py, l'étudiant « RF-G24-ETU ». Le parcours la laisse allumée. */
import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { Base, ouvrir, RH } from './outils';
import type { Compte } from './outils';

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });
const PONT = 'university_finance.api.accounting_bridge';
const REGLAGE = '/parametres#versements';
const nombre = (texte: string | null): number => Number((texte ?? '').replace(/[^\d-]/g, ''));
const jour = () => new Date().toLocaleDateString('sv-SE');

let chefAuServeur: Base;
const pages: Partial<Record<Compte, Page>> = {};
async function chez(browser: Browser, compte: Compte, chemin: string): Promise<Page> {
  if (!pages[compte]) pages[compte] = await ouvrir(browser, RH, compte, chemin);
  else {
    await pages[compte]!.goto('about:blank'); // une ancre seule ne recharge pas la page
    await pages[compte]!.goto(RH + chemin);
  }
  return pages[compte]!;
}
const bloc = (page: Page) => page.locator('[data-ecritures]');
const attendreFait = (page: Page, phrase: RegExp) => expect(page.locator('.rh-toast.ok')).toContainText(phrase);

test.beforeAll(async () => {
  chefAuServeur = await Base.ouvrir('chefcompta');
});
test.afterAll(async () => {
  // Un parcours coupé au milieu ne laisse pas les autres sans écritures.
  const { enabled, pending } = await chefAuServeur.lire(`${PONT}.read_posting`);
  if (!enabled) {
    const direction = await Base.ouvrir('direction');
    if (pending)
      await direction.appeler(`${PONT}.decide_posting`, { name: pending.name, decision: 'reject', seen: pending.seen });
    await chefAuServeur.appeler(`${PONT}.request_posting`, { enable: 1, source: 'RF-G24 remise en place' });
    const { pending: demande } = await chefAuServeur.lire(`${PONT}.read_posting`);
    await direction.appeler(`${PONT}.decide_posting`, {
      name: demande.name,
      decision: 'approve',
      seen: demande.seen,
    });
    await direction.fermer();
  }
  await chefAuServeur.fermer();
  for (const page of Object.values(pages)) await page?.context().close();
});

/** Le chef comptable demande, sa propre page ne lui propose pas d'accorder, et la direction accorde. */
async function changer(browser: Browser, allumer: boolean, source: string): Promise<void> {
  const chef = await chez(browser, 'chefcompta', REGLAGE);
  await expect(bloc(chef).locator('[data-etat]')).toHaveText(allumer ? 'Éteinte' : 'Allumée');
  await bloc(chef)
    .getByRole('button', { name: allumer ? 'Demander à l’allumer' : 'Demander à l’éteindre' })
    .click();
  const demander = chef.getByRole('dialog', { name: 'Demander le changement' });
  await demander.getByLabel('D’après quoi ?').fill(source);
  await demander.getByRole('button', { name: 'Demander', exact: true }).click();
  await attendreFait(chef, /Une autre personne l’accorde/);
  await expect(bloc(chef).locator('[data-etat]')).toHaveText(allumer ? 'Éteinte' : 'Allumée'); // rien n'a changé
  await expect(bloc(chef).getByRole('button', { name: 'Accorder' })).toHaveCount(0);
  const { pending } = await chefAuServeur.lire(`${PONT}.read_posting`);
  const seul = { name: pending.name, decision: 'approve', seen: pending.seen };
  expect(await chefAuServeur.essayer(`${PONT}.decide_posting`, seul)).toBeGreaterThanOrEqual(400);

  const direction = await chez(browser, 'direction', REGLAGE);
  await expect(bloc(direction).locator('[data-demande]')).toContainText(source);
  await bloc(direction).getByRole('button', { name: 'Accorder' }).click();
  const accorder = direction.getByRole('dialog', { name: 'Accorder ce changement' });
  await expect(accorder).toContainText('Rf-g Chef comptable');
  await accorder.getByRole('button', { name: 'Accorder', exact: true }).click();
  await attendreFait(direction, allumer ? /C’est allumé/ : /C’est éteint/);
  await expect(bloc(direction).locator('[data-etat]')).toHaveText(allumer ? 'Allumée' : 'Éteinte');
  await expect(bloc(direction).locator('[data-qui]')).toContainText(
    /à la demande de Rf-g Chef comptable, avec l’accord de Rf-g Direction/,
  );
}

/** Ce que l'accueil de la comptabilité dit attendre : combien de pièces, et l'argent reçu. */
async function attente(page: Page): Promise<[number, number]> {
  await page.goto(`${RH}/comptabilite`);
  const bandeau = page.locator('[data-eteinte]');
  if (!(await bandeau.count())) return [0, 0];
  const dit = (await bandeau.textContent())!.match(
    /(\d+) pièces? attend(?:ent)? depuis le [\d/]+ : ([\d\s]+)\sF reçus/,
  );
  return dit ? [Number(dit[1]), nombre(dit[2])] : [0, 0];
}

test('[A0] éteinte, elle se dit à la caisse et à la comptabilité ; deux personnes l’allument ; un bouton rattrape 12 000 F', async ({
  browser,
}) => {
  await changer(browser, false, 'RF-G24 le site neuf, avant l’avis de l’expert-comptable');
  const chef = pages.chefcompta!;
  const avant = await attente(chef);
  await expect(chef.locator('[data-eteinte]')).toContainText('n’entrent pas encore en comptabilité');

  // La caisse lit une phrase, et aucune somme. Elle encaisse 12 000 F, et donne son reçu.
  const caisse = await chez(browser, 'ajuste', '/scolarite/caisse');
  await expect(caisse.locator('[data-eteinte]')).toContainText('Encaissez et donnez vos reçus comme d’habitude');
  expect(await caisse.locator('[data-eteinte]').textContent()).not.toMatch(/\d\s*F\b/);
  await caisse.goto(`${RH}/scolarite/etudiant?matricule=RF-G24-ETU`);
  await caisse
    .locator('section[data-frais]')
    .filter({ hasText: /^\s*Scolarité 2026-2027/ })
    .getByRole('button', { name: /^Encaisser/ })
    .click();
  const encaisser = caisse.getByRole('dialog', { name: 'Encaisser' });
  await encaisser.getByLabel('Montant reçu, en francs').fill('12000');
  await encaisser.getByLabel('Espèces', { exact: true }).check();
  await encaisser.getByRole('button', { name: 'Relire avant d’encaisser' }).click();
  await encaisser.getByRole('button', { name: /^Encaisser / }).click();
  const recu = (await caisse.locator('[data-recu]').getAttribute('data-recu'))!;
  const ecritures = () =>
    chefAuServeur.liste('Journal Entry', { cheque_no: ['like', `%${recu}%`], docstatus: 1 }, ['name', 'total_debit']);
  expect(await ecritures()).toEqual([]);
  expect(await attente(chef)).toEqual([avant[0] + 1, avant[1] + 12_000]);

  // Allumer n'écrit pas ce qui attend : la page le montre d'abord, combien et pour quelle somme.
  await changer(browser, true, 'RF-G24 avis de l’expert-comptable');
  expect(await ecritures()).toEqual([]);
  await chef.goto(`${RH}/parametres?du=${jour()}&au=${jour()}#versements`);
  const lot = bloc(chef).locator('[data-lot]');
  const [combien, somme] = [
    nombre(await lot.locator('li').last().locator('small').textContent()),
    nombre(await bloc(chef).locator('[data-total]').textContent()),
  ];
  const auGrandLivre = async () =>
    (await chefAuServeur.liste('Journal Entry', { cheque_no: ['like', 'UF-%'], docstatus: 1 }, ['total_debit'])).reduce(
      (total: number, e: { total_debit: number }) => total + e.total_debit,
      0,
    );
  const ecritAvant = await auGrandLivre();
  await bloc(chef)
    .getByRole('button', { name: /^Écrire / })
    .click();
  const ecrire = chef.getByRole('dialog', { name: 'Écrire ces pièces en comptabilité' });
  await expect(ecrire).toContainText('en entier, ou pas du tout');
  await ecrire.getByRole('button', { name: 'Écrire', exact: true }).click();
  await attendreFait(chef, new RegExp(`${combien} pièces? écrites?`));
  expect((await ecritures()).map((e) => e.total_debit)).toEqual([12_000]);
  expect(await auGrandLivre()).toBe(ecritAvant + somme); // la somme annoncée est celle qui s'est écrite, au franc
  const livre = await chefAuServeur.liste('GL Entry', { voucher_no: (await ecritures())[0].name, is_cancelled: 0 }, [
    'account',
    'debit',
    'credit',
  ]);
  expect(livre.map((l) => [l.account.slice(0, 4), l.debit, l.credit]).sort()).toEqual([
    ['5711', 12_000, 0],
    ['7066', 0, 12_000],
  ]);
  await expect(bloc(chef)).toContainText('Rien n’attend entre ces deux dates.');
});

test('[G28] un compte où elle écrit se change à deux : la direction lit l’ancien et le nouveau, et le bureau le refuse', async ({
  browser,
}) => {
  const comptes = async () => (await chefAuServeur.lire(`${PONT}.read_posting`)).accounts as any[];
  const banque = (await comptes()).find((c) => c.field === 'account_bank')!;
  const autre = banque.choices.find((c: { number: string }) => c.number !== banque.number)!;
  const ligneBanque = (page: Page) => bloc(page).locator('[data-comptes] li').first();

  const chef = await chez(browser, 'chefcompta', REGLAGE);
  await expect(ligneBanque(chef)).toContainText(`${banque.number}, ${banque.name}`);
  await chef.getByRole('button', { name: 'Choisir un autre compte pour la banque' }).click();
  const demander = chef.getByRole('dialog', { name: 'Demander un autre compte' });
  await demander.getByLabel('Le nouveau compte de banque').selectOption(autre.number);
  await demander.getByLabel('D’après quoi ?').fill('RF-G24 convention de la seconde banque');
  await demander.getByRole('button', { name: 'Demander', exact: true }).click();
  await attendreFait(chef, /Une autre personne l’accorde/);
  await expect(ligneBanque(chef)).toContainText(banque.number); // une demande ne change rien
  await expect(bloc(chef).getByRole('button', { name: 'Accorder' })).toHaveCount(0);

  const direction = await chez(browser, 'direction', REGLAGE);
  await bloc(direction).getByRole('button', { name: 'Accorder' }).click();
  const accorder = direction.getByRole('dialog', { name: 'Accorder ce compte' });
  await expect(accorder).toContainText(
    `un autre compte pour la banque : ${autre.number}, ${autre.name}, au lieu de ${banque.number}, ${banque.name}`,
  );
  await accorder.getByRole('button', { name: 'Accorder', exact: true }).click();
  await attendreFait(direction, /Le compte est changé/);
  await expect(ligneBanque(direction)).toContainText(`${autre.number}, ${autre.name}`);
  await expect(bloc(direction).locator('[data-etat]')).toHaveText('Allumée');

  // Une personne seule ne le remet pas au bureau de Frappe, même l'administration.
  for (const compte of ['direction', 'admin'] as const) {
    const bureau = await Base.ouvrir(compte);
    expect(
      await bureau.tenter('Fiscal Social Settings', 'Fiscal Social Settings', { account_bank: null }),
      compte,
    ).toBe(403);
    await bureau.fermer();
  }
  // Et l'ancien revient, à deux.
  await chefAuServeur.appeler(`${PONT}.request_account`, {
    field: 'account_bank',
    number: banque.number,
    source: 'RF-G24 remise en place',
  });
  const { pending } = await chefAuServeur.lire(`${PONT}.read_posting`);
  const accord = await Base.ouvrir('direction');
  await accord.appeler(`${PONT}.decide_posting`, { name: pending.name, decision: 'approve', seen: pending.seen });
  await accord.fermer();
  expect((await comptes()).find((c) => c.field === 'account_bank')!.number).toBe(banque.number);
});

test('[A0] chacun son droit : la comptable lit et ne demande pas, la RH et la paie n’y entrent pas', async ({
  browser,
}) => {
  const comptable = await chez(browser, 'compta', REGLAGE);
  await expect(bloc(comptable).locator('[data-etat]')).toHaveText('Allumée');
  await expect(bloc(comptable).locator('[data-ouvre]')).toHaveCount(0); // « Voir ces dates » reste : c'est une lecture
  await expect(comptable.locator('main [data-roles]:not([data-roles~="finance"])').first()).toBeHidden();
  const gestes: Record<string, Record<string, unknown>> = {
    request_posting: { enable: 0, source: 'x' },
    request_account: { field: 'account_bank', number: '5211', source: 'x' },
    decide_posting: { name: 'x', decision: 'approve', seen: 'x' },
    write_catch_up: { from_date: jour(), to_date: jour(), seen: 'x' },
  };
  for (const compte of ['compta', 'rh', 'paie', 'salarie'] as const) {
    const session = await Base.ouvrir(compte);
    for (const [geste, corps] of Object.entries(gestes))
      expect(await session.essayer(`${PONT}.${geste}`, corps), `${compte} ${geste}`).toBe(403);
    if (compte !== 'compta')
      for (const lecture of ['read_posting', 'read_catch_up', 'read_posting_notice'])
        expect(await session.sonder(`${PONT}.${lecture}`, {}), `${compte} ${lecture}`).toBe(403);
    await session.fermer();
  }
});
