import type { APIRoute } from 'astro';
import { repondre, repondreRefus, transmettreFacture } from '@emela/shared/rh-data';

export const prerender = false;

/** Transmettre une facture à la comptabilité (DEC-38) : un brouillon, que la finance valide. */
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null);
  if (!body?.name) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const rep = await transmettreFacture(String(body.name));
    if (!rep.ok)
      return repondre(
        { error: rep.reason || 'La comptabilité n’a pas pris la facture : elle reste à transmettre.' },
        400,
      );
    return repondre({
      dit: `Transmise à la comptabilité${rep.purchase_invoice ? ` : facture ${rep.purchase_invoice}, en brouillon` : ''}`,
    });
  } catch (e) {
    return repondreRefus(e, 'api/factures/transmission', 'La facture n’a pas été transmise.');
  }
};
