import type { APIRoute } from 'astro';
import { decideAttestation, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Délivrance/refus d'une attestation (rôle et seconde personne : au serveur). */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  if (!body?.name || typeof body.approve !== 'boolean') {
    return repondre({ error: 'name et approve (booléen) sont requis.' }, 400);
  }
  try {
    return repondre(await decideAttestation(String(body.name), body.approve));
  } catch (e) {
    return repondreRefus(e, 'api/validations/attestation', 'La décision n’a pas été enregistrée.');
  }
};
