/* Outils des parcours : ouvrir une session dans le navigateur, et lire la base à côté de l'écran.
   La preuve d'un geste se lit toujours sur le serveur, par une session distincte. */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { expect, request, test } from '@playwright/test';
import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test';

const env = process.env;
export const ESS = env.EMELA_ESS_URL ?? 'http://127.0.0.1:4321';
export const RH = env.EMELA_RH_URL ?? 'http://127.0.0.1:4322';
const FRAPPE = env.EMELA_FRAPPE_URL ?? 'http://127.0.0.1:8001';
/** Le bureau de Frappe, dans le navigateur : il lit le site dans un en-tête (gardees.spec.ts). */
export const BUREAU = FRAPPE;
export const SITE = env.EMELA_FRAPPE_SITE ?? 'gestion-dev';
// Les parcours comptent leurs jours et leurs mois à l'heure du serveur, jamais à celle de la machine qui les lance.
env.TZ = 'Africa/Porto-Novo';

export type Compte =
  | 'salarie'
  | 'rh'
  | 'responsable'
  | 'autre'
  | 'ajuste'
  | 'ajuste2'
  | 'direction'
  | 'admin'
  | 'paie'
  | 'gestion'
  | 'gestpaie'
  | 'gestrh'
  | 'finance'
  | 'compta'
  | 'compta2'
  | 'machine'
  | 'paye'
  | 'retenu'
  | 'sortant'
  | 'collegue'
  | 'drh'
  | 'chefcompta'
  | 'filiere'
  | 'filiere2'
  | 'vacataire'
  | 'vacvirement'
  | 'vacmobile'
  | 'vacespeces'
  | 'rolepayment'
  | 'rolepayroll'
  | 'rolechef'
  | 'admin2'
  | 'oublieux'
  | 'partant'
  | 'endormi'
  | 'caissiere'
  | 'guichet'
  | 'entree'
  | 'sortie'
  | 'absente'
  | 'partante'
  | 'campus';

if (!env.EMELA_COMPTES)
  throw new Error('EMELA_COMPTES : chemin du fichier des comptes fictifs (voir playwright.config.ts)');
const secrets: Record<string, string> = JSON.parse(readFileSync(env.EMELA_COMPTES, 'utf8'));
/** La caisse garnie du jeu d'essai (banc/donnees.py) : les espèces des parcours en sortent, et y reviennent. */
export const CAISSE = 'rf-g-caissiere@exemple.test';
export const choisirCaisse = (tiroir: Locator): Promise<string[]> =>
  tiroir.locator('select[name="tiroir"]:visible').selectOption(CAISSE);
/** Après un geste, la page se recharge seule. Une navigation partie au même instant est coupée par la sienne : on recommence. */
export const aller = (page: Page, vers = page.url()): Promise<void> =>
  expect(async () => {
    await page.goto(vers);
  }).toPass({ timeout: 20_000 });
/** Les premières lettres d'un fichier lu par la page elle-même, avec sa session. */
export const debutDe = async (page: Page, lien: Locator, lettres = 5): Promise<string> =>
  page.evaluate(async ({ href, n }) => (await (await fetch(href)).text()).slice(0, n), {
    href: (await lien.getAttribute('href'))!,
    n: lettres,
  });
export const adresse = (compte: Compte): string => `rf-g-${compte}@exemple.test`;
export const motDePasse = (compte: Compte): string => {
  if (!secrets[compte]) throw new Error(`Aucun mot de passe pour le compte « ${compte} »`);
  return secrets[compte];
};

/** Les sessions ouvertes, et leur fichier. Le fichier suivant referme celles d'avant : trois cents onglets prenaient 12 Go, et la machine en
    tuait un. Pas à chaque parcours : un fichier peut garder ses pages de l'un à l'autre. */
const ouvertes: { contexte: BrowserContext; fichier: string }[] = [];

/** Ouvre une application avec un compte, dans un contexte neuf. */
export async function ouvrir(browser: Browser, application: string, compte: Compte, chemin = '/'): Promise<Page> {
  const fichier = test.info().file;
  while (ouvertes.length && ouvertes[0].fichier !== fichier) await ouvertes.shift()!.contexte.close();
  const contexte = await browser.newContext();
  ouvertes.push({ contexte, fichier });
  const page = await contexte.newPage();
  await page.goto(`${application}/connexion`);
  await page.locator('#usr').fill(adresse(compte));
  await page.locator('#pwd').fill(motDePasse(compte));
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/connexion') && !u.pathname.startsWith('/api'));
  await page.goto(application + chemin);
  return page;
}

/** Session directe sur le back : lit la base, prépare et nettoie les données d'essai. */
export class Base {
  private constructor(private readonly api: APIRequestContext) {}

  static async ouvrir(compte: Compte): Promise<Base> {
    const connexion = await request.newContext({ baseURL: FRAPPE, extraHTTPHeaders: { Host: SITE } });
    const r = await connexion.post('/api/method/login', { data: { usr: adresse(compte), pwd: motDePasse(compte) } });
    expect(r.ok(), `connexion au back : ${compte}`).toBeTruthy();
    const jeton = await connexion.get('/api/method/benin_hr.api.cockpit.get_csrf_token');
    const { message } = await jeton.json();
    const etat = await connexion.storageState();
    await connexion.dispose();
    return new Base(
      await request.newContext({
        baseURL: FRAPPE,
        storageState: etat,
        extraHTTPHeaders: { Host: SITE, 'X-Frappe-CSRF-Token': message.csrf_token },
      }),
    );
  }

  async liste(doctype: string, filtres: Record<string, unknown>, champs: string[] = ['name']): Promise<any[]> {
    const r = await this.api.get(`/api/resource/${encodeURIComponent(doctype)}`, {
      params: { filters: JSON.stringify(filtres), fields: JSON.stringify(champs), limit_page_length: 0 },
    });
    expect(r.ok(), `lecture ${doctype} : ${r.status()}`).toBeTruthy();
    return (await r.json()).data;
  }

  async document(doctype: string, nom: string): Promise<any> {
    const r = await this.api.get(`/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(nom)}`);
    expect(r.ok(), `lecture ${doctype} : ${r.status()}`).toBeTruthy();
    return (await r.json()).data;
  }

  async modifier(doctype: string, nom: string, valeurs: Record<string, unknown>): Promise<void> {
    const r = await this.api.put(`/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(nom)}`, {
      data: valeurs,
    });
    expect(r.ok(), `modification ${doctype} : ${r.status()}`).toBeTruthy();
  }

  /** Le code que rend le serveur à une écriture directe sur la fiche. */
  async tenter(doctype: string, nom: string, data: Record<string, unknown>): Promise<number> {
    return (
      await this.api.put(`/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(nom)}`, { data })
    ).status();
  }

  async creer(doctype: string, valeurs: Record<string, unknown>): Promise<string> {
    const r = await this.api.post(`/api/resource/${encodeURIComponent(doctype)}`, { data: valeurs });
    expect(r.ok(), `création ${doctype} : ${r.status()}`).toBeTruthy();
    return (await r.json()).data.name;
  }

  async supprimer(doctype: string, nom: string): Promise<void> {
    const r = await this.api.delete(`/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(nom)}`);
    expect(r.ok(), `suppression ${doctype} : ${r.status()}`).toBeTruthy();
  }

  /** Dépose un fichier privé, et rend son adresse : le serveur refuse une pièce qu'aucun fichier ne porte. */
  async deposer(nom: string, doctype?: string, docname?: string): Promise<string> {
    const r = await this.api.post('/api/method/upload_file', {
      multipart: {
        is_private: '1',
        ...(doctype && docname ? { doctype, docname } : {}),
        file: { name: nom, mimeType: 'application/pdf', buffer: PDF },
      },
    });
    expect(r.ok(), `dépôt de ${nom} : ${r.status()}`).toBeTruthy();
    return (await r.json()).message.file_url;
  }

  async appeler(methode: string, data: Record<string, unknown> = {}): Promise<any> {
    const r = await this.api.post(`/api/method/${methode}`, { data });
    expect(r.ok(), `${methode} : ${r.status()}`).toBeTruthy();
    return (await r.json()).message;
  }

  /** Le code que rend le serveur à un appel direct, sans page ni bouton. */
  async essayer(methode: string, data: Record<string, unknown>): Promise<number> {
    return (await this.api.post(`/api/method/${methode}`, { data })).status();
  }

  /** Le code que rend le serveur à une lecture directe, sans page. */
  async sonder(methode: string, params: Record<string, string> = {}): Promise<number> {
    return (await this.api.get(`/api/method/${methode}`, { params })).status();
  }

  async lire(methode: string, params: Record<string, string> = {}): Promise<any> {
    const r = await this.api.get(`/api/method/${methode}`, { params });
    expect(r.ok(), `${methode} : ${r.status()}`).toBeTruthy();
    return (await r.json()).message;
  }

  fermer(): Promise<void> {
    return this.api.dispose();
  }
}

/** Le serveur reconnaît-il encore cette session ? `jeton` : lui en faire créer un, comme une première écriture. */
export async function sessionVivante(sid: string, jeton = false): Promise<boolean> {
  const api = await request.newContext({ baseURL: FRAPPE, extraHTTPHeaders: { Host: SITE, Cookie: `sid=${sid}` } });
  if (jeton) await api.get('/api/method/benin_hr.api.cockpit.get_csrf_token');
  const r = await api.get('/api/method/frappe.auth.get_logged_user');
  const vivante = r.ok() && (await r.json()).message !== 'Guest';
  await api.dispose();
  return vivante;
}

/** Un vrai PDF d'une page : le serveur l'ouvre avant de le garder. */
export const PDF = (() => {
  let texte = '%PDF-1.4\n';
  const objets = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>',
  ];
  const places = objets.map((o, i) => {
    const place = texte.length;
    texte += `${i + 1} 0 obj${o}endobj\n`;
    return `${String(place).padStart(10, '0')} 00000 n \n`;
  });
  const table = texte.length;
  texte += `xref\n0 4\n0000000000 65535 f \n${places.join('')}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`;
  return Buffer.from(texte);
})();

/** Le texte d'un PDF fait par le serveur, tel qu'on le lit : un morceau par ligne. Les espaces sont toutes ordinaires. */
export function textePdf(octets: Buffer): string {
  const brut = octets.toString('latin1');
  const flux: string[] = [];
  for (const m of brut.matchAll(/(?<!end)stream\r?\n/g))
    try {
      flux.push(inflateSync(octets.subarray(m.index + m[0].length)).toString('latin1'));
    } catch {
      /* un flux qui n'est pas compressé : ni une page, ni une police */
    }
  const lettres: Record<string, string> = {};
  const lettre = (code: string) => String.fromCharCode(parseInt(code, 16));
  for (const police of flux.filter((f) => f.includes('begincmap'))) {
    for (const [, de, vers] of police.matchAll(/^<(\w{4})> <(\w{4})>$/gm)) lettres[de] = lettre(vers);
    for (const [, de, a, vers] of police.matchAll(/^<(\w{4})> <(\w{4})> <(\w{4})>$/gm))
      for (let i = parseInt(de, 16); i <= parseInt(a, 16); i++)
        lettres[i.toString(16).padStart(4, '0')] = String.fromCharCode(parseInt(vers, 16) + i - parseInt(de, 16));
  }
  return flux
    .filter((f) => / Tf\s/.test(f))
    .flatMap((page) => page.split(/\bBT\b/).slice(1))
    .map((bloc) =>
      [...bloc.split(/\bET\b/)[0].matchAll(/<([0-9a-f]+)>/gi)]
        .flatMap(([, codes]) => codes.match(/.{4}/g) ?? [])
        .map((code) => lettres[code.toLowerCase()] ?? '')
        .join(''),
    )
    .join('\n')
    .replace(/[^\S\n]/g, ' ');
}

// ------------------------------------------------------------------ la paie

export type Periode = { period_month: string; period_year: string };
const CYCLE = 'benin_hr.api.payroll_cycle';
const ANNULEUR: Record<string, [Compte, string]> = {
  'Transmise ERPNext': ['finance', 'benin_hr.api.payroll_journal.cancel_transmitted_run'],
};

/** La campagne du mois, relue par le compte de la paie. */
export async function mois(periode: Periode): Promise<any> {
  const paie = await Base.ouvrir('paie');
  const campagne = await paie.lire(`${CYCLE}.get_cycle`, periode);
  await paie.fermer();
  return campagne;
}

/** Remet un mois à zéro par les gestes du serveur : la campagne d'un passage précédent est annulée. */
export async function libererMois(periode: Periode): Promise<void> {
  const { exists, payroll_run, status } = await mois(periode);
  if (!exists) return;
  const [compte, methode] = ANNULEUR[status] ?? ['paie', `${CYCLE}.cancel_cycle`];
  const base = await Base.ouvrir(compte);
  await base.appeler(methode, { payroll_run, reason: 'Parcours d’écran' });
  await base.fermer();
}

/** Annule les ordres et les paiements d'un mois, puis le mois : une paie payée ne s'annule pas. */
export async function libererPaiements(periode: Periode): Promise<void> {
  const { exists, payroll_run, status } = await mois(periode);
  const reason = 'Parcours d’écran';
  const API = 'benin_hr.api';
  if (exists && status === 'Transmise ERPNext') {
    const base = await Base.ouvrir('finance');
    // Deux tours : annuler le paiement d'un ordre le remet en attente, et il s'annule alors.
    for (let tour = 0; tour < 2; tour++) {
      for (const o of await base.lire(`${API}.payment_documents.list_transfer_orders`, { payroll_run }))
        if (o.status === 'Prepare')
          await base.appeler(`${API}.payment_documents.cancel_transfer_order`, { order: o.transfer_order, reason });
      const { groups } = await base.appeler(`${API}.payroll_payment.get_net_payment_list`, { payroll_run });
      const ecritures = new Set(groups.flatMap((g: any) => g.lines.map((l: any) => l.payment_journal_entry)));
      for (const journal_entry of ecritures)
        if (journal_entry)
          await base.appeler(`${API}.payroll_payment.cancel_payment`, { journal_entry, reason, cash_drawer: CAISSE });
    }
    await base.fermer();
  }
  await libererMois(periode);
}

const AVANCER: [string, Compte, string, Record<string, unknown>][] = [
  ['Preparation', 'paie', 'open_cycle', {}],
  ['Preparation', 'paie', 'generate_slips', {}],
  ['Validee finance', 'finance', 'validate_cycle', { step: 'finance' }],
  ['Validee direction', 'direction', 'validate_cycle', { step: 'direction' }],
  ['Generee', 'paie', 'issue_slips', {}],
  ['Transmise ERPNext', 'paie', 'benin_hr.api.payroll_journal.transmit_run', {}],
];

/** Amène un mois neuf à un statut, par le serveur, pour les parcours qui partent de là. Rend la campagne. */
export async function amenerMois(periode: Periode, statut: string): Promise<string> {
  await libererMois(periode);
  let campagne = '';
  const fin = AVANCER.map(([s]) => s).lastIndexOf(statut);
  for (const [, compte, methode, corps] of AVANCER.slice(0, fin + 1)) {
    const base = await Base.ouvrir(compte);
    const r = await base.appeler(
      methode.includes('.') ? methode : `${CYCLE}.${methode}`,
      campagne ? { payroll_run: campagne, ...corps } : periode,
    );
    campagne = r.payroll_run;
    await base.fermer();
  }
  return campagne;
}

/** Le refus est affiché à l'écran, et aucun succès ne l'est. */
export async function attendreRefus(page: Page, raison: RegExp): Promise<void> {
  await expect(page.getByRole('alert').filter({ hasText: raison })).toBeVisible();
  await expect(page.locator('.hr-toast.ok, .rh-toast.ok')).toHaveCount(0);
}

/** Le tiroir, arrivé à sa place : un clic pendant qu'il glisse tombe à côté, et n'envoie rien. */
export async function tiroirPose(tiroir: Locator): Promise<Locator> {
  await expect(tiroir).toBeVisible();
  await tiroir.evaluate(async (e) => {
    // Visible, il n'a pas toujours commencé à glisser : deux images plus tard, si.
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    await Promise.all(e.getAnimations().map((a) => a.finished.catch(() => null)));
  });
  return tiroir;
}
