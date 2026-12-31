import type { APIRoute } from 'astro';
import {
  direFaitCompte,
  estGesteCompte,
  faireGesteCompte,
  RefusServeur,
  repondre,
  repondreRefus,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un geste sur un compte. Le serveur décide ; ce qu'il a fait reste écrit en tête de la page. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps = { compte: texte(lu?.compte), metier: texte(lu?.metier), motif: texte(lu?.motif) };
  if (!estGesteCompte(lu?.geste) || !corps.compte || !corps.motif)
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    const rendu = await faireGesteCompte(lu.geste, corps);
    return repondre({ suite: direFaitCompte(lu.geste, rendu, corps.metier, lu.ferme === true) });
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500)
      return repondreRefus(e, 'api/comptes/geste', 'Le serveur a refusé ce geste.');
    console.error('[api/comptes/geste]', lu.geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
