import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { lireClasseur } from '@emela/shared/comptabilite';

export const prerender = false;

const ETATS = ['balance', 'resultat', 'bilan', 'impot', 'ecritures', 'grand-livre'];
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un état dans un tableur. Rien n'en est gardé ici. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [etat, du, au] = [texte(lu?.etat), texte(lu?.du), texte(lu?.au)];
  if (!ETATS.includes(etat) || !au) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { filename, content } = await lireClasseur(etat, { du, au }, texte(lu.compte));
    return repondre({ nom: filename, contenu: content });
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    console.error('[api/comptabilite/classeur]', etat, refus ? `${refus.status} ${refus.type}` : 'sans réponse');
    if (refus?.status === 403) return repondre({ error: 'Votre compte ne donne pas ce document.' }, 403);
    if (refus?.raison) return repondre({ error: refus.raison }, 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce document. Réessayez dans un instant.' }, 502);
  }
};
