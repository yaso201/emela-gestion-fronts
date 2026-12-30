import type { APIRoute } from 'astro';
import {
  direRefusPaiement,
  getDocumentOrdre,
  getFeuilleRemise,
  getTableurNets,
  RefusServeur,
  repondre,
} from '@emela/shared/rh-data';
import type { Document } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const rendre = ({ filename, content, format }: Document) =>
  repondre({ nom: filename, contenu: content, pdf: format === 'pdf' });

/** Un document du paiement, en POST : il porte des noms, et sa sortie s'inscrit au journal des accès. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [campagne, ordre] = [texte(lu?.campagne), texte(lu?.ordre)];
  const acomptes = (Array.isArray(lu?.acomptes) ? lu.acomptes : []).map(texte).filter(Boolean);
  try {
    if (lu?.quoi === 'nets' && campagne) return rendre(await getTableurNets(campagne));
    if (lu?.quoi === 'feuille' && campagne) return rendre(await getFeuilleRemise({ campagne }));
    if (lu?.quoi === 'feuille' && acomptes.length) return rendre(await getFeuilleRemise({ acomptes }));
    if (lu?.quoi === 'ordre' && ordre) return rendre(await getDocumentOrdre(ordre));
    if (lu?.quoi === 'etat-ordre' && ordre) {
      const { changed, blocked } = await getDocumentOrdre(ordre);
      return repondre({ changes: changed, bloques: blocked });
    }
    return repondre({ error: 'Requête invalide.' }, 400);
  } catch (e) {
    console.error('[api/paiement/document]', lu?.quoi, e instanceof Error ? e.message : 'erreur inconnue');
    if (e instanceof RefusServeur && e.status < 500)
      return repondre(direRefusPaiement(e), e.status === 403 ? 403 : 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce document. Réessayez dans un instant.' }, 502);
  }
};
