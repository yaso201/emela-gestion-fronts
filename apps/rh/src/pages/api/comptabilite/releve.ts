import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { direRefusCompta, lireReleve } from '@emela/shared/comptabilite';

export const prerender = false;

/** Ce qu'un relevé contient, avant de l'écrire. N'écrit rien : le serveur ne garde pas le fichier. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const contenu = lu?.piece?.contenu;
  if (typeof lu?.banque !== 'string' || typeof contenu !== 'string' || !contenu)
    return repondre({ error: 'Choisissez le fichier du relevé.' }, 400);
  try {
    return repondre(await lireReleve(lu.banque, contenu));
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    console.error('[api/comptabilite/releve]', e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse');
    if (refus) return repondre(direRefusCompta(refus, 'lire_releve'), refus.status === 403 ? 403 : 400);
    return repondre({ error: 'Le serveur n’a pas répondu. Rien n’est écrit : recommencez dans un instant.' }, 502);
  }
};
