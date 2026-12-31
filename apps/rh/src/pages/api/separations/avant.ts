import type { APIRoute } from 'astro';
import { direAvant, preparerDepart, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Ce qu'un départ rencontrerait, dit avant de le demander. N'écrit rien. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [qui, jour] = [lu?.employee, lu?.dernier_jour].map((v) => (typeof v === 'string' ? v : ''));
  try {
    return repondre({ lignes: direAvant(await preparerDepart(qui, jour)) });
  } catch (e) {
    return repondreRefus(e, 'api/separations/avant', 'Sa situation n’a pas pu être lue.');
  }
};
