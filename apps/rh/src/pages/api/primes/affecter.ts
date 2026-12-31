import type { APIRoute } from 'astro';
import {
  affecterPrime,
  finDeMois,
  getEffetPrime,
  RefusServeur,
  repondre,
  repondreRefus,
  SANS_CONFIRMATION,
  valeurPrime,
} from '@emela/shared/rh-data';
import type { EffetPrime, NouvellePrime } from '@emela/shared/rh-data';

export const prerender = false;

const MOIS = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Une personne ne touche qu'une prime de chaque type : on dit laquelle s'arrête, avant de l'écrire. */
function direEffet(effets: EffetPrime[], groupe: boolean): string {
  const phrases = [true, false].flatMap((remplacee) => {
    const gens = effets.filter((e) => e.replaced === remplacee);
    if (!gens.length) return [];
    const noms = gens
      .slice(0, 5)
      .map((e) => `${e.employee_name} (${valeurPrime(e.current)})`)
      .join(', ');
    const tous = gens.length > 5 ? `${noms}, et ${gens.length - 5} autres` : noms;
    return remplacee
      ? `Cette prime prendrait la place d’une autre du même type, elle ne s’y ajouterait pas : ${tous}.`
      : `${groupe ? 'Ces personnes ne la toucheraient' : 'Elle ne serait'} pas ${groupe ? '' : 'versée '}: une autre du même type passe avant. ${tous}.`;
  });
  return `${phrases.join(' ')} Pour verser une somme en plus, choisissez « Gratification ». Rien n’est enregistré.`;
}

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
    // « Ce mois-là seulement » : elle finit au dernier jour du mois, sans que personne ait à y penser.
    ...(entiere && lu.unique === true ? { effective_to: finDeMois(lu.depuis) } : {}),
  };
  try {
    const effets = lu.vu === true ? [] : await getEffetPrime(prime);
    // La même, pour le même premier mois : le serveur la refuse, et dit de retirer l'autre.
    const double = effets.some(
      ({ current: c }) =>
        c.effective_from === prime.effective_from &&
        c.target_type === prime.target_type &&
        (c.target_group ?? '') === (prime.target_group ?? ''),
    );
    if (effets.length && !double)
      return repondre({ type: 'PrimeEnPlace', error: direEffet(effets, Boolean(lu.groupe)) }, 409);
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
