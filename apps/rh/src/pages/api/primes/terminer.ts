import type { APIRoute } from 'astro';
import {
  finDeMois,
  getPrime,
  RefusServeur,
  repondre,
  repondreRefus,
  SANS_CONFIRMATION,
  terminerPrime,
} from '@emela/shared/rh-data';

export const prerender = false;

/** Met fin à une prime après une dernière paie : elle reste au dossier et dans les mois déjà payés. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  if (!lu?.prime || !/^\d{4}-(0[1-9]|1[0-2])$/.test(lu.dernier ?? ''))
    return repondre({ error: 'Choisissez la dernière paie qui la verse.' }, 400);
  const fin = finDeMois(lu.dernier);
  try {
    const prime = await getPrime(String(lu.prime));
    if (!prime) return repondre({ error: 'Cette prime n’existe plus. Rechargez la page.' }, 404);
    // Une page restée ouverte prolongerait, sans le dire, une prime arrêtée depuis.
    if (!prime.is_active || prime.effective_to)
      return repondre({ error: 'Cette prime a déjà une fin, ou elle est retirée. Rechargez la page.' }, 409);
    if (fin < prime.effective_from)
      return repondre({ error: 'Cette prime commence après ce mois : choisissez un mois plus tard.' }, 400);
    await terminerPrime(String(lu.prime), prime.effective_from, fin);
    return repondre({ fin });
  } catch (e) {
    if (!(e instanceof RefusServeur) || e.status >= 500) {
      console.error('[api/primes/terminer]', e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION }, 502);
    }
    return repondreRefus(e, 'api/primes/terminer', 'La prime n’a pas été arrêtée.');
  }
};
