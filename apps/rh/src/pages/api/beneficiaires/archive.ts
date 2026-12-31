import type { APIRoute } from 'astro';
import { repondre as json, repondreRefus, setBeneficiaireStatut } from '@emela/shared/rh-data';

export const prerender = false;

const STATUTS = new Set(['Actif', 'Archive']);

/** Archivage / réactivation d'un bénéficiaire externe = bascule du cycle de vie RH
 *  local `statut_beneficiaire` (Actif ⇄ Archive) via REST + CSRF. PAS de suppression
 *  (DocPerm delete=0 pour HR User) et PAS un statut d'accès (frontière O2, DEC-40).
 *  Le back reste l'autorité (DocPerm write). */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return json({ error: 'Non authentifié.' }, 401);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Requête invalide.' }, 400);
  }

  if (!body?.name) return json({ error: 'name est requis.' }, 400);
  if (!body?.modified) return json({ error: 'Requête invalide.' }, 400);
  if (!STATUTS.has(body?.statut_beneficiaire)) return json({ error: 'Statut invalide.' }, 400);

  try {
    await setBeneficiaireStatut(
      String(body.name),
      body.statut_beneficiaire as 'Actif' | 'Archive',
      String(body.modified),
    );
    return json({ dit: body.statut_beneficiaire === 'Archive' ? 'Fiche archivée' : 'Fiche réactivée' });
  } catch (e) {
    return repondreRefus(e, 'api/beneficiaires/archive', 'Le statut n’a pas été enregistré.');
  }
};
