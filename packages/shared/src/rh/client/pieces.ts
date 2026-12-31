/* ============================================================
   @emela/shared — Les pièces jointes : déposer, puis relire.
   ------------------------------------------------------------
   Une pièce arrive du navigateur en base64, avec le geste qu'elle
   justifie : un seul envoi, donc un seul refus à lire. Elle est privée ;
   le serveur la rend à qui lit la fiche où elle est jointe.
   ============================================================ */
import { authHeaders } from '../../session';
import { exigerOk, RefusServeur } from '../../erreurs';
import { method, resourceDelete, resourceUpdate } from './frappe';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
export const PIECE_MAX = 5 * 1024 * 1024;
const TYPES: Record<string, { mime: string; debut: number[] }> = {
  pdf: { mime: 'application/pdf', debut: [0x25, 0x50, 0x44, 0x46] },
  png: { mime: 'image/png', debut: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { mime: 'image/jpeg', debut: [0xff, 0xd8, 0xff] },
};
export type PieceRecue = { nom: string; contenu: string };

/** Ce qui manque à une pièce pour être acceptée, en clair ; sinon ses octets et son type. */
export function lirePiece(brut: unknown): { refus: string } | { octets: Uint8Array; type: string } {
  const { contenu } = (brut ?? {}) as Partial<PieceRecue>;
  let octets: Uint8Array;
  try {
    octets = Uint8Array.from(atob(String(contenu ?? '')), (c) => c.charCodeAt(0));
  } catch {
    return { refus: 'La pièce jointe est illisible. Choisissez-la de nouveau.' };
  }
  if (!octets.length) return { refus: 'La pièce jointe est vide.' };
  if (octets.length > PIECE_MAX) return { refus: 'La pièce jointe dépasse 5 Mo.' };
  // Le contenu dit le type, pas le nom : un fichier renommé ne passe pas.
  const type = Object.keys(TYPES).find((t) => TYPES[t].debut.every((o, i) => octets[i] === o));
  return type ? { octets, type } : { refus: 'Joignez un PDF, ou une photo en JPEG ou PNG.' };
}

/** Une pièce déposée : son nom de fiche, et son adresse au serveur. */
export type PieceDeposee = { name: string; file_url: string };

/** Dépose une pièce privée, jointe à rien : seul le compte qui la dépose la lit, jusqu'à ce que le geste réussisse. */
export async function deposerPiece(piece: { octets: Uint8Array; type: string }, nom: string): Promise<PieceDeposee> {
  const { csrf_token: csrf } = await method<{ csrf_token: string }>('benin_hr.api.cockpit.get_csrf_token');
  const corps = new FormData();
  corps.set('file', new Blob([piece.octets as BlobPart], { type: TYPES[piece.type].mime }), `${nom}.${piece.type}`);
  corps.set('is_private', '1');
  const res = await fetch(`${ROOT}/api/method/upload_file`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Frappe-CSRF-Token': csrf,
      ...authHeaders(),
    },
    body: corps,
  });
  // Le serveur ouvre chaque PDF pour le nettoyer : abîmé, il répond 500. Le geste n'est pas parti, on peut le dire.
  if (res.status >= 500)
    throw new RefusServeur(
      'upload_file',
      422,
      'La pièce jointe n’a pas été acceptée, et rien n’a été enregistré. Vérifiez qu’elle s’ouvre, puis réessayez.',
    );
  await exigerOk(res, 'upload_file');
  const { name, file_url } = (await res.json()).message;
  return { name, file_url };
}
/** Le geste a réussi : qui lit la fiche lit la pièce. */
export const rattacherPiece = (piece: PieceDeposee, doctype: string, name: string): Promise<unknown> =>
  resourceUpdate('File', piece.name, { attached_to_doctype: doctype, attached_to_name: name });
/** Le geste est refusé : la pièce disparaît. Un ménage raté ne change rien au refus, qui seul se dit. */
export async function retirerPiece(piece: PieceDeposee | null): Promise<void> {
  if (!piece) return;
  await resourceDelete('File', piece.name).catch((e) =>
    console.error('[pieces] pièce non retirée', e instanceof Error ? e.message : 'erreur inconnue'),
  );
}

/** Rend une pièce au navigateur. Son type vient de son contenu : une page déguisée en pièce ne s'ouvre pas. */
export async function rendrePiece(adresse: string): Promise<Response> {
  if (!/^\/(private\/)?files\/[^?#]+$/.test(adresse) || adresse.includes('..'))
    throw new RefusServeur('piece', 404, 'Cette pièce est introuvable.');
  return rendre(adresse.split('/').map(encodeURIComponent).join('/'));
}
/** Un document qu'une fonction du serveur rend elle-même, après avoir vérifié qui le demande. */
export const rendreDocument = (appel: `/api/method/${string}`): Promise<Response> => rendre(appel);

async function rendre(chemin: string): Promise<Response> {
  const res = await fetch(`${ROOT}${chemin}`, { headers: authHeaders() });
  if (!res.ok) throw new RefusServeur('piece', res.status, 'Votre compte ne peut pas ouvrir cette pièce.');
  const octets = new Uint8Array(await res.arrayBuffer());
  const type = Object.values(TYPES).find((t) => t.debut.every((o, i) => octets[i] === o));
  if (!type) throw new RefusServeur('piece', 404, 'Cette pièce n’est ni un PDF ni une image : ouvrez-la au bureau.');
  return new Response(octets, {
    headers: {
      'Content-Type': type.mime,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
