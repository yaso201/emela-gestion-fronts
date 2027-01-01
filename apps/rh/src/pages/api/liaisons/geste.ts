import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { direFaitLiaison, faireGesteLiaison, gesteLiaisonComplet } from '@emela/shared/liaisons';
import type { CorpsLiaison } from '@emela/shared/liaisons';

export const prerender = false;

const TEXTES = ['ligne', 'niveau', 'motif'] as const;
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Rejouer ou classer un envoi refusé. Le serveur décide de tout. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = texte(lu?.geste);
  const corps: CorpsLiaison = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  if (!gesteLiaisonComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    const fait = direFaitLiaison(geste, await faireGesteLiaison(geste, corps));
    return repondre(fait, 'error' in fait ? 400 : 200);
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 0;
    // Le journal ne reçoit que le geste et le code.
    console.error('[api/liaisons/geste]', geste, status || 'sans réponse');
    if (e instanceof RefusServeur && status < 500)
      return repondre({ error: e.raison || 'Le serveur a refusé. Rien n’est enregistré.' }, status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu : le geste a pu passer. Rechargez la page pour le voir.', recharger: true },
      502,
    );
  }
};
