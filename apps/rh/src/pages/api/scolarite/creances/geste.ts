import type { APIRoute } from 'astro';
import { repondre, repondreRefus } from '@emela/shared/rh-data';
import { ecrireCreances } from '@emela/shared/scolarite';

export const prerender = false;

/** L'écriture du jour, sans attendre le soir. Le serveur dit qui en a le droit, et ce qui a bougé. */
export const POST: APIRoute = async ({ cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const { sheet } = await ecrireCreances();
    return repondre({ dit: sheet ? `Écriture passée : fiche ${sheet}` : 'Rien n’a bougé : aucune écriture à passer' });
  } catch (e) {
    return repondreRefus(e, 'api/scolarite/creances', 'L’écriture du jour n’est pas passée.');
  }
};
