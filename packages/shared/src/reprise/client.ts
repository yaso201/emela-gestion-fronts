/* ============================================================
   @emela/shared — La reprise des données depuis un classeur (MANDAT-G26, T08).
   ------------------------------------------------------------
   Le serveur lit, contrôle, écrit et efface (`benin_hr.api.reprise.outil`). Ici : porter le classeur, et rendre ce qu'il répond.
   Un classeur porte des noms, des salaires et des comptes en banque : rien n'en est gardé ni journalisé.
   ============================================================ */
import { authHeaders } from '../session';
import { exigerOk, RefusServeur } from '../erreurs';
import { method, resource, resourceCreate, resourceDelete, resourceUpdate, writeMethod } from '../rh/client/frappe';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const API = 'benin_hr.api.reprise.outil';
const FICHE = 'Lot3 Migration Run';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CLASSEUR_MAX = 5 * 1024 * 1024;

export type SorteReprise = 'salaries' | 'vacataires' | 'etudiants';
export type EtatReprise =
  | 'Draft'
  | 'To fix'
  | 'Checked'
  | 'Running'
  | 'Completed'
  | 'Completed with anomalies'
  | 'Failed'
  | 'Erased';
export type LigneReprise = {
  name: string;
  status: EtatReprise;
  kind: SorteReprise | null;
  creation: string;
  finished_at: string | null;
};
export type Anomalie = {
  sheet: string;
  row_number: number;
  column_label: string | null;
  severity: 'Error' | 'Warning';
  message: string;
  fix: string | null;
};
export type Reprise = LigneReprise & {
  workbook: string | null;
  cutover_date: string | null;
  fingerprint: string | null;
  issues: Anomalie[];
  /** Ce que le serveur a compté dans le classeur ; `modifiees` : les lignes qui changent une fiche déjà là. */
  totaux: { cle: string; libelle: string; valeur: number }[];
  modifiees: number;
  /** Le compte-rendu du serveur, déjà mis en page par lui : ce qu'il cite du classeur n'y est jamais une balise. */
  compte_rendu: string;
  est_importee: boolean;
  /** Des fiches, ou de simples noms de listes, sont nés de cette reprise. */
  a_cree: boolean;
  /** Combien de jours le classeur est resté sur le serveur. */
  jours_au_serveur: number;
  est_arretee: boolean;
  est_site_d_essai: boolean;
};
/** Où en est le travail en file : la page le redemande jusqu'à ce qu'il finisse. */
export const lireEtatReprise = (nom: string): Promise<EtatReprise | null> =>
  resource<{ status: EtatReprise }[]>(FICHE, ['status'], { name: nom }).then((l) => l[0]?.status ?? null);
export type NomAbsent = { list: string; name: string };

export const lireReprises = (): Promise<LigneReprise[]> =>
  resource<LigneReprise[]>(FICHE, ['name', 'status', 'kind', 'creation', 'finished_at'], {}, 'creation desc');

const lu = <T>(texte: unknown, sinon: T): T => {
  try {
    return texte ? (JSON.parse(String(texte)) as T) : sinon;
  } catch {
    return sinon;
  }
};

/** La fiche, avec ce que le serveur calcule à l'ouverture : un site d'essai, une tâche morte, le nom de chaque total. */
export async function lireReprise(nom: string): Promise<Reprise> {
  const demande = new URLSearchParams({ doctype: FICHE, name: nom });
  const res = await fetch(`${ROOT}/api/method/frappe.desk.form.load.getdoc?${demande}`, {
    headers: { Accept: 'application/json', ...authHeaders() },
  });
  await exigerOk(res, FICHE);
  const doc = (await res.json()).docs?.[0];
  if (!doc) throw new RefusServeur(FICHE, 404, 'Cette reprise n’existe pas.');
  const vu = doc.__onload ?? {};
  const totaux = lu<Record<string, number>>(doc.totals_json, {});
  return {
    ...doc,
    issues: doc.issues ?? [],
    totaux: Object.entries((vu.labels ?? {}) as Record<string, string>)
      .filter(([cle]) => totaux[cle])
      .map(([cle, libelle]) => ({ cle, libelle, valeur: totaux[cle] })),
    modifiees: totaux.modifiees ?? 0,
    compte_rendu: vu.report ?? '',
    est_importee: Boolean(doc.changed_json),
    a_cree: lu<unknown[]>(doc.created_json, []).length > 0,
    jours_au_serveur: vu.workbook_days ?? 0,
    est_arretee: Boolean(vu.stopped),
    est_site_d_essai: Boolean(vu.test_site),
  };
}

/** Les services, fonctions et banques du classeur que ce site n'a pas. Rien n'est créé. */
export const lireNomsAbsents = (nom: string): Promise<NomAbsent[]> =>
  writeMethod<{ missing: NomAbsent[] }>(`${API}.creer_listes`, { fiche: nom, confirmer: 0 }).then((r) => r.missing);

export type ClasseurRecu = { nom?: unknown; contenu?: unknown };
/** Les octets d'un classeur, ou ce qui manque pour qu'il parte. Le contenu dit le type, pas le nom. */
export function lireClasseur(brut: unknown): { refus: string } | { octets: Uint8Array } {
  const { contenu } = (brut ?? {}) as ClasseurRecu;
  let octets: Uint8Array;
  try {
    octets = Uint8Array.from(atob(String(contenu ?? '')), (c) => c.charCodeAt(0));
  } catch {
    return { refus: 'Ce fichier est illisible. Choisissez-le de nouveau.' };
  }
  if (!octets.length) return { refus: 'Choisissez d’abord le classeur rempli.' };
  if (octets.length > CLASSEUR_MAX) return { refus: 'Ce classeur dépasse 5 Mo.' };
  if (![0x50, 0x4b, 0x03, 0x04].every((o, i) => octets[i] === o))
    return { refus: 'Joignez le classeur Excel (.xlsx) téléchargé ici, une fois rempli.' };
  return { octets };
}

/** Joint le classeur à sa fiche, neuve ou déjà là, puis lance le contrôle. Celui qu'il remplace quitte le serveur. */
export async function deposerClasseur(octets: Uint8Array, nom?: string): Promise<string> {
  const fiche = nom ?? (await resourceCreate<{ name: string }>(FICHE, {})).name;
  try {
    const { csrf_token: csrf } = await method<{ csrf_token: string }>('benin_hr.api.cockpit.get_csrf_token');
    const corps = new FormData();
    // Le nom du fichier choisi peut dire de qui il parle : il ne part pas.
    corps.set('file', new Blob([octets as BlobPart], { type: XLSX }), 'classeur.xlsx');
    for (const [cle, valeur] of Object.entries({
      is_private: '1',
      doctype: FICHE,
      docname: fiche,
      fieldname: 'workbook',
    }))
      corps.set(cle, valeur);
    const res = await fetch(`${ROOT}/api/method/upload_file`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'X-Frappe-CSRF-Token': csrf, ...authHeaders() },
      body: corps,
    });
    await exigerOk(res, 'upload_file');
    const joint = (await res.json()).message as { name: string; file_url: string };
    await resourceUpdate(FICHE, fiche, { workbook: joint.file_url });
    const anciens = await resource<{ name: string }[]>('File', ['name'], {
      attached_to_doctype: FICHE,
      attached_to_name: fiche,
      name: ['!=', joint.name],
    });
    for (const ancien of anciens) await resourceDelete('File', ancien.name);
    await lancer('controler', fiche);
  } catch (e) {
    // Une fiche née pour ce classeur, et restée sans lui, ne traîne pas.
    if (!nom) await resourceDelete(FICHE, fiche).catch(() => undefined);
    throw e;
  }
  return fiche;
}

/** Des centaines de personnes dépassent la durée d'une page : le serveur travaille en file, et la page le suit. */
const lancer = (geste: string, fiche: string, avec: Record<string, unknown> = {}): Promise<unknown> =>
  writeMethod(`${API}.${geste}`, { fiche, arriere_plan: 1, ...avec });

export type CorpsReprise = { fiche?: string; empreinte?: string };
const GESTES: Record<string, { exige: (keyof CorpsReprise)[]; faire: (c: CorpsReprise) => Promise<any> }> = {
  controler: { exige: ['fiche'], faire: (c) => lancer('controler', c.fiche!) },
  creer_noms: {
    exige: ['fiche'],
    faire: async (c) => {
      const rendu = await writeMethod(`${API}.creer_listes`, { fiche: c.fiche, confirmer: 1 });
      await lancer('controler', c.fiche!); // les noms sont là : le classeur se relit aussitôt
      return rendu;
    },
  },
  importer: {
    exige: ['fiche', 'empreinte'],
    faire: (c) => lancer('importer', c.fiche!, { fingerprint: c.empreinte }),
  },
  effacer: { exige: ['fiche'], faire: (c) => writeMethod(`${API}.effacer`, { fiche: c.fiche }) },
  retirer: { exige: ['fiche'], faire: (c) => resourceDelete(FICHE, c.fiche!) },
};
export const gesteRepriseComplet = (geste: string, corps: CorpsReprise): boolean =>
  Object.hasOwn(GESTES, geste) && GESTES[geste].exige.every((cle) => corps[cle]);
export const faireGesteReprise = (geste: string, corps: CorpsReprise): Promise<any> => GESTES[geste].faire(corps);

/** Le classeur vide de cette sorte, avec ses règles et ses listes. */
export async function lireClasseurVide(sorte: SorteReprise): Promise<{ nom: string; contenu: string }> {
  const res = await fetch(`${ROOT}/api/method/${API}.classeur_vide?kind=${sorte}`, { headers: authHeaders() });
  await exigerOk(res, 'classeur_vide');
  const octets = new Uint8Array(await res.arrayBuffer());
  let lettres = '';
  for (let i = 0; i < octets.length; i += 0x8000) lettres += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return { nom: `reprise-${sorte}-vide.xlsx`, contenu: btoa(lettres) };
}
