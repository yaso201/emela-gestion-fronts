/* Remplit un classeur Excel téléchargé à l'écran, colonne par colonne, par le titre qu'une personne y lit. Sans dépendance : un .xlsx est
   un ZIP de pages XML, et seules les cases vides changent. Une colonne renommée ou déplacée au serveur se dit ici, pas en silence. */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export type Case = string | number | Date;
type Lignes = Record<string, Case>[];
/** Les titres sont en ligne 3 ; les lignes à remplir commencent là. */
const TITRES = 3;
const PREMIERE: Record<string, number> = { Listes: 5 };
export const rangee = (rang: number, onglet = ''): number => (PREMIERE[onglet] ?? 7) + rang;

type Piece = { nom: string; octets: Buffer };
function ouvrir(zip: Buffer): Piece[] {
  const fin = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  const pieces: Piece[] = [];
  for (let i = 0, ici = zip.readUInt32LE(fin + 16); i < zip.readUInt16LE(fin + 10); i += 1) {
    const [methode, taille] = [zip.readUInt16LE(ici + 10), zip.readUInt32LE(ici + 20)];
    const [nom, plus, dit] = [28, 30, 32].map((d) => zip.readUInt16LE(ici + d));
    const local = zip.readUInt32LE(ici + 42);
    const debut = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const brut = zip.subarray(debut, debut + taille);
    pieces.push({ nom: zip.toString('utf8', ici + 46, ici + 46 + nom), octets: methode ? inflateRawSync(brut) : brut });
    ici += 46 + nom + plus + dit;
  }
  return pieces;
}
function fermer(pieces: Piece[]): Buffer {
  const [corps, table]: Buffer[][] = [[], []];
  let place = 0;
  for (const { nom, octets } of pieces) {
    const [n, serre] = [Buffer.from(nom), deflateRawSync(octets)];
    const commun = Buffer.alloc(26);
    commun.writeUInt16LE(20, 0);
    commun.writeUInt16LE(0x0800, 2);
    commun.writeUInt16LE(8, 4);
    commun.writeUInt16LE(0x21, 8); // 1er janvier 1980 : la date ne dit rien
    commun.writeUInt32LE(crc32(octets), 10);
    commun.writeUInt32LE(serre.length, 14);
    commun.writeUInt32LE(octets.length, 18);
    commun.writeUInt16LE(n.length, 22);
    const suite = Buffer.alloc(14);
    suite.writeUInt32LE(place, 10);
    corps.push(Buffer.from('PK\x03\x04', 'latin1'), commun, n, serre);
    table.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), commun, suite, n);
    place += 30 + n.length + serre.length;
  }
  const fin = Buffer.alloc(22);
  fin.write('PK\x05\x06', 'latin1');
  fin.writeUInt16LE(pieces.length, 8);
  fin.writeUInt16LE(pieces.length, 10);
  fin.writeUInt32LE(Buffer.concat(table).length, 12);
  fin.writeUInt32LE(place, 16);
  return Buffer.concat([...corps, ...table, fin]);
}

const clair = (xml: string): string =>
  xml
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const cache = (texte: string): string => texte.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Excel compte les jours depuis le 30 décembre 1899. */
const enJours = (d: Date): number => Math.round((d.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000);
const ecrire = (ref: string, style: string, v: Case): string =>
  typeof v === 'string'
    ? `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${cache(v)}</t></is></c>`
    : `<c r="${ref}" s="${style}"><v>${typeof v === 'number' ? v : enJours(v)}</v></c>`;

/** `onglets` : par titre d'onglet, les lignes ; dans une ligne, par titre de colonne, la valeur. */
export function remplir(vide: Buffer, bascule: Date, onglets: Record<string, Lignes>): Buffer {
  const pieces = ouvrir(vide);
  const livre = pieces.find((p) => p.nom === 'xl/workbook.xml')!.octets.toString('utf8');
  const titres = [...livre.matchAll(/<sheet [^>]*?name="([^"]+)"/g)].map((m) => clair(m[1]));
  const poser = (titre: string, cases: (xml: string) => Map<string, Case>) => {
    const page = pieces.find((p) => p.nom === `xl/worksheets/sheet${titres.indexOf(titre) + 1}.xml`);
    if (!page) throw new Error(`Aucun onglet « ${titre} » dans ce classeur`);
    const xml = page.octets.toString('utf8');
    const reste = cases(xml);
    const rempli = xml.replace(/<c r="([A-Z]+\d+)" s="(\d+)" t="n"><\/c>/g, (tel, ref: string, style: string) => {
      const v = reste.get(ref);
      if (v === undefined) return tel;
      reste.delete(ref);
      return ecrire(ref, style, v);
    });
    if (reste.size) throw new Error(`« ${titre} » : ${[...reste.keys()].join(', ')} n'attendait rien`);
    page.octets = Buffer.from(rempli);
  };
  poser('Lisez-moi', () => new Map([['C5', bascule]]));
  for (const [titre, lignes] of Object.entries(onglets))
    poser(titre, (xml) => {
      const tete = new RegExp(`<row r="${TITRES}".*?</row>`, 's').exec(xml)![0];
      const colonnes = new Map(
        [...tete.matchAll(/<c r="([A-Z]+)\d+"[^>]*><is><t[^>]*>(.*?)<\/t>/gs)].map((m) => [clair(m[2]), m[1]]),
      );
      return new Map(
        lignes.flatMap((ligne, i) =>
          Object.entries(ligne).map(([colonne, v]): [string, Case] => {
            if (!colonnes.has(colonne)) throw new Error(`« ${titre} » n'a pas de colonne « ${colonne} »`);
            return [`${colonnes.get(colonne)}${rangee(i, titre)}`, v];
          }),
        ),
      );
    });
  return fermer(pieces);
}
