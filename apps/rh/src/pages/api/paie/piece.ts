import type { APIRoute } from 'astro';
import { getRappels, rendrePiece, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** La pièce d'un rappel. On la nomme par le rappel : l'adresse d'un fichier du serveur ne s'accepte pas ici. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const rappel = (await getRappels()).find((r) => r.name === url.searchParams.get('rappel'));
    if (!rappel?.document) return repondre({ error: 'Ce rappel n’a pas de pièce.' }, 404);
    return await rendrePiece(rappel.document);
  } catch (e) {
    return repondreRefus(e, 'api/paie/piece', 'La pièce n’a pas pu être lue.');
  }
};
