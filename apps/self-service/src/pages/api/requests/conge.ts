import type { APIRoute } from 'astro';
import { createLeaveRequest, repondre, repondreRefus } from '@emela/shared/data';

export const prerender = false;

/** Dépôt d'une demande de congé par le salarié connecté (employee résolu serveur). */
export const POST: APIRoute = async ({ request }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  if (!body?.leave_type || !body?.from_date || !body?.to_date) {
    return repondre({ error: 'Type de congé et dates sont requis.' }, 400);
  }
  try {
    const res = await createLeaveRequest({
      leave_type: String(body.leave_type),
      from_date: String(body.from_date),
      to_date: String(body.to_date),
      reason: body.reason ? String(body.reason) : undefined,
    });
    return repondre(res);
  } catch (e) {
    return repondreRefus(e, 'api/requests/conge', 'La demande de congé n’a pas été enregistrée.');
  }
};
