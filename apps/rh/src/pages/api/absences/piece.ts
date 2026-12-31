import type { APIRoute } from 'astro';
import { adressePieceAbsence, rendreDocument, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Une pièce de l'absence, nommée par la fiche : le serveur dit qui peut la lire. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const [absence, sorte] = ['absence', 'sorte'].map((c) => url.searchParams.get(c) ?? '');
  try {
    return await rendreDocument(adressePieceAbsence(absence, sorte));
  } catch (e) {
    return repondreRefus(e, 'api/absences/piece', 'Cette pièce n’a pas pu être lue.');
  }
};
