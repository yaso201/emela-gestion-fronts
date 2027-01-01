import type { APIRoute } from 'astro';
import { createAcompte, repondre, repondreRefus } from '@emela/shared/data';

export const prerender = false;

/** Dépôt d'une demande d'acompte par le salarié connecté.
 *  Le navigateur POSTe ici ; le handler SSR (session scopée par le middleware)
 *  appelle le back avec le `sid` + jeton CSRF. L'`employee` est résolu serveur. */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  if (!body?.amount || !body?.request_date || !body?.repayment_month || !body?.repayment_year) {
    return repondre({ error: 'Montant, date, mois et année de remboursement sont requis.' }, 400);
  }
  try {
    const res = await createAcompte({
      amount: Number(body.amount),
      request_date: String(body.request_date),
      repayment_month: String(body.repayment_month),
      repayment_year: String(body.repayment_year),
      reason: body.reason ? String(body.reason) : undefined,
    });
    return repondre(res);
  } catch (e) {
    return repondreRefus(e, 'api/requests/acompte', 'La demande d’acompte n’a pas été enregistrée.');
  }
};
