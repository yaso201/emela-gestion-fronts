import type { APIRoute } from 'astro';
import { getPieces, rendrePiece, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Sa propre pièce, nommée par sa note : le serveur refuse la note d'un autre. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const pieces = await getPieces(url.searchParams.get('note') ?? '');
    const piece = pieces.find((p) => p.name === url.searchParams.get('piece'));
    if (!piece?.file) return repondre({ error: 'Cette pièce est introuvable.' }, 404);
    return await rendrePiece(piece.file);
  } catch (e) {
    return repondreRefus(e, 'api/vacations/piece', 'La pièce n’a pas pu être lue.');
  }
};
