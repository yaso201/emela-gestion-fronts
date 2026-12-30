import type { APIRoute } from 'astro';
import {
  getDebutPrime,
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
  const mois = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(lu?.dernier ?? '');
  if (!lu?.prime || !mois) return repondre({ error: 'Choisissez la dernière paie qui la verse.' }, 400);
  const fin = new Date(Date.UTC(Number(mois[1]), Number(mois[2]), 0)).toISOString().slice(0, 10);
  try {
    const debut = await getDebutPrime(String(lu.prime));
    if (!debut) return repondre({ error: 'Cette prime n’existe plus. Rechargez la page.' }, 404);
    if (fin < debut)
      return repondre({ error: 'Cette prime commence après ce mois : choisissez un mois plus tard.' }, 400);
    await terminerPrime(String(lu.prime), debut, fin);
    return repondre({ fin });
  } catch (e) {
    if (!(e instanceof RefusServeur) || e.status >= 500) {
      console.error('[api/primes/terminer]', e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION }, 502);
    }
    return repondreRefus(e, 'api/primes/terminer', 'La prime n’a pas été arrêtée.');
  }
};
