import type { APIRoute } from 'astro';
import { faireGesteService, gesteServiceComplet, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Ajouter, fermer ou rouvrir une filière ou un service. Le serveur décide de tout. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = texte(lu?.geste);
  const corps = { service: texte(lu?.service), nom: texte(lu?.nom) };
  if (!gesteServiceComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    return repondre({ dit: await faireGesteService(geste, corps) });
  } catch (e) {
    return repondreRefus(e, 'api/services/geste', 'Le serveur a refusé. Rien n’est enregistré.');
  }
};
