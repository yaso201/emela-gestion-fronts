import type { APIRoute } from 'astro';
import { getRevision, rendrePiece, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** La décision jointe à une augmentation, nommée par elle : l'adresse d'un fichier ne s'accepte pas ici. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const { document } = await getRevision(url.searchParams.get('revision') ?? '');
    if (!document) return repondre({ error: 'Cette augmentation n’a pas de pièce.' }, 404);
    return await rendrePiece(document);
  } catch (e) {
    return repondreRefus(e, 'api/augmentations/piece', 'La pièce n’a pas pu être lue.');
  }
};
