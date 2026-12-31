import type { APIRoute } from 'astro';
import { getContratSuspendable, rendrePiece, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** La décision écrite d'une suspension, nommée par sa ligne : l'adresse d'un fichier ne s'accepte pas ici. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const contrat = url.searchParams.get('contrat');
  if (!contrat) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { suspensions } = await getContratSuspendable(contrat);
    const ligne = suspensions.find((s) => s.name === url.searchParams.get('ligne'));
    if (!ligne?.decision) return repondre({ error: 'Cette suspension n’a pas de décision jointe.' }, 404);
    return await rendrePiece(ligne.decision);
  } catch (e) {
    return repondreRefus(e, 'api/contrats/piece', 'La décision n’a pas pu être lue.');
  }
};
