import type { APIRoute } from 'astro';
import { RefusServeur } from '@emela/shared/rh-data';
import { lireFichierEcritures } from '@emela/shared/comptabilite';

export const prerender = false;

const JOUR = /^\d{4}-\d{2}-\d{2}$/;
const dire = (texte: string, status: number) =>
  new Response(texte, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });

/** Le fichier des écritures à dix-huit colonnes. Le serveur dit qui le prend. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return dire('Votre session a expiré. Reconnectez-vous.', 401);
  const [societe, du, au] = ['societe', 'du', 'au'].map((nom) => url.searchParams.get(nom) ?? '');
  if (!societe || !JOUR.test(du) || !JOUR.test(au)) return dire('Revenez à la page, et choisissez les dates.', 400);
  try {
    return await lireFichierEcritures(societe, { du, au });
  } catch (e) {
    const refus = e instanceof RefusServeur ? e : null;
    console.error('[api/comptabilite/ecritures]', refus ? `${refus.status} ${refus.type}` : 'sans réponse');
    if (refus?.status === 403) return dire('Votre compte ne prend pas ce fichier.', 403);
    return dire('Le serveur n’a pas rendu ce fichier. Réessayez dans un instant.', 502);
  }
};
