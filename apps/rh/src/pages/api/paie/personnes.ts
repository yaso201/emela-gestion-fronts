import type { APIRoute } from 'astro';
import { chercherPersonnes, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Chercher une personne par son nom ou son matricule. En POST : un nom ne voyage jamais dans une adresse. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const texte = typeof lu?.texte === 'string' ? lu.texte.trim().slice(0, 100) : '';
  try {
    return repondre({ personnes: texte ? await chercherPersonnes(texte) : [] });
  } catch (e) {
    return repondreRefus(e, 'api/paie/personnes', 'La recherche n’a pas abouti.');
  }
};
