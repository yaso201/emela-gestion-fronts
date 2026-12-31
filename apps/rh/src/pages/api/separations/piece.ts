import type { APIRoute } from 'astro';
import { adresseDocument, rendreDocument, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Un document du départ, ou l'une de ses pièces. On les nomme par la fiche ; le serveur dit qui peut les lire. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const [depart, sorte] = ['depart', 'sorte'].map((c) => url.searchParams.get(c) ?? '');
  try {
    return await rendreDocument(adresseDocument(depart, sorte) as `/api/method/${string}`);
  } catch (e) {
    return repondreRefus(e, 'api/separations/piece', 'Ce document n’a pas pu être lu.');
  }
};
