import type { APIRoute } from 'astro';
import { repondre, repondreRefus, updatePayrollParameter } from '@emela/shared/rh-data';

export const prerender = false;

/** Édition d'un paramètre de paie (le back gate Gestion-SM/admin + journalise). */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Requête invalide.' }, 400);
  }
  if (!body?.parameter_key || body?.parameter_value == null) {
    return repondre({ error: 'Clé et valeur requises.' }, 400);
  }
  try {
    return repondre(await updatePayrollParameter(String(body.parameter_key), String(body.parameter_value)));
  } catch (e) {
    return repondreRefus(e, 'api/parametres', 'Le paramètre n’a pas été enregistré.');
  }
};
