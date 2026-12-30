import type { APIRoute } from 'astro';
import { repondre } from '@emela/shared/rh-data';
import { authHeaders } from '@emela/shared/session';

export const prerender = false;

const BASE = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const METHODE = 'benin_hr.hr_localization.doctype.payroll_slip.payroll_slip.download_payslip_pdf';

/** Le PDF d'un bulletin, pour la paie. Le serveur contrôle le droit. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const id = url.searchParams.get('id');
  if (!id) return repondre({ error: 'Bulletin requis.' }, 400);
  try {
    const res = await fetch(`${BASE}/api/method/${METHODE}?payroll_slip=${encodeURIComponent(id)}`, {
      headers: { ...authHeaders(), Accept: 'application/pdf' },
    });
    if (res.status === 403) return repondre({ error: 'Votre compte n’a pas le droit de lire ce bulletin.' }, 403);
    if (!res.ok || !(res.headers.get('Content-Type') ?? '').includes('pdf'))
      return repondre({ error: 'Ce bulletin est indisponible.' }, 404);
    return new Response(await res.arrayBuffer(), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="bulletin-${id.replace(/[^\w-]/g, '_')}.pdf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    console.error('[api/paie/bulletin-pdf] pas de réponse');
    return repondre({ error: 'Le serveur ne répond pas.' }, 502);
  }
};
