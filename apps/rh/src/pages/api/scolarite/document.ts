import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { lirePapier, papierConnu } from '@emela/shared/scolarite';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Une attestation, une situation, une facture : en POST, le document porte un nom et des montants. Rien n'en est gardé ici. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const de = texte(lu?.de);
  if (!papierConnu(lu?.quoi) || !de) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { filename, content, format } = await lirePapier(lu.quoi, de, texte(lu.annee));
    return repondre({ nom: filename, contenu: content, pdf: format === 'pdf' });
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    console.error('[api/scolarite/document]', lu.quoi, refus ? `${refus.status} ${refus.type}` : 'sans réponse');
    if (refus?.status === 403) return repondre({ error: 'Votre compte ne donne pas ce document.' }, 403);
    if (refus?.raison) return repondre({ error: refus.raison }, 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce document. Réessayez dans un instant.' }, 502);
  }
};
