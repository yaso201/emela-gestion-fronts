import type { APIRoute } from 'astro';
import { affecterPrime, repondre, repondreRefus } from '@emela/shared/rh-data';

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
  try {
    const { name } = await affecterPrime({
      prime_type: String(lu.prime),
      effective_from: `${lu.depuis}-01`,
      ...(lu.groupe
        ? { target_type: 'Groupe', target_group: String(lu.groupe) }
        : { target_type: 'Salarié', target_employee: String(lu.salarie) }),
      ...(part ? { amount_type: 'Pourcentage', percent: valeur } : { amount_type: 'Fixe', amount: valeur }),
    });
    return repondre({ prime: name }, 201);
  } catch (e) {
    return repondreRefus(e, 'api/primes/affecter', 'La prime n’a pas été affectée.');
  }
};
