import type { APIRoute } from 'astro';
import { rendreFerie, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Rendre les jours devenus fériés après l'accord d'un congé (autorisation et compte : au serveur). */
export const POST: APIRoute = async ({ request }) => {
  const body: any = await request.json().catch(() => null);
  if (!body?.name) return repondre({ error: 'Quel congé ?' }, 400);
  try {
    return repondre(await rendreFerie(String(body.name)));
  } catch (e) {
    return repondreRefus(e, 'api/validations/ferie', 'Le jour n’a pas été rendu.');
  }
};
