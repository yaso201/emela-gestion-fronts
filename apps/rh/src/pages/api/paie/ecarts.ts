import type { APIRoute } from 'astro';
import { dire, ECARTS, getEcarts, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Ce qui n'est plus d'accord avec les fiches, prêt à afficher, et l'empreinte de cette liste-là. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const campagne = url.searchParams.get('campagne');
  if (!campagne) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { gaps, fingerprint } = await getEcarts(campagne);
    return repondre({
      empreinte: fingerprint,
      ecarts: gaps.map((g) => ({
        matricule: g.employee,
        nom: g.employee_name,
        ...dire(ECARTS, g.code, g.reason),
        accepte: Boolean(g.accepted),
        acceptable: g.code !== 'NOT_CALCULABLE',
      })),
    });
  } catch (e) {
    return repondreRefus(e, 'api/paie/ecarts', 'La liste n’a pas pu être lue.');
  }
};
