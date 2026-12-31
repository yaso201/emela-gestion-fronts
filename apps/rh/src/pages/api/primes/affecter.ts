import type { APIRoute } from 'astro';
import { affecterPrime, RefusServeur, repondre, repondreRefus, SANS_CONFIRMATION } from '@emela/shared/rh-data';
import type { NouvellePrime } from '@emela/shared/rh-data';

export const prerender = false;

const MOIS = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Affecte une prime à un salarié ou à un groupe. Le mois devient son premier jour : le serveur ne paie une
 *  prime que si elle est en vigueur le premier jour payé du mois. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const part = lu?.sorte === 'part';
  // « 25 000 » se lit 25000 ; « 25.000 » est refusé, pour ne jamais verser 25 francs.
  const saisie = String(lu?.valeur ?? '').replace(/\s/g, '');
  const valeur = (part ? /^\d{1,3}([.,]\d{1,2})?$/ : /^\d+$/).test(saisie) ? Number(saisie.replace(',', '.')) : 0;
  if (!lu?.prime || !(lu.salarie || lu.groupe)) return repondre({ error: 'Choisissez la prime et la personne.' }, 400);
  if (!MOIS.test(lu.depuis ?? '')) return repondre({ error: 'Choisissez le premier mois de paie.' }, 400);
  if (!(valeur > 0) || (part && valeur > 100))
    return repondre(
      {
        error: part
          ? 'Indiquez une part entre 0 et 100, par exemple 5 ou 7,5.'
          : 'Indiquez une somme en francs, sans virgule ni point.',
      },
      400,
    );
  const entiere = lu.entiere === true;
  const motif = String(lu.motif ?? '').trim();
  if (entiere && !motif)
    return repondre({ error: 'Dites pourquoi elle est versée entière : le motif reste au dossier.' }, 400);
  const prime: NouvellePrime = {
    prime_type: String(lu.prime),
    effective_from: `${lu.depuis}-01`,
    ...(lu.groupe
      ? { target_type: 'Groupe' as const, target_group: String(lu.groupe) }
      : { target_type: 'Salarié' as const, target_employee: String(lu.salarie) }),
    ...(part
      ? { amount_type: 'Pourcentage' as const, percent: valeur }
      : { amount_type: 'Fixe' as const, amount: valeur }),
    ...(entiere ? { paid_whole: 1 as const, whole_reason: motif } : {}),
  };
  try {
    const { name } = await affecterPrime(prime);
    return repondre({ prime: name }, 201);
  } catch (e) {
    if (!(e instanceof RefusServeur) || e.status >= 500) {
      console.error('[api/primes/affecter]', e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION }, 502);
    }
    if (e.type === 'DuplicatePrimeError')
      return repondre(
        {
          error:
            'Cette prime existe déjà pour ce premier mois. Retirez-la d’abord, ou choisissez un autre premier mois.',
        },
        409,
      );
    return repondreRefus(e, 'api/primes/affecter', 'La prime n’a pas été affectée.');
  }
};
