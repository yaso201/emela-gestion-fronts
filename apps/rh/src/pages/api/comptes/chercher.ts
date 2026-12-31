import type { APIRoute } from 'astro';
import { chercherComptes, nomMetier, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Chercher une personne. Le nom part dans le corps de la demande, jamais dans une adresse. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const texte = typeof lu?.texte === 'string' ? lu.texte.trim() : '';
  if (texte.length < 2) return repondre({ error: 'Écrivez au moins deux lettres.' }, 400);
  try {
    const trouves = await chercherComptes(texte);
    return repondre({
      comptes: trouves.map((c) => ({ ...c, roles: c.roles.map(nomMetier) })),
    });
  } catch (e) {
    return repondreRefus(e, 'api/comptes/chercher', 'La recherche n’a pas pu se faire.');
  }
};
