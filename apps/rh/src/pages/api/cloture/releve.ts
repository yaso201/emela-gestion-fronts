import type { APIRoute } from 'astro';
import { lireReleve, RefusServeur, repondre } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Le relevé d'une personne, en PDF. Il porte ses salaires : son numéro voyage dans le corps, jamais dans l'adresse. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [personne, annee] = [texte(lu?.personne), texte(lu?.annee)];
  if (!personne || !/^\d{4}$/.test(annee)) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { filename, content } = await lireReleve(personne, annee);
    return repondre({ nom: filename, contenu: content, pdf: true });
  } catch (e) {
    console.error('[api/cloture/releve]', e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse');
    if (e instanceof RefusServeur && e.status < 500)
      return e.status === 403
        ? repondre({ error: 'Votre compte ne lit pas les salaires.' }, 403)
        : repondre({ error: e.raison || 'Ce relevé n’a pas pu être fait.' }, 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce relevé. Réessayez dans un instant.' }, 502);
  }
};
