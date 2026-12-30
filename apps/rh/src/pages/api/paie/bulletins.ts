import type { APIRoute } from 'astro';
import { getBulletins, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Les bulletins d'un mois, à la demande. Le serveur ne rend les montants qu'à qui a le droit de les lire. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const campagne = url.searchParams.get('campagne');
  if (!campagne) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    return repondre({ bulletins: await getBulletins(campagne) });
  } catch (e) {
    return repondreRefus(e, 'api/paie/bulletins', 'Les bulletins n’ont pas pu être lus.');
  }
};
