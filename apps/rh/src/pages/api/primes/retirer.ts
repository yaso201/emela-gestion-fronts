import type { APIRoute } from 'astro';
import {
  getMoisFiges,
  getPrime,
  moisCouvert,
  nomDuMois,
  RefusServeur,
  repondre,
  repondreRefus,
  retirerPrime,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';

export const prerender = false;

/** Retire une prime posée par erreur. Elle ne compte alors pour aucun mois : refusé si un mois validé la couvre. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  if (!lu?.prime) return repondre({ error: 'Choisissez la prime à retirer.' }, 400);
  try {
    const [prime, figes] = await Promise.all([getPrime(String(lu.prime)), getMoisFiges()]);
    if (!prime?.is_active) return repondre({ error: 'Cette prime est déjà retirée. Rechargez la page.' }, 409);
    const couvert = moisCouvert(prime, figes);
    if (couvert) {
      const [annee, mois] = couvert.split('-');
      return repondre(
        { error: `La paie de ${nomDuMois({ annee, mois })} est validée et la compte : mettez-y fin à la place.` },
        409,
      );
    }
    await retirerPrime(prime.name);
    return repondre({ retiree: prime.name });
  } catch (e) {
    if (!(e instanceof RefusServeur) || e.status >= 500) {
      console.error('[api/primes/retirer]', e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION }, 502);
    }
    return repondreRefus(e, 'api/primes/retirer', 'La prime n’a pas été retirée.');
  }
};
