/* Le campus envoie les heures d'un vacataire (G11). Un FAUX campus : la vraie moitié n'est pas écrite. Il dépose par la porte, avec le
   compte d'une machine ; la RH, puis le responsable de filière, font le reste à l'écran. */
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { Base, ESS, ouvrir, RH } from './outils';
import type { Compte } from './outils';

const API = 'benin_hr.api';
const [NOM, PERSONNE, M] = ['Rf-g Vac Cheque', 'PERS-90045', { year: '2026', month: '11' }];
const PASSAGE = `RF-G11-${Date.now()}`;
const MOTIF = 'Parcours d’écran';

async function sous<T>(compte: Compte, faire: (base: Base) => Promise<T>): Promise<T> {
  const base = await Base.ouvrir(compte);
  try {
    return await faire(base);
  } finally {
    await base.fermer();
  }
}
/** Un envoi de plus vaut mieux que le précédent : la version est l'instant du campus. */
const instant = () => new Date(Date.now() + 3_600_000).toISOString().replace('T', ' ').replace('Z', '000');
type Cours = { ref: string; jour: number; de: string; a: string; faites: number; prevues?: number; type?: string };
const cours = (c: Cours, plus: Record<string, unknown> = {}) => ({
  campus_reference: c.ref.startsWith('RF-') ? c.ref : `${PASSAGE}-${c.ref}`,
  version: instant(),
  person_id: PERSONNE,
  session_date: `2026-11-${String(c.jour).padStart(2, '0')}`,
  start_time: c.de,
  end_time: c.a,
  status: 'Réalisé',
  course_type: c.type ?? 'CM',
  subject: 'Matière d’essai',
  department_code: 'Rf-g Informatique',
  shared: false,
  planned_hours: c.prevues ?? c.faites,
  delivered_hours: c.faites,
  ...plus,
});
const deposer = async (sessions: unknown[]): Promise<string[]> =>
  (await sous('campus', (b) => b.appeler(`${API}.campus_hours_receiver.receive_sessions`, { sessions }))).sessions.map(
    (s: any) => s.result,
  );
const etats = (): Promise<any[]> =>
  sous('rh', async (b) =>
    (await b.lire(`${API}.vacation_service.list_service_states`, M)).filter(
      (e: any) => e.beneficiary_name === NOM && e.status !== 'Annule',
    ),
  );

/** Repart de rien, même après un passage coupé : on rouvre, le campus retire ses cours, et la RH annule ce qu'elle a tapé. */
async function liberer(): Promise<void> {
  const geste = (nom: string, e: any) =>
    sous('rh', async (b) => {
      const { seen } = await b.lire(`${API}.vacation_service.get_service_state`, { name: e.name });
      await b.appeler(`${API}.vacation_service.${nom}`, { name: e.name, reason: MOTIF, seen });
    });
  for (const e of await etats()) if (e.status === 'Certifie') await geste('reopen_service_state', e);
  const recues = await sous('rh', (b) => b.lire(`${API}.campus_hours_receiver.list_campus_sessions`, M));
  const siennes = recues.filter(
    (s: any) => (s.person_id === PERSONNE || s.reference.startsWith('RF-G11-')) && s.campus_status !== 'Annule',
  );
  if (siennes.length)
    await deposer(
      siennes.map((s: any) =>
        cours(
          { ref: s.reference, jour: Number(s.session_date.slice(8)), de: s.start_time, a: s.end_time, faites: 0 },
          { status: 'Annulé', person_id: s.person_id },
        ),
      ),
    );
  for (const e of await etats()) await geste('cancel_service_state', e);
}

const tiroir = (ecran: Page) => ecran.locator('.rh-drawer.is-open, .hr-drawer.is-open');
const reussi = (ecran: Page, dit: RegExp) =>
  expect(ecran.locator('.rh-toast.ok, .hr-toast.ok').filter({ hasText: dit })).toBeVisible();
async function geste(ecran: Page, bouton: Locator, remplir?: (t: Locator) => Promise<unknown>): Promise<void> {
  await bouton.click();
  await expect(tiroir(ecran)).toBeVisible();
  await remplir?.(tiroir(ecran));
  await tiroir(ecran).locator('[data-envoyer]').click();
}

test('[V11] le campus envoie les heures : la RH règle ce qui manque, le responsable signe, et rien ne bouge ensuite', async ({
  browser,
}) => {
  test.setTimeout(110_000);
  await liberer();
  // La RH a déjà tapé le cours du 3, 8 h–10 h.
  await sous('rh', async (b) => {
    const [{ name: beneficiary }] = await b.liste('Beneficiaire Externe', { nom_complet: NOM });
    await b.appeler(`${API}.vacation_service.save_service_state`, {
      beneficiary,
      ...M,
      lines: [
        {
          session_date: '2026-11-03',
          start_time: '08:00',
          end_time: '10:00',
          course_type: 'CM',
          subject: 'Matière d’essai',
        },
      ],
    });
  });
  const inconnue = `Filière ${PASSAGE}`;
  const trois = { ref: '3', jour: 3, de: '08:00', a: '10:00', faites: 2 };
  const envoi = [
    cours(trois),
    cours({ ref: '4', jour: 4, de: '08:00', a: '11:00', faites: 2.5, prevues: 3 }),
    cours({ ref: '5', jour: 5, de: '14:00', a: '16:00', faites: 2, type: 'TD' }, { department_code: inconnue }),
    cours({ ref: '6', jour: 6, de: '08:00', a: '10:00', faites: 0, prevues: 2 }, { status: 'Annulé' }),
  ];
  expect(await deposer(envoi)).toEqual(Array(4).fill('written'));
  expect(await deposer([...envoi].reverse())).toEqual(Array(4).fill('already_received'));

  // --- La RH : une filière que la gestion ne connaît pas, choisie une fois.
  const rh = await ouvrir(browser, RH, 'rh', '/vacataires/heures?mois=2026-11');
  await rh.getByRole('link', { name: 'Reçu du campus' }).click();
  const recue = (ref: string) => rh.locator(`[data-recue="${PASSAGE}-${ref}"]`);
  await expect(recue('3')).toContainText('Dans les heures du mois');
  await expect(recue('4')).toContainText('Le campus la dit faite : 3 h prévues, 2 h 30 faites');
  await expect(recue('5')).toContainText('Attend un geste');
  await expect(recue('6')).toContainText('Rien à payer');
  const attend = rh.locator(`[data-attente] [data-seance="${PASSAGE}-5"]`);
  await expect(attend).toContainText(`${NOM}, 05/11/2026, de 14:00 à 16:00`);
  await expect(attend).toContainText('La gestion ne connaît pas cette filière');
  await geste(rh, attend.getByRole('button', { name: /^Choisir la filière/ }), (t) =>
    t.getByLabel('Filière qui certifie').selectOption({ label: 'Rf-g Informatique' }),
  );
  await reussi(rh, /Filière choisie/);
  await expect(attend).toHaveCount(0);
  await expect(recue('5')).toContainText('Dans les heures du mois');

  // --- Ce qui ne se paie pas et que rien d'autre ne dit : une séance refusée à l'entrée, et un cours passé laissé « confirmé ».
  const neuf = cours({ ref: '9', jour: 9, de: '08:00', a: '10:00', faites: 0, prevues: 2 }, { status: 'Confirmé' });
  expect(await deposer([{ ...neuf, end_time: '10h' }])).toEqual(['refused']);
  await rh.reload();
  const refusee = rh.locator(`[data-refusee="${PASSAGE}-9"]`);
  await expect(refusee).toContainText(NOM.replace('Rf-g ', ''), { ignoreCase: true });
  await expect(refusee).toContainText(`Séance ${PASSAGE}-9 du 09/11/2026`);
  await expect(refusee).toContainText("L'heure s'écrit HH:MM.");
  expect(await deposer([neuf])).toEqual(['written']);
  await rh.reload();
  await expect(refusee).toHaveCount(0);
  await expect(rh.locator(`[data-muette="${PASSAGE}-9"]`)).toContainText('Le campus la dit confirmée : 2 h prévues');
  expect(
    await deposer([cours({ ref: '9', jour: 9, de: '08:00', a: '10:00', faites: 0 }, { status: 'Annulé' })]),
  ).toEqual(['replaced']);
  await rh.reload();
  await expect(rh.locator(`[data-muette="${PASSAGE}-9"]`)).toHaveCount(0);

  // --- Chaque ligne dit d'où elle vient.
  await recue('5')
    .getByRole('link', { name: `Voir les heures de ${NOM}` })
    .click();
  await expect(rh.getByRole('heading', { name: NOM })).toBeVisible();
  await expect(rh.locator('.sub')).toContainText('3 séances, 6 h 30');
  const origines = rh.locator('[data-origine]');
  await expect(origines).toHaveText([
    'Tapée par la RH : 2 h. Campus : 2 h prévues, 2 h faites',
    'Envoyée par le campus : 3 h prévues, 2 h 30 faites',
    'Envoyée par le campus : 2 h prévues, 2 h faites',
  ]);
  const adresseEtat = rh.url();
  // Une séance du campus se corrige ; elle ne s'ôte pas.
  await rh.getByRole('link', { name: 'Corriger les heures' }).click();
  await expect(rh.locator('[data-oter]:visible')).toHaveCount(1);
  await expect(rh.locator('[data-seance] [data-origine]')).toHaveCount(2);

  // --- Le responsable signe, et dit pourquoi une demi-heure manque.
  const chef = await ouvrir(browser, ESS, 'filiere', '/vacations');
  const certifier = chef.getByRole('button', { name: new RegExp(`^Certifier ces heures : ${NOM}, novembre 2026`) });
  await chef
    .locator('.em-card, .hr-card')
    .filter({ has: certifier })
    .locator('[data-motif]')
    .fill('Cours fini plus tôt');
  await geste(chef, certifier);
  await reussi(chef, /Heures certifiées/);
  // 2 h de CM à 10 000 F, 2 h 30 de CM à 10 000 F, 2 h de TD à 7 000 F : 20 000 + 25 000 + 14 000.
  const SIGNE = 59000;
  expect(await etats()).toEqual([
    expect.objectContaining({ status: 'Certifie', total_minutes: 390, total_amount: SIGNE }),
  ]);

  // --- Le campus change d'avis après la signature : rien ne bouge, une personne décide.
  expect(await deposer([cours({ ...trois, faites: 0, prevues: 2 }, { status: 'Annulé' })])).toEqual(['replaced']);
  await rh.goto(`${RH}/vacataires/campus?mois=2026-11`);
  const ecart = rh.locator(`[data-attente] [data-seance="${PASSAGE}-3"]`);
  await expect(ecart).toContainText('Certifiée : 2 h le 03/11/2026 à 08:00, CM. Le campus dit maintenant : annulée.');
  await geste(rh, ecart.getByRole('button', { name: /^Garder ce qui est signé/ }), (t) =>
    t.getByLabel('Pourquoi les garder ?').fill('Le cours a eu lieu : feuille signée'),
  );
  await reussi(rh, /Ce qui est signé reste/);
  await expect(ecart).toHaveCount(0);
  await expect(recue('3')).toContainText('Écart accepté : « Le cours a eu lieu : feuille signée »');
  // G28 : une autre personne l'a fait. On garde ce qui est signé ; elle n'est pas payée, et la page continue de la nommer.
  expect(
    await deposer([cours({ ...trois, faites: 2 }, { person_id: 'PERS-90046', planned_person_id: PERSONNE })]),
  ).toEqual(['replaced']);
  await rh.reload();
  await geste(rh, ecart.getByRole('button', { name: /^Garder ce qui est signé/ }), (t) =>
    t.getByLabel('Pourquoi les garder ?').fill('La note est partie'),
  );
  await reussi(rh, /Ce qui est signé reste/);
  await expect(recue('3').locator('[data-pas-paye]')).toContainText(
    `n’est pas payé : les heures sont certifiées pour ${NOM}.`,
  );
  await rh.goto(adresseEtat);
  await expect(rh.locator('[data-montant]')).toHaveText('59 000 F');
  expect(await etats()).toEqual([expect.objectContaining({ status: 'Certifie', total_amount: SIGNE })]);

  // --- La finance lit la page, sans un bouton ; la machine n'y entre pas.
  const finance = await ouvrir(browser, RH, 'compta', '/vacataires/campus?mois=2026-11');
  await expect(finance.locator(`[data-recue="${PASSAGE}-3"]`)).toBeVisible();
  await expect(finance.locator('[data-ouvre]')).toHaveCount(0);
  await liberer();
});
