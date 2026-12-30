import type { APIRoute } from 'astro';
import { decideFacture, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Approuver ou rejeter la facture d'un prestataire (DEC-38). Le serveur contrôle le rôle, et refuse sa propre facture. */
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null);
  if (!body?.name || typeof body.approve !== 'boolean') return repondre({ error: 'Requête invalide.' }, 400);
  try {
    await decideFacture(String(body.name), body.approve);
    return repondre({ dit: body.approve ? 'Facture validée : il reste à la transmettre' : 'Facture rejetée' });
  } catch (e) {
    return repondreRefus(e, 'api/factures/decision', 'La décision n’a pas été enregistrée.');
  }
};
