import type { APIRoute } from 'astro';
import { RefusServeur, repondre, repondreRefus, retirerPrime, SANS_CONFIRMATION } from '@emela/shared/rh-data';

export const prerender = false;

/** Retire une prime posée par erreur : elle disparaît. Le serveur refuse si un mois validé l'a payée. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  if (!lu?.prime) return repondre({ error: 'Choisissez la prime à retirer.' }, 400);
  try {
    await retirerPrime(String(lu.prime));
    return repondre({ retiree: String(lu.prime) });
  } catch (e) {
    if (!(e instanceof RefusServeur) || e.status >= 500) {
      console.error('[api/primes/retirer]', e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION }, 502);
    }
    if (e.status === 404) return repondre({ error: 'Cette prime est déjà retirée. Rechargez la page.' }, 409);
    return repondreRefus(e, 'api/primes/retirer', 'La prime n’a pas été retirée.');
  }
};
