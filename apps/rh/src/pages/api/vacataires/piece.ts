import type { APIRoute } from 'astro';
import { getPieces, rendrePiece, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** La pièce d'une note. On la nomme par la note : l'adresse d'un fichier du serveur ne s'accepte pas ici. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const pieces = await getPieces(url.searchParams.get('note') ?? '');
    const piece = pieces.find((p) => p.name === url.searchParams.get('piece'));
    if (!piece?.file) return repondre({ error: 'Cette pièce est introuvable.' }, 404);
    return await rendrePiece(piece.file);
  } catch (e) {
    return repondreRefus(e, 'api/vacataires/piece', 'La pièce n’a pas pu être lue.');
  }
};
