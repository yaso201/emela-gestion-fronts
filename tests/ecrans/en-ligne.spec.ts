/* Payer sa scolarité en ligne, du lien au reçu, puis jusqu'au virement du prestataire. Le prestataire est faux, sur cette machine :
   `banc/en_ligne.py` dit comment le lancer. Chaque montant se relit en base, par une session à part.
   Un essai prend un étudiant qui n'a encore rien payé : le parcours se rejoue sans relancer les données. */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { attendreRefus, Base, ouvrir, RH } from './outils';

test.describe.configure({ timeout: 60_000 });
const LIRE = 'university_finance.api.scolarite_lecture.read_account';
const EN_LIGNE = 'university_finance.api.online_payment.read_online_payments';
const F = (n: number) => new RegExp(new Intl.NumberFormat('fr-FR').format(n).replace(/\s/g, '\\s') + '\\sF');

let base: Base;
test.beforeAll(async () => {
  base = await Base.ouvrir('ajuste');
});
test.afterAll(() => base?.fermer());

const scolarite = async (matricule: string): Promise<any> =>
  (await base.lire(LIRE, { student_id: matricule })).fees.find((f: any) => f.fee_category === 'Scolarite');
/** (dû, payé, reste) de sa scolarité. */
const etat = async (matricule: string): Promise<number[]> => {
  const f = await scolarite(matricule);
  return [f.grand_total, f.paid_amount, f.outstanding_amount];
};
async function etudiantNeuf(): Promise<string> {
  const siens = { student_id: ['like', 'RF-G23-%'] };
  const pris = new Set((await base.liste('Online Payment', siens, ['student_id'])).map((p) => p.student_id));
  const frais = await base.liste('Student Fee', { ...siens, outstanding_amount: 600_000 }, ['student_id']);
  const libre = frais.map((f) => f.student_id).find((m) => !pris.has(m));
  expect(libre, 'plus aucun étudiant neuf : relancez tests/ecrans/banc/en_ligne.py').toBeTruthy();
  return libre!;
}

/** La finance copie le lien depuis la fiche de l'étudiant. */
async function copierLien(browser: Browser, matricule: string): Promise<string> {
  const page = await ouvrir(browser, RH, 'ajuste', `/scolarite/etudiant?matricule=${matricule}`);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: RH });
  await page.getByRole('button', { name: /^Copier le lien de paiement/ }).click();
  await expect(page.locator('.rh-toast.ok')).toContainText('Lien copié');
  const lien = await page.evaluate(() => navigator.clipboard.readText());
  await page.context().close();
  expect(lien.startsWith(`${RH}/payer#`)).toBeTruthy();
  return lien;
}

type Payeur = { page: Page; contexte: BrowserContext; adresses: string[] };
/** Un visiteur, sur un téléphone, sans session. `adresses` : tout ce que son navigateur a demandé, et d'où il disait venir. */
async function payeur(browser: Browser, lien: string): Promise<Payeur> {
  const contexte = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await contexte.newPage();
  const adresses: string[] = [];
  page.on('request', (r) => adresses.push(r.url(), r.headers().referer ?? ''));
  await page.goto(lien);
  await expect(page.getByRole('group', { name: 'Que payez-vous ?' })).toBeVisible();
  return { page, contexte, adresses };
}
const payerLaScolarite = (page: Page) => page.getByRole('radio', { name: /^Scolarité/ }).check();
/** Compté : un travail de fond redemande au prestataire. Il attend son tour derrière les autres. */
const compte = (page: Page, n: number) => expect(page.locator('#paye-somme')).toHaveText(F(n), { timeout: 30_000 });
const chezLui = async (page: Page, bouton: string) => {
  await page.waitForURL(/127\.0\.0\.1:8099/);
  await page.getByRole('button', { name: bouton, exact: true }).click();
  await page.waitForURL(`${RH}/payer/retour`);
};

test('[S07] du lien au reçu : une échéance payée se compte au franc, et le lien ne reste nulle part', async ({
  browser,
}) => {
  const matricule = await etudiantNeuf();
  const lien = await copierLien(browser, matricule);
  const secret = lien.split('#')[1];
  const { page, contexte, adresses } = await payeur(browser, lien);
  expect(page.url(), 'le lien a quitté l’adresse').toBe(`${RH}/payer`);
  // La page ne dit ni son matricule, ni son nom entier.
  await expect(page.locator('main')).not.toContainText(matricule);
  await expect(page.locator('main')).not.toContainText('En-ligne');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await payerLaScolarite(page);
  // 600 000 F en trois parts, 30, 40 et 30 % : la première fait 180 000 F.
  await page.getByRole('radio', { name: /Jusqu’à l’échéance du 31\/01\/2027/ }).check();
  await page.getByRole('button', { name: F(180_000) }).click();
  await chezLui(page, 'Payer');
  await compte(page, 180_000);
  await expect(page.locator('#paye')).toContainText('Votre paiement est reçu');
  await expect(page.locator('#paye-reste')).toHaveText(new RegExp(`Il reste ${F(420_000).source}`));

  const [recu] = await Promise.all([
    contexte.waitForEvent('page'),
    page.getByRole('link', { name: 'Voir le reçu' }).click(),
  ]);
  await expect(recu.locator('body')).toContainText(/180.000/);
  const numero = (await page.locator('#paye-recu').textContent())!.replace(/^Reçu |\.$/g, '');
  await expect(recu.locator('body')).toContainText(numero);
  // Un reçu court : ni le matricule, ni le nom entier, à qui n'a que le lien.
  await expect(recu.locator('body')).toContainText('se retire à la scolarité');
  await expect(recu.locator('body')).not.toContainText(matricule);
  await expect(recu.locator('body')).not.toContainText('En-ligne');

  expect(await etat(matricule)).toEqual([600_000, 180_000, 420_000]);
  const [versement] = await base.liste('Student Fee Payment', { receipt_number: numero }, ['amount', 'payment_mode']);
  expect(versement).toEqual({ amount: 180_000, payment_mode: 'Paiement en ligne' });
  expect(adresses.filter((a) => a.includes(secret) && a !== lien)).toEqual([]);
  // Le navigateur n'envoie jamais ce qui suit le dièse ; Playwright, lui, le montre sur la première demande.
  expect(adresses.filter((a) => a === lien).length).toBeLessThanOrEqual(1);
  await contexte.close();
});

test('[S07] l’avis se perd : la page de retour redemande au prestataire, et l’argent se compte une fois', async ({
  browser,
}) => {
  const matricule = await etudiantNeuf();
  const lien = await copierLien(browser, matricule);
  const { page, contexte } = await payeur(browser, lien);
  await payerLaScolarite(page);
  await page.getByRole('radio', { name: 'Un autre montant' }).check();
  await page.getByLabel('Montant en francs').fill('75 000');
  await page.getByRole('button', { name: F(75_000) }).click();
  await chezLui(page, 'Payer, et perdre l’avis'.replace('’', "'"));
  await compte(page, 75_000);
  expect(await etat(matricule)).toEqual([600_000, 75_000, 525_000]);
  // Relue, la page redit la même chose, et rien ne se compte de nouveau.
  await page.reload();
  await compte(page, 75_000);
  expect(await etat(matricule)).toEqual([600_000, 75_000, 525_000]);
  // Le lien rouvert montre ce paiement.
  await page.goto(lien);
  await expect(page.locator('#recents')).toContainText(/75.000 F, le .* : payé/);
  await contexte.close();
});

test('[S07] refusé chez lui : rien ne se compte ; puis trop payé, après un oui : le surplus reste au compte', async ({
  browser,
}) => {
  const matricule = await etudiantNeuf();
  const { page, contexte } = await payeur(browser, await copierLien(browser, matricule));
  await payerLaScolarite(page);
  await page.getByRole('radio', { name: 'Tout ce qui reste' }).check();
  await page.getByRole('button', { name: F(600_000) }).click();
  await chezLui(page, 'Refuser');
  await expect(page.locator('#rate')).toContainText('Rien n’a été compté', { timeout: 30_000 });
  expect(await etat(matricule)).toEqual([600_000, 0, 600_000]);

  await page.getByRole('link', { name: 'Recommencer' }).click();
  await payerLaScolarite(page);
  await page.getByRole('radio', { name: 'Un autre montant' }).check();
  await page.getByLabel('Montant en francs').fill('650000');
  await page.getByRole('button', { name: F(650_000) }).click();
  await expect(page.locator('#accord-dit')).toContainText(new RegExp(`${F(50_000).source} de trop`));
  await page.getByRole('button', { name: /^Payer quand même/ }).click();
  await chezLui(page, 'Payer');
  await compte(page, 650_000);
  await expect(page.locator('#paye-reste')).toContainText(F(50_000));
  expect(await etat(matricule)).toEqual([600_000, 600_000, 0]);
  const avoirs = await base.liste('Fee Credit Note', { student_id: matricule }, ['credit_amount']);
  expect(avoirs.map((a) => a.credit_amount)).toEqual([50_000]);
  await contexte.close();
});

test('[S07] la finance lit le virement au relevé, une autre personne le confirme, puis explique son écart', async ({
  browser,
}) => {
  const matricule = await etudiantNeuf();
  const { page: visiteur, contexte } = await payeur(browser, await copierLien(browser, matricule));
  await payerLaScolarite(visiteur);
  await visiteur.getByRole('radio', { name: 'Un autre montant' }).check();
  await visiteur.getByLabel('Montant en francs').fill('100000');
  await visiteur.getByRole('button', { name: F(100_000) }).click();
  await chezLui(visiteur, 'Payer');
  await compte(visiteur, 100_000);
  await contexte.close();
  const [fiche] = await base.liste('Online Payment', { student_id: matricule }, ['name']);

  const page = await ouvrir(browser, RH, 'ajuste', '/scolarite/en-ligne');
  await expect(page.locator(`[data-paiement="${fiche.name}"]`)).toContainText('Compté');
  await page.locator(`[data-du="${fiche.name}"]`).getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Son virement est arrivé' }).click();
  const tiroir = page.getByRole('dialog', { name: 'Son virement est arrivé' });
  // 100 000 F, moins 1,8 % de commission : 98 200 F attendus.
  await expect(tiroir).toContainText(F(98_200));
  const reference = `RF-G23-${Date.now()}`;
  await tiroir.getByLabel('Référence du virement').fill(reference);
  await tiroir.getByLabel('Le montant que vous lisez au relevé, en francs').fill('98 000');
  await tiroir.getByRole('button', { name: 'Pointer ce virement' }).click();
  await expect(page.locator('[data-suite]')).toContainText('Une autre personne de la finance');
  const lu = page.locator('[data-a-confirmer]').filter({ hasText: reference });
  await expect(lu.getByRole('button', { name: /^Confirmer/ }), 'qui l’a lu ne le confirme pas').toHaveCount(0);
  await expect(page.locator(`[data-du="${fiche.name}"]`)).toContainText('Déjà dans un virement à confirmer');
  await expect(page.locator(`[data-du="${fiche.name}"]`).getByRole('checkbox')).toHaveCount(0);
  await page.context().close();
  const banque = async () => (await base.lire(EN_LIGNE)).payouts.find((v: any) => v.reference === reference).status;
  expect(await banque(), 'rien n’est en banque avant la seconde personne').toBe('À confirmer');

  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/en-ligne');
  await autre
    .locator('[data-a-confirmer]')
    .filter({ hasText: reference })
    .getByRole('button', { name: /^Confirmer/ })
    .click();
  await autre
    .getByRole('dialog', { name: 'Confirmer un virement' })
    .getByRole('button', { name: 'Oui, il est arrivé' })
    .click();
  await expect(autre.locator('[data-suite]')).toContainText(new RegExp(`${F(200).source} de moins que prévu`));
  await expect(autre.locator(`[data-du="${fiche.name}"]`)).toHaveCount(0);
  await autre
    .locator('[data-ecart]')
    .filter({ hasText: reference })
    .getByRole('button', { name: /^Expliquer/ })
    .click();
  const expliquer = autre.getByRole('dialog', { name: 'Expliquer un écart' });
  await expliquer.getByLabel('Expliquez').fill('Frais de virement');
  await expliquer.getByRole('button', { name: 'Enregistrer l’explication' }).click();
  await attendreRefus(autre, /À choisir/);
  await expliquer.getByRole('radio', { name: /De la commission/ }).check();
  await expliquer.getByRole('button', { name: 'Enregistrer l’explication' }).click();
  await expect(autre.locator('.rh-toast.ok')).toContainText('Écart expliqué');
  await autre.context().close();
  const vu = await base.lire(EN_LIGNE);
  const virement = vu.payouts.find((v: any) => v.reference === reference);
  expect([virement.gross_amount, virement.commission_amount, virement.net_amount, virement.gap]).toEqual([
    100_000, 1_800, 98_000, -200,
  ]);
  expect(virement.gap_outcome).toBe("C'est de la commission");
  expect(vu.ledger_gap, 'la comptabilité et les fiches disent la même chose').toBe(0);
});

test('[S07] rendu en partie : l’une écrit ce qui nous en revient, l’autre l’accorde, et il se compte ; rendu en entier, il disparaît', async ({
  browser,
}) => {
  const matricule = await etudiantNeuf();
  /** 100 000 F, dont le prestataire rend aussitôt une partie. Rend son adresse chez lui, et notre fiche. */
  const payer = async (rendreTout: boolean): Promise<any> => {
    const { page, contexte } = await payeur(browser, await copierLien(browser, matricule));
    await payerLaScolarite(page);
    await page.getByRole('radio', { name: 'Un autre montant' }).check();
    await page.getByLabel('Montant en francs').fill('100000');
    await page.getByRole('button', { name: F(100_000) }).click();
    await page.waitForURL(/127\.0\.0\.1:8099/);
    const chezLui = page.url();
    await page.getByRole('button', { name: 'Payer, et en reprendre une partie' }).click();
    await expect(page.locator('#a-part')).toBeVisible({ timeout: 30_000 });
    if (rendreTout) {
      await page.goto(chezLui);
      await page.getByRole('button', { name: 'Tout rendre' }).click();
      await page.waitForURL(`${RH}/payer/retour`);
    }
    await contexte.close();
    return (await fiches()).at(-1);
  };
  const fiches = async () =>
    (await base.liste('Online Payment', { student_id: matricule }, ['name', 'status', 'due_amount'])).sort((x, y) =>
      x.name.localeCompare(y.name),
    );
  const premier = await payer(false);
  expect([premier.status, premier.due_amount]).toEqual(['À part', 0]);

  // 100 000 F payés, 40 000 rendus : 60 000 nous reviennent.
  const commis = await ouvrir(browser, RH, 'ajuste', '/scolarite/en-ligne');
  const ligne = (p: Page, nom: string) => p.locator(`[data-a-part="${nom}"]`);
  await expect(ligne(commis, premier.name).getByRole('button', { name: /^Compter sur/ })).toHaveCount(0);
  await ligne(commis, premier.name)
    .getByRole('button', { name: /^Écrire ce qui nous en revient/ })
    .click();
  const tiroir = commis.getByRole('dialog', { name: 'Ce qui nous en revient' });
  await tiroir.getByLabel('En francs, avant sa commission').fill('60 000');
  await tiroir.getByLabel('Comment le savez-vous ?').fill('Son relevé du jour');
  await tiroir.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(ligne(commis, premier.name).locator('[data-propose]')).toContainText(
    new RegExp(`Vous écrivez.*${F(60_000).source}`),
  );
  await expect(ligne(commis, premier.name).getByRole('button', { name: /^J’accorde/ })).toHaveCount(0);

  const autre = await ouvrir(browser, RH, 'chefcompta', '/scolarite/en-ligne');
  await ligne(autre, premier.name)
    .getByRole('button', { name: /^J’accorde/ })
    .click();
  await autre
    .getByRole('dialog', { name: 'Ce qui nous en revient' })
    .getByRole('button', { name: 'Enregistrer' })
    .click();
  await expect(autre.locator('.rh-toast.ok')).toContainText('Accordé');
  await ligne(autre, premier.name)
    .getByRole('button', { name: /^Compter sur Scolarité/ })
    .click();
  await autre
    .getByRole('dialog', { name: 'Compter cet argent' })
    .getByRole('button', { name: 'Compter', exact: true })
    .click();
  await expect(autre.locator('.rh-toast.ok')).toContainText('Compté. Reçu');
  await autre.context().close();
  expect(await etat(matricule)).toEqual([600_000, 60_000, 540_000]);

  // Un second, que le prestataire finit par rendre en entier.
  const second = await payer(true);
  await expect(async () => {
    await commis.goto(`${RH}/scolarite/en-ligne`);
    await expect(ligne(commis, second.name).locator('[data-dit-maintenant]')).toContainText('« rendu »', {
      timeout: 1000,
    });
  }).toPass({ timeout: 30_000 });
  await ligne(commis, second.name)
    .getByRole('button', { name: /^Le prestataire l’a repris/ })
    .click();
  await commis.getByRole('button', { name: 'Oui, il l’a repris' }).click();
  await expect(commis.locator('.rh-toast.ok')).toContainText('il ne nous le doit plus');
  await expect(ligne(commis, second.name)).toHaveCount(0);
  await commis.context().close();
  expect((await fiches())[1].status).toBe('Repris par le prestataire');
  expect(await etat(matricule)).toEqual([600_000, 60_000, 540_000]);
  expect((await base.lire(EN_LIGNE)).ledger_gap).toBe(0);
});

test('[S07] un lien inventé ou coupé ne dit rien ; un compte sans la finance n’ouvre ni la page, ni le geste', async ({
  browser,
}) => {
  const contexte = await browser.newContext();
  const page = await contexte.newPage();
  await page.goto(`${RH}/payer#${'x'.repeat(43)}`);
  await expect(page.locator('#ferme-dit')).toContainText('Ce lien ne sert plus');
  await contexte.close();

  const matricule = await etudiantNeuf();
  const lien = await copierLien(browser, matricule);
  const finance = await ouvrir(browser, RH, 'ajuste', '/scolarite/en-ligne');
  await finance.getByRole('button', { name: 'Couper des liens' }).click();
  await finance.getByLabel('Matricule de l’étudiant, ou numéro du payeur').fill(matricule);
  await finance.getByRole('button', { name: 'Couper ses liens' }).click();
  await expect(finance.locator('.rh-toast.ok')).toContainText(/lien.? coupé/);
  await finance.context().close();
  const visite = await browser.newContext();
  const coupe = await visite.newPage();
  await coupe.goto(lien);
  await expect(coupe.locator('#ferme-dit')).toContainText('Ce lien ne sert plus');
  await visite.close();

  const rh = await ouvrir(browser, RH, 'gestrh', '/scolarite/en-ligne');
  expect(new URL(rh.url()).pathname).not.toBe('/scolarite/en-ligne');
  await expect(rh.getByRole('link', { name: 'Paiement en ligne' })).toHaveCount(0);
  const codes = await rh.evaluate(() =>
    Promise.all(
      ['geste', 'copier'].map(async (r) => {
        const rep = await fetch(`/api/en-ligne/${r}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ geste: 'fermer', matricule: 'RF-G23-01' }),
        });
        return rep.status;
      }),
    ),
  );
  expect(codes).toEqual([403, 403]);
  await rh.context().close();
});
