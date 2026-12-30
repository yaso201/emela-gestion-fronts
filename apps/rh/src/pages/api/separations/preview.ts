import type { APIRoute } from 'astro';
import { previewSeparation, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Simulateur de séparation (lecture ; le back gate le rôle RH). */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Requête invalide.' }, 400);
  }
  if (!body?.employee || !body?.separation_type) return repondre({ error: 'Salarié et type requis.' }, 400);
  try {
    return repondre(
      await previewSeparation(
        String(body.employee),
        String(body.separation_type),
        body.reason ? String(body.reason) : '',
      ),
    );
  } catch (e) {
    return repondreRefus(e, 'api/separations/preview', 'La simulation n’a pas abouti.');
  }
};
