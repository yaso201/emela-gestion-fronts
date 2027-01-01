/* Payer un vacataire, de l'engagement au registre. Chacun tient son rôle, avec son compte : la RH saisit, le responsable
   de filière certifie, le vacataire dépose, la finance contrôle, une autre personne paie. Chaque geste est relu au serveur. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';
import { attendreRefus, adresse, Base, ESS, ouvrir, RH, CAISSE, choisirCaisse } from './outils';
import type { Compte } from './outils';

const API = 'benin_hr.api';
const MOTIF = 'Parcours d’écran';
const NOMS = {
  vacataire: 'Rf-g Vac Cheque',
  vacvirement: 'Rf-g Vac Virement',
  vacmobile: 'Rf-g Vac Mobile',
  vacespeces: 'Rf-g Vac Especes',
} as const;
type Vacataire = keyof typeof NOMS;
type Mois = { year: string; month: string };
const mois = (year: string, month: string): Mois => ({ year, month });
const cle = (m: Mois) => `${m.year}-${m.month}`;
const unique = () => `${Date.now()}`.slice(-9) + Math.floor(Math.random() * 90 + 10);

/** Un appel au serveur, sous un compte, dans sa propre session. */
async function sous<T>(compte: Compte, faire: (base: Base) => Promise<T>): Promise<T> {
  const base = await Base.ouvrir(compte);
  try {
    return await faire(base);
  } finally {
    await base.fermer();
  }
}
const etats = (m: Mois): Promise<any[]> => sous('rh', (b) => b.lire(`${API}.vacation_service.list_service_states`, m));
const notes = (m: Mois): Promise<any[]> =>
  sous('rh', (b) => b.lire(`${API}.ess_facture.list_fee_notes`, { periode: cle(m) }));
const noteDe = async (m: Mois, qui: Vacataire) =>
  (await notes(m)).find((n) => n.beneficiaire_nom === NOMS[qui] && n.statut !== 'Annulee');
const etatDe = async (m: Mois, qui: Vacataire) =>
  (await etats(m)).find((e) => e.beneficiary_name === NOMS[qui] && e.status !== 'Annule');

/** Remet un mois de vacations à zéro, par les gestes du serveur : payé, il se dépaie ; noté, il se renvoie. */
async function liberer(m: Mois): Promise<void> {
  const aVous = (await notes(m)).filter((n) => Object.values(NOMS).includes(n.beneficiaire_nom));
  await sous('finance', async (b) => {
    const annulerOrdres = async () => {
      for (const o of await b.lire(`${API}.vacation_payment.list_note_orders`))
        if (o.status === 'Prepare')
          await b.appeler(`${API}.payment_documents.cancel_transfer_order`, { order: o.transfer_order, reason: MOTIF });
    };
    await annulerOrdres();
    const { books } = await b.appeler(`${API}.payment_documents.get_cheque_book`);
    const cheques = new Map(books.flatMap((c: any) => c.numbers).map((c: any) => [c.journal_entry, c.cheque]));
    for (const ecriture of new Set(aVous.filter((n) => n.statut === 'Payee').map((n) => n.payment_journal_entry)))
      if (cheques.has(ecriture))
        await b.appeler(`${API}.payment_documents.cancel_cheque`, { cheque: cheques.get(ecriture), reason: MOTIF });
      else
        await b.appeler(`${API}.vacation_payment.cancel_note_payment`, {
          journal_entry: ecriture,
          reason: MOTIF,
          cash_drawer: CAISSE,
        });
    await annulerOrdres(); // l'écriture annulée, son ordre attend de nouveau la banque
  });
  await sous('chefcompta', async (b) => {
    for (const n of aVous)
      if (['Transmise', 'Payee'].includes(n.statut))
        await b.appeler(`${API}.ess_facture.return_fee_note`, { name: n.name, reason: MOTIF });
  });
  await sous('rh', async (b) => {
    for (const e of await b.lire(`${API}.vacation_service.list_service_states`, m)) {
      if (e.status === 'Annule' || !Object.values(NOMS).includes(e.beneficiary_name)) continue;
      let { seen, status } = await b.lire(`${API}.vacation_service.get_service_state`, { name: e.name });
      if (['Certifie', 'Note emise'].includes(status))
        ({ seen } = await b.appeler(`${API}.vacation_service.reopen_service_state`, {
          name: e.name,
          reason: MOTIF,
          seen,
        }));
      await b.appeler(`${API}.vacation_service.cancel_service_state`, { name: e.name, reason: MOTIF, seen });
    }
  });
}

type Seance = { jour: number; de?: string; a?: string; type?: string; filiere?: string };
const enServeur = (m: Mois, s: Seance) => ({
  session_date: `${cle(m)}-${String(s.jour).padStart(2, '0')}`,
  start_time: s.de ?? '08:00',
  end_time: s.a ?? '10:00',
  course_type: s.type ?? 'CM',
  subject: 'Matière d’essai',
  ...(s.filiere ? { department: s.filiere } : {}),
});
const RESPONSABLE: Record<Vacataire, Compte> = {
  vacataire: 'filiere',
  vacvirement: 'filiere',
  vacmobile: 'filiere',
  vacespeces: 'filiere2',
};
const fiche = (b: Base, qui: Vacataire) =>
  b.liste('Beneficiaire Externe', { contact_email: adresse(qui) }).then((l) => l[0].name as string);

/** Une autre personne confirme les coordonnées qu'un parcours a changées. */
const confirmer = (qui: Vacataire) =>
  sous('finance', async (b) => {
    for (const c of await b.appeler(`${API}.vacation_payment.get_changed_coordinates`))
      if (c.nom_complet === NOMS[qui])
        await b.appeler(`${API}.vacation_payment.confirm_coordinates`, { beneficiary: c.name, seen: c.seen });
  });

/** Amène un vacataire à une étape, par le serveur : pour les parcours qui partent de là. Rend l'état, puis la note. */
async function amener(
  m: Mois,
  qui: Vacataire,
  jusqua: 'saisi' | 'certifie' | 'note' | 'transmise' | 'payable',
  seances: Seance[] = [{ jour: 5 }],
): Promise<{ etat: string; note: string }> {
  const etat = await sous('rh', async (b) =>
    b.appeler(`${API}.vacation_service.save_service_state`, {
      beneficiary: await fiche(b, qui),
      ...m,
      lines: seances.map((s) => enServeur(m, s)),
    }),
  );
  if (jusqua === 'saisi') return { etat: etat.name, note: '' };
  await sous(RESPONSABLE[qui], (b) =>
    b.appeler(`${API}.vacation_service.certify_service_state`, { name: etat.name, seen: etat.seen }),
  );
  if (jusqua === 'certifie') return { etat: etat.name, note: '' };
  const { note, montant } = await sous('rh', async (b) => {
    const { seen } = await b.lire(`${API}.vacation_service.get_service_state`, { name: etat.name });
    const n = await b.appeler(`${API}.ess_facture.issue_fee_note`, { state: etat.name, seen });
    if (jusqua !== 'note') await b.appeler(`${API}.ess_facture.transmettre_facture`, { name: n.name });
    return { note: n.name as string, montant: n.montant as number };
  });
  if (jusqua !== 'payable') return { etat: etat.name, note };
  await sous('compta', (b) => b.appeler(`${API}.ess_facture.validate_note_invoice`, { note }));
  for (const [kind, amount] of [
    ['Facture normalisee', montant],
    ['Recu AIB', 1000],
  ] as const) {
    const n = unique();
    const { piece } = await sous('rh', (b) =>
      b.appeler(`${API}.ess_facture.deposit_piece`, {
        note,
        kind,
        amount,
        number: `N${n}`,
        code: `C${n}`,
        document_date: enServeur(m, { jour: 28 }).session_date,
        content: pdf(n).toString('base64'),
      }),
    );
    await sous('compta', (b) => b.appeler(`${API}.ess_facture.review_piece`, { piece, accept: 1 }));
  }
  return { etat: etat.name, note };
}

/** Un vrai PDF d'une page, différent à chaque fois : une pièce déjà servie se refuse. */
function pdf(texte: string): Buffer {
  const objets = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>',
    `<</Title(${texte})>>`,
  ];
  let corps = '%PDF-1.4\n';
  const places = objets.map((o, i) => {
    const place = corps.length;
    corps += `${i + 1} 0 obj${o}endobj\n`;
    return place;
  });
  const table = places.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(
    `${corps}xref\n0 5\n0000000000 65535 f \n${table}trailer<</Size 5/Root 1 0 R/Info 4 0 R>>\nstartxref\n${corps.length}\n%%EOF`,
  );
}

const tiroir = (ecran: Page) => ecran.locator('.rh-drawer.is-open, .hr-drawer.is-open');
const reussi = (ecran: Page, dit: RegExp) =>
  expect(ecran.locator('.rh-toast.ok, .hr-toast.ok').filter({ hasText: dit })).toBeVisible();
/** Ouvre le tiroir, le remplit, l'envoie. */
async function geste(ecran: Page, bouton: Locator, remplir?: (t: Locator) => Promise<void>): Promise<void> {
  await bouton.click();
  await expect(tiroir(ecran)).toBeVisible();
  await remplir?.(tiroir(ecran));
  await tiroir(ecran).locator('[data-envoyer]').click();
}
const appeler = (ecran: Page, route: string, corps: unknown) =>
  ecran.evaluate(
    async ([r, c]) => {
      const rep = await fetch(r as string, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(c),
      });
      return { status: rep.status, corps: await rep.text() };
    },
    [route, corps] as const,
  );
/** Tout ce que le navigateur reçoit, page et réponses. */
function ecouter(ecran: Page): () => Promise<string> {
  const recus: Promise<string>[] = [];
  ecran.on('response', (r) => {
    if (/html|json/.test(r.headers()['content-type'] ?? '')) recus.push(r.text().catch(() => ''));
  });
  return async () => (await Promise.all(recus)).join('\n');
}
/** « 20000 », « 20 000 », « 20.000 » : toutes les façons d'écrire ce montant. */
const formes = (n: number) =>
  new RegExp(`(?<!\\d)${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '[\\s\\u00a0\\u202f.,]?')}(?!\\d)`);
const deposer =
  (n: string, montant: string, facture: boolean, contenu = pdf(n)) =>
  async (t: Locator) => {
    await t.getByLabel('Numéro imprimé sur la pièce').fill(`N${n}`);
    if (facture) await t.getByLabel('Code de la facture normalisée').fill(`C${n}`);
    await expect(t.getByLabel('Date de la pièce')).toHaveValue('');
    await t.getByLabel('Date de la pièce').fill('2026-12-15');
    await t.getByLabel('Montant écrit sur la pièce, en francs').fill(montant);
    await t.getByLabel('Le fichier').setInputFiles({ name: 'piece.pdf', mimeType: 'application/pdf', buffer: contenu });
  };

const remplirEngagement = (p: Record<string, string>) => async (t: Locator) => {
  await expect(t.getByLabel('Date de naissance')).toHaveValue(''); // jamais celle du jour, que personne ne relirait
  for (const [libelle, valeur] of Object.entries({
    Prénom: 'Rf-g Vac',
    'Grade ou diplôme (facultatif)': 'Rf-g Docteur',
    'Date de naissance': '1988-03-02',
    'Début du contrat': '2026-10-01',
    ...p,
  }))
    await t.getByLabel(libelle, { exact: true }).fill(valeur);
  await t.getByLabel('Filière').selectOption({ label: 'Rf-g Informatique' });
  await t.getByLabel('Genre').selectOption({ label: 'Femme' });
};
const dossiers = (email: string) =>
  sous('rh', (b) =>
    b.liste('Employee', { company_email: email }, [
      'name',
      'status',
      'custom_affiliation_type',
      'custom_identity_pending',
      'contract_end_date',
    ]),
  );
const fichesDe = (email: string) =>
  sous('rh', (b) =>
    b.liste('Beneficiaire Externe', { contact_email: email }, ['name', 'nom_complet', 'ifu', 'employee', 'grade']),
  );

// ------------------------------------------------------------------------------------------------ engager

test('[V01] engager : un dossier hors paie, sa fiche et son IFU, relus en base', async ({ browser }) => {
  const n = unique();
  const email = `rf-g-vac-${n}@exemple.test`;
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  await expect(rh.locator('[data-a-regler]')).toContainText('Rf-g Vac Ancien');
  const remplir = remplirEngagement({
    Nom: n,
    'Adresse e-mail': email,
    'Numéro IFU': '320000',
    'Dernier jour du contrat (facultatif)': '2027-07-31',
  });
  await geste(rh, rh.getByRole('button', { name: 'Engager un vacataire' }), remplir);
  await attendreRefus(rh, /treize chiffres.*pas de facture normalisée, donc pas de paiement/);
  expect(await dossiers(email)).toHaveLength(0);

  await tiroir(rh).getByLabel('Numéro IFU').fill(`32 ${n}`);
  await tiroir(rh).locator('[data-envoyer]').dblclick();
  await reussi(rh, /Vacataire engagé/);
  await expect(rh.locator('[data-suite]')).toContainText('la liaison avec le campus n’est pas réglée');
  const [dossier, ...autres] = await dossiers(email);
  expect(autres).toHaveLength(0);
  expect(dossier).toMatchObject({
    status: 'Active',
    custom_affiliation_type: 'instructor_vacataire',
    custom_identity_pending: 1,
    contract_end_date: '2027-07-31',
  });
  expect(await fichesDe(email)).toMatchObject([
    { nom_complet: `Rf-g Vac ${n}`, ifu: `32${n}`, employee: dossier.name, grade: 'Rf-g Docteur' },
  ]);

  // La même adresse : le dossier qui la porte est nommé, et rien ne s'ajoute.
  await geste(
    rh,
    rh.getByRole('button', { name: 'Engager un vacataire' }),
    remplirEngagement({
      Nom: 'Encore',
      'Adresse e-mail': email,
      'Numéro IFU': `33${n}`,
      'Dernier jour du contrat (facultatif)': '2027-07-31',
    }),
  );
  await attendreRefus(rh, new RegExp(dossier.name));
  expect(await dossiers(email)).toHaveLength(1);
});

test('[V01] fiche refusée après l’engagement : on la retrouve et on la finit, sans second dossier', async ({
  browser,
}) => {
  const n = unique();
  const email = `rf-g-vac-${n}@exemple.test`;
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  // L'IFU d'un autre : le dossier naît, la fiche est refusée.
  await geste(
    rh,
    rh.getByRole('button', { name: 'Engager un vacataire' }),
    remplirEngagement({
      Nom: n,
      'Adresse e-mail': email,
      'Numéro IFU': '3200000000045',
      'Dernier jour du contrat (facultatif)': '2027-07-31',
    }),
  );
  await expect(rh.locator('[data-suite]')).toContainText('Ne l’engagez pas une seconde fois');
  expect(await fichesDe(email)).toHaveLength(0);

  const ligne = rh.locator('[data-a-regler] li').filter({ hasText: n });
  await expect(ligne).toContainText('Pas de fiche de paiement');
  await geste(rh, ligne.getByRole('button', { name: 'Compléter la fiche' }), async (t) => {
    await expect(t.getByLabel('Adresse e-mail')).toHaveValue(email);
    await t.getByLabel('Numéro IFU').fill(`34${n}`);
    await t.getByLabel('Filière').selectOption({ label: 'Rf-g Informatique' });
  });
  await reussi(rh, /Fiche de paiement enregistrée/);
  expect(await dossiers(email)).toHaveLength(1);
  expect(await fichesDe(email)).toMatchObject([{ ifu: `34${n}` }]);
});

test('[V03] sans date de fin : nommé, puis fixé ; une fin avant le début est refusée', async ({ browser }) => {
  const n = unique();
  const email = `rf-g-vac-${n}@exemple.test`;
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  await geste(rh, rh.getByRole('button', { name: 'Engager un vacataire' }), async (t) => {
    await remplirEngagement({ Nom: n, 'Adresse e-mail': email, 'Numéro IFU': `35${n}` })(t);
  });
  await attendreRefus(rh, /Donnez la date de fin, ou cochez/);
  await tiroir(rh)
    .getByLabel(/La date de fin n’est pas encore connue/)
    .check();
  await tiroir(rh).locator('[data-envoyer]').click();
  await reussi(rh, /Vacataire engagé/);

  const ligne = rh.locator('[data-a-regler] li').filter({ hasText: n });
  await expect(ligne).toContainText('Pas de date de fin');
  // Aucune date d'avance : deux clics distraits couperaient son accès la nuit même.
  await geste(rh, ligne.getByRole('button', { name: 'Fixer la fin' }));
  await attendreRefus(rh, /À remplir : Dernier jour du contrat/);
  await tiroir(rh).getByLabel('Dernier jour du contrat').fill('2026-09-01');
  await tiroir(rh).locator('[data-envoyer]').click();
  await attendreRefus(rh, /La fin doit venir après le début, le 01\/10\/2026/);
  expect((await dossiers(email))[0].contract_end_date).toBeNull();
  await tiroir(rh).getByLabel('Dernier jour du contrat').fill('2027-06-30');
  await tiroir(rh).locator('[data-envoyer]').click();
  await reussi(rh, /Fin fixée au 30\/06\/2027/);
  expect((await dossiers(email))[0].contract_end_date).toBe('2027-06-30');
  await expect(ligne).not.toContainText('Pas de date de fin');
});

// ------------------------------------------------------------------------------------------------ régler

test('[V02] un tarif : posé par la direction RH, gardé dès qu’il a servi', async ({ browser }) => {
  const n = unique();
  const drh = await ouvrir(browser, RH, 'drh', '/vacataires/reglages');
  await geste(drh, drh.getByRole('button', { name: 'Nouveau tarif' }), async (t) => {
    await t.getByLabel('Pour les séances payées comme').selectOption('TD');
    await t.getByLabel('Grade ou diplôme').fill(`Rf-g Essai ${n}`);
    await t.getByLabel('Tarif de l’heure, en francs').fill('8 500');
    await t.getByLabel('À partir du').fill('2026-02-01');
  });
  await reussi(drh, /Tarif enregistré/);
  const lire = () =>
    sous('drh', (b) => b.liste('Vacation Rate', { grade: `Rf-g Essai ${n}` }, ['hourly_rate', 'effective_from']));
  expect(await lire()).toEqual([{ hourly_rate: 8500, effective_from: '2026-02-01' }]);
  await geste(drh, drh.getByRole('button', { name: new RegExp(`Retirer le tarif TD, Rf-g Essai ${n}`) }));
  await reussi(drh, /Tarif retiré/);
  expect(await lire()).toEqual([]);

  // Retiré puis reposé ailleurs, à un autre prix : la page ancienne ne retire pas celui qu'elle n'a pas montré.
  const tarif = { session_kind: 'TD', grade: `Rf-g Essai ${n}`, effective_from: '2026-02-01' };
  const premier = await sous('drh', (b) => b.creer('Vacation Rate', { ...tarif, hourly_rate: 8500 }));
  await drh.reload();
  await sous('drh', (b) => b.supprimer('Vacation Rate', premier));
  const second = await sous('drh', (b) => b.creer('Vacation Rate', { ...tarif, hourly_rate: 9000 }));
  expect(second).toBe(premier);
  await geste(drh, drh.getByRole('button', { name: new RegExp(`Retirer le tarif TD, Rf-g Essai ${n}`) }));
  await attendreRefus(drh, /Ce réglage a changé/);
  expect(await lire()).toEqual([{ hourly_rate: 9000, effective_from: '2026-02-01' }]);
  await sous('drh', (b) => b.supprimer('Vacation Rate', second));

  // Un tarif qui a certifié des heures : le serveur le garde, et l'écran dit pourquoi.
  const m = mois('2026', '03');
  await liberer(m);
  await amener(m, 'vacataire', 'certifie');
  await drh.reload();
  await geste(drh, drh.getByRole('button', { name: 'Retirer le tarif CM, Rf-g Docteur, du 01/01/2026' }));
  await attendreRefus(drh, /servi|certifi/);

  const rh = await ouvrir(browser, RH, 'gestrh', '/vacataires/reglages');
  await expect(rh.locator('main')).toContainText('Changer ces réglages revient à la direction RH');
  await expect(rh.locator('main [data-ouvre]')).toHaveCount(0);
  const force = await appeler(rh, '/api/vacataires/geste', {
    geste: 'poser_tarif',
    nature: 'CM',
    grade: `Rf-g Essai ${n}`,
    tarif: '1',
    debut: '2026-02-01',
  });
  expect(force.status).toBeGreaterThanOrEqual(400);
  expect(force.corps).toContain('direction RH');
  await liberer(m);
});

// ------------------------------------------------------------------------------------------------ le mois complet

/** Saisit une séance par vacataire, à l'écran. */
async function saisir(rh: Page, m: Mois, qui: Vacataire, seances: Seance[]): Promise<void> {
  await rh.goto(`${RH}/vacataires/saisie?mois=${cle(m)}`);
  await rh.getByLabel('Vacataire').selectOption({ label: `${NOMS[qui]}, ${adresse(qui)}` });
  await rh.getByRole('button', { name: 'Continuer' }).click();
  for (const [i, s] of seances.entries()) {
    if (i) await rh.getByRole('button', { name: 'Ajouter une séance' }).click();
    const ligne = rh.locator('[data-seance]').nth(i);
    await ligne.getByLabel('Jour').fill(`${cle(m)}-${String(s.jour).padStart(2, '0')}`);
    await ligne.getByLabel('De', { exact: true }).fill(s.de ?? '8h');
    await ligne.getByLabel('À', { exact: true }).fill(s.a ?? '10:00');
    await ligne.getByLabel('Type').selectOption(s.type ?? 'CM');
    await ligne.getByLabel('Matière').fill('Matière d’essai');
  }
  await rh.getByRole('button', { name: 'Enregistrer les heures' }).click();
  await reussi(rh, /Heures enregistrées/);
}

test('[V04 V05 V06 V07 V08 V09 V10] un mois entier : quatre vacataires, un par mode de paiement, et un prestataire ; cinq comptes', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const m = mois('2026', '10');
  await liberer(m);
  const DU: Record<Vacataire, [Seance[], number]> = {
    vacataire: [[{ jour: 5 }, { jour: 6, de: '08:30', a: '10:00', type: 'TD' }], 30500],
    vacvirement: [[{ jour: 7 }], 20000],
    vacmobile: [[{ jour: 8, a: '09:20' }], 13333],
    vacespeces: [[{ jour: 9, type: 'TP' }], 10000],
  };
  const tous = Object.keys(DU) as Vacataire[];

  // 1. La RH saisit.
  const rh = await ouvrir(browser, RH, 'rh');
  for (const qui of tous) await saisir(rh, m, qui, DU[qui][0]);

  // 2. Chaque responsable certifie sa filière, dans son espace.
  for (const compte of ['filiere', 'filiere2'] as const) {
    const chef = await ouvrir(browser, ESS, compte, '/vacations');
    for (const qui of tous.filter((q) => RESPONSABLE[q] === compte)) {
      await geste(
        chef,
        chef.getByRole('button', { name: new RegExp(`^Certifier ces heures : ${NOMS[qui]}, octobre 2026`) }),
      );
      await reussi(chef, /Heures certifiées/);
      // L'annonce de la personne d'avant peut encore être là : seul l'état lu au serveur dit que celle-ci est certifiée.
      await expect.poll(async () => (await etatDe(m, qui)).status).toBe('Certifie');
    }
    await chef.context().close();
  }
  for (const qui of tous) expect(await etatDe(m, qui)).toMatchObject({ status: 'Certifie', total_amount: DU[qui][1] });

  // 3. La RH émet les notes, et les transmet.
  for (const qui of tous) {
    await rh.goto(`${RH}/vacataires/etat?nom=${(await etatDe(m, qui)).name}`);
    await geste(rh, rh.getByRole('button', { name: 'Émettre la note' }));
    await reussi(rh, /Note émise/);
    await rh.goto(`${RH}/vacataires/notes`);
    await geste(rh, rh.getByRole('button', { name: `Transmettre à la comptabilité : ${NOMS[qui]}` }));
    await reussi(rh, /Note transmise/);
  }

  // 4. Le premier dépose lui-même ; la RH dépose pour les autres.
  const lui = await ouvrir(browser, ESS, 'vacataire', '/vacations');
  await expect(lui.locator('[data-mes-notes] .exact')).toContainText(/exactement 30\s500\sF/);
  for (const [piece, montant] of [
    ['Facture normalisée', '30 500'],
    ['Reçu de l’AIB', '1000'],
  ]) {
    await geste(
      lui,
      lui.getByRole('button', { name: `Déposer : ${piece}, octobre 2026` }),
      deposer(unique(), montant, piece.startsWith('Facture')),
    );
    await reussi(lui, /Pièce déposée/);
  }
  await expect(lui.locator('[data-mes-notes]')).toContainText('À contrôler');
  for (const qui of tous.slice(1)) {
    const note = rh.locator('[data-note]').filter({ hasText: NOMS[qui] }).first();
    for (const [sorte, montant] of [
      ['Facture normalisee', String(DU[qui][1])],
      ['Recu AIB', '1000'],
    ]) {
      await rh.goto(`${RH}/vacataires/notes`);
      await geste(
        rh,
        note.locator(`[data-piece="${sorte}"]`).getByRole('button'),
        deposer(unique(), montant, sorte.startsWith('Facture')),
      );
      await reussi(rh, /Pièce déposée/);
    }
  }

  // 5. La finance contrôle les pièces, et valide la facture.
  const compta = await ouvrir(browser, RH, 'compta', '/vacataires/notes');
  for (const qui of tous) {
    for (let i = 0; i < 2; i++) {
      await geste(compta, compta.getByRole('button', { name: new RegExp(`^Accepter : .*, ${NOMS[qui]}$`) }).first());
      await reussi(compta, /Pièce acceptée/);
    }
    await geste(compta, compta.getByRole('button', { name: `Valider la facture : ${NOMS[qui]}` }));
    await reussi(compta, /Facture validée/);
  }

  // 6. Une cinquième personne paie : chèque, virement, mobile money, espèces.
  const payeur = await ouvrir(browser, RH, 'finance', '/paiement/vacataires');
  await expect(payeur).toHaveTitle(/vacataires/i);
  await geste(
    payeur,
    payeur.getByRole('button', { name: `Noter les espèces remises : ${NOMS.vacespeces}` }),
    async (t) => {
      await expect(t).toContainText('Payer un vacataire en espèces');
      await choisirCaisse(t);
    },
  );
  await reussi(payeur, /./);
  for (const [bouton, ordre] of [
    ['Préparer l’ordre des vacataires', /virement/i],
    ['Préparer la liste MTN des vacataires', /MTN/],
  ] as const) {
    await geste(payeur, payeur.getByRole('button', { name: bouton }));
    await reussi(payeur, /./);
    const ligne = payeur
      .locator('[data-ordres] li')
      .filter({ hasText: ordre })
      .filter({ hasText: /En attente/ });
    await geste(payeur, ligne.first().locator('[data-ouvre="payer_ordre"]'), async (t) => {
      const reference = t.getByLabel(/Référence/);
      if (await reference.isVisible()) await reference.fill(`REF${unique()}`);
    });
    await reussi(payeur, /./);
  }
  await payeur.getByRole('link', { name: 'Remplir les chèques des vacataires' }).click();
  await expect(payeur.locator('#premier-titre')).toBeVisible();
  if ((await payeur.locator('[data-numero]').count()) === 0) {
    await payeur.getByLabel(/premier chèque, avec ses zéros/).fill('0045001');
    await payeur.getByRole('button', { name: 'Numéroter à partir de là' }).click();
  }
  // La même personne peut attendre deux chèques : chaque ligne dit son mois et sa note.
  await expect(payeur).toHaveTitle(/Chèques des vacataires/);
  await expect(payeur.locator('[data-cheques] li').filter({ hasText: NOMS.vacataire })).toContainText(
    new RegExp(`octobre 2026, note ${(await noteDe(m, 'vacataire')).name}`, 'i'),
  );
  await payeur.locator('main [data-enregistrer], main [data-ouvre="enregistrer_cheques"]').first().click();
  if (await tiroir(payeur).isVisible()) await tiroir(payeur).locator('[data-envoyer]').click();
  await reussi(payeur, /./);

  // Au carnet, ce chèque dit qu'il paie un vacataire, et par quelle note, avant qu'on l'annule.
  const { name: noteCheque, payment_journal_entry: tire } = await noteDe(m, 'vacataire');
  await payeur.goto(`${RH}/paiement/carnet`);
  const auCarnet = payeur.locator('li').filter({ hasText: tire });
  await expect(auCarnet).toContainText(`paie un vacataire, note ${noteCheque}`);
  await auCarnet.getByRole('button', { name: /^Annuler le chèque/ }).click();
  await expect(tiroir(payeur)).toContainText(`paie un vacataire, note ${noteCheque}`);

  // Au franc, et chacun par son mode.
  for (const qui of tous) {
    const n = await noteDe(m, qui);
    expect(n, qui).toMatchObject({ statut: 'Payee', montant: DU[qui][1], net_amount: DU[qui][1] });
    const facture = await sous('compta', (b) => b.document('Purchase Invoice', n.purchase_invoice));
    expect(facture, qui).toMatchObject({ docstatus: 1, grand_total: DU[qui][1], outstanding_amount: 0 });
  }
  // Le vacataire l'apprend dans son espace.
  await lui.reload();
  await expect(lui.locator('[data-etat]').filter({ hasText: 'Octobre 2026', hasNotText: 'Annulé' })).toContainText(
    /Payée.*|payé le/,
  );

  // Un prestataire ordinaire : ni heures, ni pièces, et la même finance.
  const externe = await sous('rh', async (b) => {
    const [p] = await b.liste('Beneficiaire Externe', { nom_complet: 'Rf-g Prestataire' });
    return b.creer('Facture Externe', {
      beneficiaire: p.name,
      montant: 42000,
      periode: `Essai ${unique()}`,
      date_facture: '2026-10-31',
      statut: 'Soumise',
    });
  });
  // Qui l'a saisie ne l'accorde pas : une autre personne de la RH le fait.
  const action = (ecran: Page, geste: string) =>
    ecran.locator(`[data-fx-name="${externe}"][data-fx-action="${geste}"]`);
  await rh.goto(`${RH}/factures-externes`);
  await action(rh, 'valider').click();
  await attendreRefus(rh, /une autre personne de la RH/);
  const autre = await ouvrir(browser, RH, 'gestrh', '/factures-externes');
  await action(autre, 'valider').click();
  await reussi(autre, /Facture validée/);
  await action(autre, 'transmettre').click();
  await reussi(autre, /Transmise à la comptabilité/);
  expect(await sous('rh', (b) => b.document('Facture Externe', externe))).toMatchObject({ statut: 'Transmise' });

  // Le registre du mois des factures, celui d'aujourd'hui : les totaux sont ceux du serveur.
  await payeur.goto(`${RH}/vacataires/registre`);
  await expect(payeur.locator('[data-registre]')).toContainText(NOMS.vacmobile);
  for (const [nom, debut] of [
    ['En PDF', '%PDF'],
    ['En tableur', 'PK'],
  ]) {
    const [fichier] = await Promise.all([
      payeur.waitForEvent('download'),
      payeur.getByRole('button', { name: nom }).click(),
    ]);
    expect(
      readFileSync(await fichier.path())
        .subarray(0, debut.length)
        .toString(),
    ).toBe(debut);
  }
});

// ------------------------------------------------------------------------------------------------ chacun sa part

test('[V05] un responsable ne voit que sa filière, et aucun montant dans ce que reçoit son navigateur', async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const m = mois('2026', '09');
  await liberer(m);
  await amener(m, 'vacataire', 'saisi', [{ jour: 7, a: '10:20' }]);
  await amener(m, 'vacespeces', 'saisi', [{ jour: 8 }]);
  const chef = await ouvrir(browser, ESS, 'filiere');
  const recu = ecouter(chef);
  await chef.goto(`${ESS}/vacations`);
  const bloc = chef.locator('[data-a-certifier]');
  await expect(bloc).toContainText(NOMS.vacataire);
  await expect(bloc).toContainText('Rf-g Docteur');
  await expect(bloc).not.toContainText(NOMS.vacespeces);
  const autre = await etatDe(m, 'vacespeces');
  const vu = await sous('rh', (b) => b.lire(`${API}.vacation_service.get_service_state`, { name: autre.name }));
  const force = await appeler(chef, '/api/vacations/geste', { geste: 'certifier', etat: autre.name, lu: vu.seen });
  expect(force.status, force.corps).toBeGreaterThanOrEqual(400);
  expect(await etatDe(m, 'vacespeces')).toMatchObject({ status: 'A certifier' });
  await geste(
    chef,
    chef.getByRole('button', { name: new RegExp(`^Certifier ces heures : ${NOMS.vacataire}, septembre`) }),
  );
  await reussi(chef, /Heures certifiées/);
  const tout = await recu();
  expect(tout.length).toBeGreaterThan(5000);
  for (const montant of [10000, 23333]) expect(tout, `${montant}`).not.toMatch(formes(montant));
  expect(tout).not.toMatch(/hourly_rate|total_amount|montant/);
  expect(await etatDe(m, 'vacataire')).toMatchObject({ status: 'Certifie', total_amount: 23333 });
  await liberer(m);
});

test('[V05] renvoyées, corrigées, certifiées ; changées pendant la lecture, rien n’est signé', async ({ browser }) => {
  test.setTimeout(90_000);
  const m = mois('2026', '08');
  await liberer(m);
  const { etat } = await amener(m, 'vacataire', 'saisi', [{ jour: 3 }]);
  const chef = await ouvrir(browser, ESS, 'filiere', '/vacations');
  const boutons = { name: new RegExp(`: ${NOMS.vacataire}, août 2026`) };
  await geste(chef, chef.getByRole('button', boutons).filter({ hasText: 'Renvoyer' }));
  await attendreRefus(chef, /À remplir : ce qui ne va pas/);
  await tiroir(chef).getByLabel('Ce qui ne va pas').fill('Le cours du 3 a fini à 9 h.');
  await tiroir(chef).locator('[data-envoyer]').click();
  await reussi(chef, /renvoyées à la RH/);

  const rh = await ouvrir(browser, RH, 'rh', `/vacataires/etat?nom=${etat}`);
  await expect(rh.locator('[data-motif]')).toContainText('Le cours du 3 a fini à 9 h.');
  await rh.getByRole('link', { name: 'Corriger les heures' }).click();
  await rh.getByLabel('À', { exact: true }).fill('9h');
  await rh.getByRole('button', { name: 'Enregistrer les heures' }).click();
  await reussi(rh, /Heures enregistrées/);

  // Le responsable lit ; la RH change encore ; il signe ce qu'il a lu : refusé.
  await chef.reload();
  const certifier = chef.getByRole('button', boutons).filter({ hasText: 'Certifier' });
  await expect(certifier).toBeVisible();
  await rh.goto(`${RH}/vacataires/saisie?etat=${etat}`);
  await rh.getByLabel('Type').selectOption('TD');
  await rh.getByRole('button', { name: 'Enregistrer les heures' }).click();
  await reussi(rh, /Heures enregistrées/);
  await geste(chef, certifier);
  await attendreRefus(chef, /chang/);
  expect((await etatDe(m, 'vacataire')).status).toBe('A certifier');
  await chef.getByRole('button', { name: 'Recharger la page' }).click();
  await geste(chef, certifier);
  await reussi(chef, /Heures certifiées/);
  expect(await etatDe(m, 'vacataire')).toMatchObject({ status: 'Certifie', total_amount: 7000 });
  await liberer(m);
});

test('[V04] deux séances qui se chevauchent : la saisie reste, et la phrase dit laquelle', async ({ browser }) => {
  const m = mois('2026', '07');
  await liberer(m);
  const rh = await ouvrir(browser, RH, 'rh');
  await rh.goto(`${RH}/vacataires/saisie?mois=${cle(m)}&vacataire=${await sous('rh', (b) => fiche(b, 'vacataire'))}`);
  const premiere = rh.locator('[data-seance]').first();
  await premiere.getByLabel('Jour').fill('2026-07-06');
  await premiere.getByLabel('De', { exact: true }).fill('8h');
  await premiere.getByLabel('À', { exact: true }).fill('10h');
  await premiere.getByLabel('Type').selectOption('CM');
  await premiere.getByLabel('Matière').fill('Matière d’essai');
  await rh.getByRole('button', { name: 'Ajouter une séance' }).click();
  await rh.locator('[data-seance]').nth(1).getByLabel('Jour').fill('2026-07-06');
  await rh.getByRole('button', { name: 'Enregistrer les heures' }).click();
  await attendreRefus(rh, /chevauche/);
  await expect(rh.locator('[data-seance]')).toHaveCount(2);
  expect(await etatDe(m, 'vacataire')).toBeUndefined();

  // Une matière oubliée : la séance en cause est nommée, et prend le curseur.
  await rh.locator('[data-seance]').nth(1).getByLabel('Jour').fill('2026-07-07');
  await rh.locator('[data-seance]').nth(1).getByLabel('Matière').fill('');
  await rh.getByRole('button', { name: 'Enregistrer les heures' }).click();
  await attendreRefus(rh, /Séance 2/);
  await expect(rh.locator('[data-seance]').nth(1).getByLabel('Jour')).toBeFocused();
});

test('[V08] une pièce au mauvais montant, déjà servie, ou qui manque : le refus en clair, et rien n’est payé', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const m = mois('2026', '06');
  await liberer(m);
  const premier = await amener(m, 'vacataire', 'transmise', [{ jour: 8 }]);
  const second = await amener(m, 'vacvirement', 'transmise', [{ jour: 9 }]);
  const lui = await ouvrir(browser, ESS, 'vacataire', '/vacations');
  const n = unique();
  const facture = lui.getByRole('button', { name: /: Facture normalisée, juin 2026/ });
  await geste(lui, facture, async (t) => {
    await expect(t.locator('.exact[data-si="facture"]')).toContainText(/20\s000\sF/);
    await deposer(n, '19 999', true)(t);
  });
  await attendreRefus(lui, /19\s999.*20\s000|20\s000/);
  await tiroir(lui).getByLabel('Montant écrit sur la pièce, en francs').fill('20.000');
  await tiroir(lui).locator('[data-envoyer]').click();
  await attendreRefus(lui, /en chiffres seulement/);
  const fichier = pdf(n);
  await tiroir(lui).getByLabel('Montant écrit sur la pièce, en francs').fill('20 000');
  await tiroir(lui)
    .getByLabel('Le fichier')
    .setInputFiles({ name: 'piece.pdf', mimeType: 'application/pdf', buffer: fichier });
  await tiroir(lui).locator('[data-envoyer]').click();
  await reussi(lui, /Pièce déposée/);

  // La même facture pour un autre : refusée.
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires/notes');
  await geste(
    rh,
    rh.locator(`[data-note="${second.note}"] [data-piece="Facture normalisee"]`).getByRole('button'),
    deposer(n, '20000', true, fichier),
  );
  await attendreRefus(rh, /déjà/);

  // La finance la refuse, avec un motif : il le lit, et dépose de nouveau.
  const compta = await ouvrir(browser, RH, 'compta', '/vacataires/notes');
  const sienne = compta.locator(`[data-note="${premier.note}"]`);
  await geste(compta, sienne.getByRole('button', { name: `Refuser : Facture normalisée, ${NOMS.vacataire}` }), (t) =>
    t.locator('textarea').fill('La photo est illisible.'),
  );
  await reussi(compta, /Pièce refusée/);
  await lui.reload();
  await expect(lui.locator('[data-mes-notes]')).toContainText('La photo est illisible.');
  await expect(lui.getByRole('button', { name: /^Déposer de nouveau : Facture normalisée/ })).toBeVisible();

  const payeur = await ouvrir(browser, RH, 'finance', '/paiement/vacataires');
  await expect(payeur.locator(`[data-bloques] [data-note="${premier.note}"]`)).toContainText('manque');
  await expect(payeur.locator(`[data-mode] [data-note="${premier.note}"]`)).toHaveCount(0);
  expect(await noteDe(m, 'vacataire')).toMatchObject({ statut: 'Transmise', payment_journal_entry: null });
  await liberer(m);
});

test('[V08 payée] sans facture normalisée ni reçu de l’AIB, rien ne se paie ; les deux acceptés, la caisse paie au franc', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  // Deux heures de travaux pratiques d'un docteur, à 5 000 F l'heure : 10 000 F. Le reçu de l'AIB ne change pas le net.
  const DU = 10_000;
  const m = mois('2026', '03');
  await liberer(m);
  const { note } = await amener(m, 'vacespeces', 'transmise', [{ jour: 10, type: 'TP' }]);
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires/notes');
  const compta = await ouvrir(browser, RH, 'compta', '/vacataires/notes');
  const payeur = await ouvrir(browser, RH, 'finance', '/paiement/vacataires');
  const caisse = () =>
    sous('finance', async (b) => {
      const tiroirs = await b.lire('university_finance.api.cash_moves.list_drawers');
      return tiroirs.find((d: any) => d.cashier === CAISSE).content as number;
    });
  const avant = await caisse();

  const bloquee = payeur.locator(`[data-bloques] [data-note="${note}"]`);
  const aPayer = payeur.locator(`[data-mode="Cash"] [data-note="${note}"]`);
  const bouton = payeur.getByRole('button', { name: `Noter les espèces remises : ${NOMS.vacespeces}` });
  /** La page du paiement dit ce qui manque, n'offre aucun bouton ; et l'ordre envoyé quand même est refusé, rien n'est écrit. */
  const refusee = async (...manque: string[]) => {
    await payeur.reload();
    await expect(bloquee.locator('.manque')).toHaveText(manque);
    await expect(bloquee).toContainText(/10\s000\sF/);
    await expect(aPayer).toHaveCount(0);
    await expect(bouton).toHaveCount(0);
    const force = await appeler(payeur, '/api/paiement/geste', {
      geste: 'remettre_note',
      note,
      empreinte: '{}',
      tiroir: CAISSE,
      date: '2026-12-30',
    });
    expect(force.status).toBeGreaterThanOrEqual(400);
    expect(force.corps).toContain('ne se paie pas');
    expect(await noteDe(m, 'vacespeces')).toMatchObject({ statut: 'Transmise', payment_journal_entry: null });
    expect(await caisse()).toBe(avant);
  };
  /** La RH dépose la pièce, la comptabilité l'accepte. */
  const fournir = async (sorte: string, montant: string, avis = '') => {
    await rh.goto(`${RH}/vacataires/notes`);
    await geste(
      rh,
      rh.locator(`[data-note="${note}"] [data-piece="${sorte}"]`).getByRole('button'),
      deposer(unique(), montant, sorte.startsWith('Facture')),
    );
    await reussi(rh, /Pièce déposée/);
    await compta.goto(`${RH}/vacataires/notes`);
    await geste(
      compta,
      compta.getByRole('button', { name: new RegExp(`^Accepter : .*, ${NOMS.vacespeces}$`) }).first(),
      async (t) => expect(t).toContainText(avis),
    );
    await reussi(compta, /Pièce acceptée/);
  };
  const FACTURE = "La facture normalisée manque, ou n'est pas acceptée.";
  const RECU = "Le reçu de paiement de l'AIB manque, ou n'est pas accepté.";

  // La comptabilité valide la facture de l'université ; ce n'est pas assez.
  await refusee("La facture n'est pas validée par la finance.", FACTURE, RECU);
  await geste(compta, compta.getByRole('button', { name: `Valider la facture : ${NOMS.vacespeces}` }));
  await reussi(compta, /Facture validée/);
  await refusee(FACTURE, RECU);
  await fournir('Facture normalisee', '10 000');
  await refusee(RECU);
  // C6 de l'année jouée : le taux réglé, le montant attendu se dit avant de déposer, et un autre se signale à qui contrôle.
  const taux = (valeurs: Record<string, unknown>) =>
    sous('chefcompta', async (b) => {
      const [{ name }] = await b.liste('Finance Parameter', { parameter_key: 'FINANCE.VACATION.AIB_RECEIPT_RATE' });
      await b.modifier('Finance Parameter', name, valeurs);
    });
  await taux({ is_active: 1, parameter_value: '5' });
  try {
    await rh.goto(`${RH}/vacataires/notes`);
    await rh.locator(`[data-note="${note}"] [data-piece="Recu AIB"]`).getByRole('button').click();
    await expect(tiroir(rh)).toContainText(/Montant attendu sur le reçu de l’AIB\s*500\sF/);
    await rh.keyboard.press('Escape');
    await rh.goto(`${RH}/vacataires/notes`);
    await geste(
      rh,
      rh.locator(`[data-note="${note}"] [data-piece="Recu AIB"]`).getByRole('button'),
      deposer(unique(), '1000', false),
    );
    await reussi(rh, /Pièce déposée/);
    await compta.goto(`${RH}/vacataires/notes`);
    const recu = compta.locator(`[data-note="${note}"] [data-piece="Recu AIB"]`);
    await expect(recu).toContainText('À 5.0 %, on attendait 500 F');
    await geste(compta, recu.getByRole('button', { name: /^Refuser/ }), (t) =>
      t.getByLabel('Ce qui ne va pas').fill('RF-G28 montant à revoir'),
    );
    await reussi(compta, /./);
  } finally {
    await taux({ is_active: 0, parameter_value: '0' });
  }
  // Sans taux, la page ne compare pas : elle le dit, et donne la part.
  await fournir('Recu AIB', '1000', 'soit 10 % de la note. Aucun taux attendu n’est réglé : comparez vous-même.');

  // Rien ne manque plus : elle est à payer, à 10 000 F, et la caisse en sort autant.
  await payeur.reload();
  await expect(bloquee).toHaveCount(0);
  await expect(aPayer).toContainText(/10\s000\sF/);
  await geste(payeur, bouton, choisirCaisse);
  await reussi(payeur, /./);
  const payee = await noteDe(m, 'vacespeces');
  expect(payee).toMatchObject({ name: note, statut: 'Payee', net_amount: DU });
  const facture = await sous('compta', (b) => b.document('Purchase Invoice', payee.purchase_invoice));
  expect(facture).toMatchObject({ grand_total: DU, outstanding_amount: 0 });
  expect(await caisse()).toBe(avant - DU);
  await payeur.reload();
  await expect(payeur.locator('[data-payees]')).toContainText(note);
  const elle = await ouvrir(browser, ESS, 'vacespeces', '/vacations');
  await expect(elle.locator('[data-etat]').filter({ hasText: 'Mars 2026', hasNotText: 'Annulé' })).toContainText(
    /Payée/,
  );
  await liberer(m);
  expect(await caisse()).toBe(avant); // annulé, l'argent revient au tiroir
});

test('[V09] un compte changé après un paiement attend une autre personne', async ({ browser }) => {
  test.setTimeout(120_000);
  const m = mois('2026', '05');
  await liberer(m);
  // Un premier paiement, en espèces, puis la RH change le mode.
  const { note } = await amener(m, 'vacespeces', 'payable', [{ jour: 4 }]);
  await sous('finance', async (b) => {
    const { fingerprint } = await b.appeler(`${API}.vacation_payment.get_notes_to_pay`);
    await b.appeler(`${API}.vacation_payment.record_note_cash`, {
      cash_drawer: CAISSE,
      note,
      fingerprint: { [note]: fingerprint[note] },
    });
  });
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  await geste(rh, rh.getByRole('button', { name: `Fiche de paiement : ${NOMS.vacespeces}` }), async (t) => {
    await t.getByLabel('Payé par').selectOption({ label: 'Virements' });
    await t.getByLabel('Banque (facultatif)').fill('Banque d’essai A');
    await t.getByLabel('Numéro de compte (facultatif)').fill('ESSAI-V-9999');
  });
  await reussi(rh, /Fiche de paiement enregistrée/);
  const suivante = await amener(mois('2026', '04'), 'vacespeces', 'payable', [{ jour: 7 }]);

  await rh.goto(`${RH}/vacataires/comptes`);
  const sien = rh.locator('[data-personne]').filter({ hasText: NOMS.vacespeces });
  await expect(sien).toContainText('Vous avez écrit ces coordonnées');
  await expect(sien.getByRole('button')).toHaveCount(0);
  const payeur = await ouvrir(browser, RH, 'finance', '/paiement/vacataires');
  await expect(payeur.locator(`[data-bloques] [data-note="${suivante.note}"]`)).toBeVisible();
  await payeur.goto(`${RH}/vacataires/comptes`);
  const aConfirmer = payeur.getByRole('button', { name: `Confirmer ces coordonnées : ${NOMS.vacespeces}` });
  await geste(payeur, aConfirmer, (t) => expect(t).toContainText('Au numéro que vous connaissez'));
  await attendreRefus(payeur, /À cocher d’abord/);
  await tiroir(payeur).getByRole('checkbox').check();
  await tiroir(payeur).locator('[data-envoyer]').click();
  await reussi(payeur, /Coordonnées confirmées/);
  await payeur.goto(`${RH}/paiement/vacataires`);
  await expect(payeur.locator(`[data-mode="Bank"] [data-note="${suivante.note}"]`)).toBeVisible();

  // Remettre la fiche comme elle était, confirmée par une autre personne.
  await liberer(mois('2026', '04'));
  await liberer(m);
  await sous('rh', async (b) =>
    b.modifier('Beneficiaire Externe', await fiche(b, 'vacespeces'), {
      payment_mode: 'Cash',
      bank_name: null,
      bank_ac_no: null,
    }),
  );
  await confirmer('vacespeces');
});

test('[V09] une note payée ailleurs, puis « en espèces » d’un second onglet : ne remettez pas d’argent', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const m = mois('2026', '02');
  await liberer(m);
  const remettre = (champs: Record<string, unknown>) =>
    sous('rh', async (b) => b.modifier('Beneficiaire Externe', await fiche(b, 'vacespeces'), champs));
  await remettre({ payment_mode: 'Cash', bank_name: null, bank_ac_no: null }); // un essai interrompu l'aurait laissée au virement
  await confirmer('vacespeces');
  const { note } = await amener(m, 'vacespeces', 'payable', [{ jour: 9 }]);
  const payeur = await ouvrir(browser, RH, 'finance', '/paiement/vacataires');
  const second = await payeur.context().newPage();
  await second.goto(`${RH}/paiement/vacataires`);
  const bouton = { name: `Noter les espèces remises : ${NOMS.vacespeces}` };
  await geste(payeur, payeur.getByRole('button', bouton), choisirCaisse);
  await reussi(payeur, /./);
  await geste(second, second.getByRole('button', bouton), choisirCaisse);
  // Ce clic n'a rien écrit : l'avis reste, nomme l'écriture, et dit les deux cas. Pas d'annonce verte.
  const entree = (await noteDe(m, 'vacespeces')).payment_journal_entry;
  expect(entree).toBeTruthy();
  const reste = second.locator('[data-suite]');
  await expect(reste).toContainText(entree);
  await expect(reste).toContainText('Ne remettez pas d’argent');
  await expect(reste).toContainText('la réponse s’était perdue');
  await expect(second.locator('.rh-toast.ok')).toHaveCount(0);
  await second.waitForTimeout(3500);
  await expect(reste).toBeVisible();

  // Annulée, elle redevient à payer.
  await geste(payeur, payeur.getByRole('button', { name: `Annuler ce paiement : ${NOMS.vacespeces}` }).first(), (t) =>
    t.locator('textarea').fill('Date fausse'),
  );
  // Une autre personne paiera peut-être : ce qu'elle doit savoir reste à l'écran, puis sur la ligne et devant le bouton.
  await expect(payeur.locator('[data-suite]')).toContainText('dites-lui si l’argent est parti');
  await payeur.waitForTimeout(3500);
  await expect(payeur.locator('[data-suite]')).toBeVisible();
  expect(await noteDe(m, 'vacespeces')).toMatchObject({ name: note, statut: 'Transmise' });
  await payeur.reload();
  await expect(payeur.locator(`[data-mode] [data-note="${note}"]`)).toContainText('« Date fausse »');
  await payeur.getByRole('button', bouton).click();
  await expect(tiroir(payeur)).toContainText('demandez si l’argent est déjà parti');

  // Qui n'est pas la personne qui paie l'apprend, avec quoi faire de billets déjà remis.
  const compta = await ouvrir(browser, RH, 'direction');
  const refuse = await appeler(compta, '/api/paiement/geste', {
    geste: 'remettre_note',
    note,
    empreinte: '{}',
    date: '2026-12-30',
  });
  expect(refuse.status).toBe(403);
  expect(refuse.corps).toMatch(/Ne remettez pas d’argent.*elle note, sans remettre/);
  const ordre = await appeler(compta, '/api/paiement/geste', {
    geste: 'payer_ordre',
    ordre: 'OV-2026-0001',
    date: '2026-12-30',
  });
  expect(ordre.status).toBe(403);
  expect(ordre.corps).toMatch(/La banque l’a déjà exécuté \?.*n’annulez pas l’ordre/);

  // Elle change de mode pendant qu'une page ancienne propose encore les espèces : refusé, et les premiers mots le disent.
  await second.reload();
  await expect(second.getByRole('button', bouton)).toBeVisible();
  await remettre({ payment_mode: 'Cheque' });
  await geste(second, second.getByRole('button', bouton), choisirCaisse);
  await attendreRefus(second, /^Ne remettez pas d’argent/);
  await expect(tiroir(second)).not.toContainText('elle note, sans remettre'); // vrai d'un droit qui manque, faux ici
  expect(await noteDe(m, 'vacespeces')).toMatchObject({ statut: 'Transmise', payment_journal_entry: null });

  // Payée par la banque entre-temps : des billets déjà donnés seraient un second paiement.
  await remettre({ payment_mode: 'Bank', bank_name: 'Banque d’essai A', bank_ac_no: 'ESSAI-V-ESP' });
  await confirmer('vacespeces');
  await sous('finance', async (b) => {
    const { fingerprint } = await b.appeler(`${API}.vacation_payment.get_notes_to_pay`);
    const { transfer_order: order } = await b.appeler(`${API}.vacation_payment.prepare_note_order`, {
      notes: [note],
      fingerprint: { [note]: fingerprint[note] },
    });
    await b.appeler(`${API}.payment_documents.record_transfer_order`, { order });
  });
  await tiroir(second).locator('[data-envoyer]').click();
  await attendreRefus(second, /C’est un second paiement : faites-le rendre/);
  await liberer(m);
  await remettre({ payment_mode: 'Cash', bank_name: null, bank_ac_no: null });
  await confirmer('vacespeces');
  await liberer(m);
});

test('[V01] une page ancienne ne remet pas l’ancien compte : elle le dit, et rien ne part', async ({ browser }) => {
  const lire = () => sous('rh', async (b) => b.document('Beneficiaire Externe', await fiche(b, 'vacvirement')));
  const avant = await lire();
  const bio = await ouvrir(browser, RH, 'rh', '/vacataires');
  const elles = await ouvrir(browser, RH, 'rh', '/beneficiaires-externes');
  await sous('rh', async (b) =>
    b.modifier('Beneficiaire Externe', avant.name, { bank_ac_no: 'ESSAI-V-NEUF', bank_name: 'Banque d’essai B' }),
  );
  const bouton = bio.getByRole('button', { name: `Fiche de paiement : ${NOMS.vacvirement}` });
  await geste(bio, bouton, (t) => t.getByLabel('Grade ou diplôme (facultatif)').fill('Rf-g Maître'));
  await attendreRefus(bio, /Cette fiche a changé/);
  expect(await lire()).toMatchObject({ bank_ac_no: 'ESSAI-V-NEUF', grade: avant.grade });

  await elles.getByRole('button', { name: `Modifier : ${NOMS.vacvirement}` }).click();
  await tiroir(elles).locator('[data-f="contact_tel"]').fill('+229 0100000001');
  await tiroir(elles).getByRole('button', { name: 'Enregistrer' }).click();
  await attendreRefus(elles, /Cette fiche a changé/);
  expect((await lire()).contact_tel).toBe(avant.contact_tel);

  // Relue, la page corrige le grade, et le nouveau compte reste.
  await bio.getByRole('button', { name: 'Recharger la page' }).click();
  await geste(bio, bouton, (t) => t.getByLabel('Grade ou diplôme (facultatif)').fill('Rf-g Maître'));
  await reussi(bio, /Fiche de paiement enregistrée/);
  expect(await lire()).toMatchObject({ bank_ac_no: 'ESSAI-V-NEUF', grade: 'Rf-g Maître' });
  await sous('rh', (b) =>
    b.modifier('Beneficiaire Externe', avant.name, {
      bank_ac_no: avant.bank_ac_no,
      bank_name: avant.bank_name,
      grade: avant.grade,
    }),
  );
  await confirmer('vacvirement');
});

test('[V01] corriger le grade d’une personne payée par chèque garde son compte bancaire', async ({ browser }) => {
  const lire = () => sous('rh', async (b) => b.document('Beneficiaire Externe', await fiche(b, 'vacataire')));
  const avant = await lire();
  expect(avant.payment_mode).toBe('Cheque');
  const ecrire = (champs: Record<string, unknown>) =>
    sous('rh', (b) => b.modifier('Beneficiaire Externe', avant.name, champs));
  await ecrire({ bank_name: 'Banque d’essai A', bank_ac_no: 'ESSAI-V-GARDE' });
  await confirmer('vacataire');
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  const bouton = rh.getByRole('button', { name: `Fiche de paiement : ${NOMS.vacataire}` });
  await geste(rh, bouton, (t) => t.getByLabel('Grade ou diplôme (facultatif)').fill('Rf-g Maître'));
  await reussi(rh, /Fiche de paiement enregistrée/);
  expect(await lire()).toMatchObject({ grade: 'Rf-g Maître', bank_ac_no: 'ESSAI-V-GARDE', payment_mode: 'Cheque' });
  await ecrire({ bank_name: avant.bank_name, bank_ac_no: avant.bank_ac_no, grade: avant.grade });
  await confirmer('vacataire');
});

test('[V03] un contrat fini : « Réengager », et jamais un second dossier', async ({ browser }) => {
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires');
  const email = 'rf-g-vacfini@exemple.test';
  expect(await dossiers(email)).toMatchObject([{ status: 'Left' }]);
  const bouton = rh.getByRole('button', { name: 'Réengager : Rf-g Vac Fini' });
  await rh.getByLabel('Montrer').selectOption({ label: 'Finis' });
  await geste(rh, bouton, async (t) => {
    await expect(t).toContainText('elle aurait deux dossiers');
    await t.getByLabel('Dernier jour du nouveau contrat').fill('2027-07-31');
  });
  // Ce banc n'a pas de campus : le contrat est rouvert, l'accès au campus attend, et l'écran dit les deux.
  await expect(rh.locator('[data-suite]')).toContainText('Son accès au campus attend');
  const [rouvert, ...autres] = await dossiers(email);
  expect(autres).toHaveLength(0);
  expect(rouvert).toMatchObject({ status: 'Active', contract_end_date: '2027-07-31' });

  // La page rechargée, le même avis repart d'ici, et rien d'autre ne change.
  await rh.reload();
  await geste(rh, rh.getByRole('button', { name: 'Accès au campus fermé : Rf-g Vac Fini' }));
  await expect(rh.locator('[data-suite]')).toContainText('Son accès au campus attend');
  expect(await dossiers(email)).toEqual([rouvert]);
  await sous('rh', (b) =>
    b.modifier('Employee', rouvert.name, { status: 'Left', relieving_date: new Date().toISOString().slice(0, 10) }),
  );
  // Fini entre-temps : la page ancienne propose encore l'avis, et le refus conduit au bon geste.
  await geste(rh, rh.getByRole('button', { name: 'Accès au campus fermé : Rf-g Vac Fini' }));
  await attendreRefus(rh, /Ce contrat est fini : rechargez la page, puis choisissez « Réengager »/);
});

// ------------------------------------------------------------------------------------------------ qui voit quoi

test('un vacataire n’atteint ni la note, ni la pièce, ni les heures d’un autre', async ({ browser }) => {
  test.setTimeout(120_000);
  const m = mois('2026', '01');
  await liberer(m);
  const { etat, note } = await amener(m, 'vacvirement', 'payable', [{ jour: 12, a: '10:18' }]);
  const [piece] = await sous('rh', (b) => b.lire(`${API}.ess_facture.list_note_pieces`, { note }));
  const lui = await ouvrir(browser, ESS, 'vacataire');
  const recu = ecouter(lui);
  await lui.goto(`${ESS}/vacations`);
  await expect(lui.locator('[data-mes-notes]')).toBeVisible();
  const statut = await lui.evaluate(async (u) => {
    const r = await fetch(u);
    await r.text();
    return r.status;
  }, `/api/vacations/piece?note=${note}&piece=${piece.name}`);
  expect(statut).toBeGreaterThanOrEqual(400);
  for (const corps of [
    { geste: 'certifier', etat, lu: 'x' },
    { geste: 'rendre', etat, lu: 'x', motif: MOTIF },
    {
      geste: 'deposer',
      note,
      sorte: 'Recu AIB',
      numero: 'X1',
      date: '2026-01-30',
      montant: '1000',
      piece: { nom: 'p.pdf', contenu: pdf('x').toString('base64') },
    },
  ])
    expect((await appeler(lui, '/api/vacations/geste', corps)).status, corps.geste).toBeGreaterThanOrEqual(400);
  const tout = await recu();
  expect(tout).not.toContain(NOMS.vacvirement);
  expect(tout).not.toMatch(formes(23000));
  await liberer(m);
});

const PAGES = [
  '/vacataires',
  '/vacataires/heures',
  '/vacataires/notes',
  '/vacataires/comptes',
  '/vacataires/reglages',
  '/vacataires/registre',
  '/paiement/vacataires',
  '/factures-externes',
  '/beneficiaires-externes',
];
test('la direction lit chaque page, montants compris, sans un bouton de plus', async ({ browser }) => {
  test.setTimeout(90_000);
  const m = mois('2026', '01');
  await liberer(m);
  const { note } = await amener(m, 'vacataire', 'payable', [{ jour: 13 }]);
  // Deux fiches au même compte : elle lit l'avis, elle aussi.
  const { note: jumelle } = await amener(m, 'vacmobile', 'payable', [{ jour: 14 }]);
  const sien = (champs: Record<string, unknown>) =>
    sous('rh', async (b) => b.modifier('Beneficiaire Externe', await fiche(b, 'vacataire'), champs));
  await sien({ payment_mode: 'Mobile Money', mobile_money_operator: 'MTN', mobile_money_number: '0197000009' });
  await confirmer('vacataire');
  const elle = await ouvrir(browser, RH, 'direction');
  for (const page of PAGES) {
    await elle.goto(`${RH}${page}${page === '/vacataires/heures' ? `?mois=${cle(m)}` : ''}`);
    await expect(elle.locator('main h1'), page).toBeVisible();
    await expect(elle.locator('main'), page).not.toContainText(/indisponible|n’a pas répondu/);
    const gestes = elle.locator(
      'main [data-ouvre]:visible, main [data-fx-action]:visible, main [data-edit]:visible, main [data-statut-set]:visible, main [data-new]:visible',
    );
    await expect(gestes, page).toHaveCount(0);
  }
  await elle.goto(`${RH}/paiement/vacataires`);
  await expect(elle.locator(`[data-note="${jumelle}"] [data-avis]`)).toContainText('même compte');
  await expect(elle.locator(`[data-note="${note}"]`).first()).toContainText(/20\s000\sF/);
  const force = await appeler(elle, '/api/paiement/geste', {
    geste: 'remettre_note',
    note,
    empreinte: '{}',
    date: '2026-12-30',
  });
  expect(force.status).toBeGreaterThanOrEqual(400);
  expect((await noteDe(m, 'vacataire')).statut).toBe('Transmise');
  await sien({ payment_mode: 'Cheque', mobile_money_operator: null, mobile_money_number: null });
  await confirmer('vacataire');
  await liberer(m);
});

// Un profil de l'écran couvre plusieurs rôles : la page s'ouvre, ou dit à qui elle s'ouvre. Jamais « réessayez ».
const HEURES = ['/vacataires/heures', '/vacataires/notes'];
const ARGENT = ['/paiement/vacataires', '/vacataires/registre'];
const FERMEE = /Votre compte n’ouvre pas cette page\. Elle s’ouvre à la/;
for (const [compte, role, lues, fermees] of [
  ['rolepayment', 'Payment User', ARGENT, HEURES],
  ['rolepayroll', 'Payroll User', [], [...HEURES, ...ARGENT]],
] as const)
  test(`le rôle « ${role} » seul : chaque page s’ouvre, ou dit qui l’ouvre`, async ({ browser }) => {
    const elle = await ouvrir(browser, RH, compte);
    for (const page of lues) {
      await elle.goto(`${RH}${page}`);
      await expect(elle.locator('main'), page).not.toContainText(/indisponible|n’a pas répondu|n’ouvre pas/);
      await expect(elle.locator('main [data-ouvre]:visible'), page).toHaveCount(0);
    }
    for (const page of fermees) {
      await elle.goto(`${RH}${page}`);
      await expect(elle.locator('main'), page).toContainText(FERMEE);
    }
  });
test('le rôle « Accounts Manager » seul lit la page des paiements, sans un bouton', async ({ browser }) => {
  const elle = await ouvrir(browser, RH, 'rolechef', '/paiement/vacataires');
  await expect(elle.locator('main')).toContainText('revient à la personne qui paie');
  await expect(elle.locator('main')).not.toContainText(/indisponible|n’a pas répondu|n’ouvre pas/);
  await expect(elle.locator('main [data-ouvre]:visible')).toHaveCount(0);
});

test('serveur coupé, réponse perdue, session finie : jamais un faux succès', async ({ browser }) => {
  test.setTimeout(90_000);
  const m = mois('2026', '01');
  await liberer(m);
  await amener(m, 'vacataire', 'saisi', [{ jour: 14 }]);
  const chef = await ouvrir(browser, ESS, 'filiere', '/vacations');
  const statut = async () => (await etatDe(m, 'vacataire')).status;
  const route = '**/api/vacations/geste';
  await chef.route(route, (r) => r.abort());
  await geste(
    chef,
    chef.getByRole('button', { name: new RegExp(`^Certifier ces heures : ${NOMS.vacataire}, janvier`) }),
  );
  await expect(tiroir(chef).getByRole('alert')).toBeVisible();
  await expect(chef.locator('.hr-toast.ok')).toHaveCount(0);
  expect(await statut()).toBe('A certifier');
  await chef.unroute(route);

  const temoins = await chef.context().cookies();
  await chef.context().clearCookies();
  await tiroir(chef).locator('[data-envoyer]').click();
  await expect(chef.getByRole('alert').filter({ hasText: /session a expiré/ })).toBeVisible();
  expect(await statut()).toBe('A certifier');
  await chef.context().addCookies(temoins);

  // Le geste passe, et la réponse se perd : on ne dit ni oui, ni non.
  await chef.route(route, async (r) => {
    await r.fetch();
    await r.abort();
  });
  await tiroir(chef).locator('[data-envoyer]').click();
  await expect(chef.getByRole('alert').filter({ hasText: /a pu partir/ })).toBeVisible();
  await expect(chef.locator('.hr-toast.ok')).toHaveCount(0);
  await expect.poll(statut).toBe('Certifie');
  await chef.unroute(route);
  await chef.getByRole('button', { name: 'Recharger la page' }).click();
  await expect(chef.locator('[data-a-certifier]')).not.toContainText('Janvier 2026');
  await liberer(m);
});

test('une fiche de prestataire : créée, corrigée, archivée ; un IFU faux se dit', async ({ browser }) => {
  const n = unique();
  const nom = `Rf-g Vac Societe ${n}`;
  const rh = await ouvrir(browser, RH, 'rh', '/beneficiaires-externes');
  await rh.getByRole('button', { name: 'Nouveau bénéficiaire' }).click();
  const t = tiroir(rh);
  await t.locator('[data-type-opt="Prestataire"]').click();
  await t.locator('[data-f="nom_complet"]').fill(nom);
  await t.locator('[data-f="ifu"]').fill('123');
  await t.getByRole('button', { name: 'Enregistrer' }).click();
  await attendreRefus(rh, /treize chiffres/);
  await t.locator('[data-f="ifu"]').fill(`36${n}`);
  await t.getByRole('button', { name: 'Enregistrer' }).click();
  await reussi(rh, /Fiche créée/);
  const lire = () =>
    sous('rh', (b) =>
      b.liste('Beneficiaire Externe', { nom_complet: nom }, ['ifu', 'statut_beneficiaire', 'contact_tel']),
    );
  expect(await lire()).toMatchObject([{ ifu: `36${n}`, statut_beneficiaire: 'Actif' }]);
  await rh.getByRole('button', { name: `Modifier : ${nom}` }).click();
  await t.locator('[data-f="contact_tel"]').fill('+229 0100000000');
  await t.getByRole('button', { name: 'Enregistrer' }).click();
  await reussi(rh, /Fiche mise à jour/);
  await rh.getByRole('button', { name: `Archiver : ${nom}` }).click();
  await reussi(rh, /Fiche archivée/);
  expect(await lire()).toMatchObject([{ statut_beneficiaire: 'Archive', contact_tel: '+229 0100000000' }]);
});

test('se déconnecter, sur grand écran, depuis l’espace personnel', async ({ browser }) => {
  const elle = await ouvrir(browser, ESS, 'vacataire');
  await elle.setViewportSize({ width: 1280, height: 720 });
  await elle.getByRole('navigation').getByRole('link', { name: 'Heures de vacation' }).click();
  await expect(elle.locator('h1')).toHaveText('Heures de vacation');
  await elle.getByRole('complementary').getByRole('button', { name: 'Se déconnecter' }).click();
  await elle.waitForURL(/\/connexion/);
  await elle.goto(`${ESS}/vacations`);
  await expect(elle).toHaveURL(/\/connexion/);
});
