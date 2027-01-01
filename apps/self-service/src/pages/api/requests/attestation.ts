import type { APIRoute } from 'astro';
import { createAttestation, repondre, repondreRefus } from '@emela/shared/data';

export const prerender = false;

const TYPES = new Set(['Travail', 'Assiduite', 'Mission enseignement']);

/** Demande d'attestation par le salarié connecté (employee résolu serveur). */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  if (!TYPES.has(body?.attestation_type)) {
    return repondre({ error: "Type d'attestation invalide." }, 400);
  }
  try {
    const res = await createAttestation({
      attestation_type: String(body.attestation_type),
      reason: body.reason ? String(body.reason) : undefined,
    });
    return repondre(res);
  } catch (e) {
    return repondreRefus(e, 'api/requests/attestation', 'La demande d’attestation n’a pas été enregistrée.');
  }
};
