import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { lireClasseurVide, SORTE } from '@emela/shared/reprise';
import type { SorteReprise } from '@emela/shared/reprise';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Le classeur vide à remplir. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const vide = texte(lu?.vide);
  if (!Object.hasOwn(SORTE, vide)) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    return repondre(await lireClasseurVide(vide as SorteReprise));
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    console.error('[api/reprise/document]', refus?.status ?? 'sans réponse');
    if (refus?.status === 403) return repondre({ error: 'Votre compte ne donne pas ce document.' }, 403);
    if (refus?.raison) return repondre({ error: refus.raison }, 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce document. Réessayez dans un instant.' }, 502);
  }
};
