import type { APIRoute } from 'astro';
import {
  direRefusPaiement,
  getFeuilleVacataires,
  getFichierRegistre,
  getOrdreVacataires,
  RefusServeur,
  repondre,
} from '@emela/shared/rh-data';
import type { Document } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const rendre = ({ filename, content, format }: Document) =>
  repondre({ nom: filename, contenu: content, pdf: format === 'pdf' });

/** Un document des vacataires : registre, ordre, feuille de remise. La comptabilité les lit aussi, contrairement à la paie. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [annee, mois, ordre] = [lu?.annee, lu?.mois, lu?.ordre].map(texte);
  const notes = (Array.isArray(lu?.notes) ? lu.notes : []).map(texte).filter(Boolean);
  try {
    if (lu?.quoi === 'registre' && annee && mois)
      return rendre(await getFichierRegistre({ annee, mois }, lu.sorte === 'xlsx' ? 'xlsx' : 'pdf'));
    if (lu?.quoi === 'feuille' && notes.length) return rendre(await getFeuilleVacataires(notes));
    if (lu?.quoi === 'ordre' && ordre) return rendre(await getOrdreVacataires(ordre));
    if (lu?.quoi === 'etat-ordre' && ordre) {
      const { changed, blocked } = await getOrdreVacataires(ordre);
      return repondre({ changes: changed, bloques: blocked });
    }
    return repondre({ error: 'Requête invalide.' }, 400);
  } catch (e) {
    console.error('[api/vacataires/document]', lu?.quoi, e instanceof Error ? e.message : 'erreur inconnue');
    if (e instanceof RefusServeur && e.status < 500)
      return repondre(direRefusPaiement(e), e.status === 403 ? 403 : 400);
    return repondre({ error: 'Le serveur n’a pas rendu ce document. Réessayez dans un instant.' }, 502);
  }
};
