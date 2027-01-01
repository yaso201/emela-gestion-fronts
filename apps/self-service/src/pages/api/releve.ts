import type { APIRoute } from 'astro';
import { authHeaders } from '@emela/shared/session';

export const prerender = false;

const BASE = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const RELEVE = 'benin_hr.api.annual_statement.get_my_annual_statement';
const refus = (error: string, status: number): Response =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

/** Son relevé de l'année, en PDF. Le serveur ne rend que le sien : on n'envoie aucun nom. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return refus('Votre session est finie : reconnectez-vous.', 401);
  const year = url.searchParams.get('annee') ?? '';
  if (!/^\d{4}$/.test(year)) return refus('Choisissez une année.', 400);
  try {
    const res = await fetch(`${BASE}/api/method/${RELEVE}?${new URLSearchParams({ year, output_format: 'pdf' })}`, {
      headers: { Accept: 'application/json', ...authHeaders() },
    });
    if (!res.ok) {
      console.error('[api/releve]', res.status);
      return res.status < 500
        ? refus(`Aucun relevé pour ${year}. S’il devrait y en avoir un, demandez à la paie.`, 404)
        : refus('Le serveur n’a pas rendu ce relevé. Réessayez dans un instant.', 502);
    }
    const { content } = (await res.json()).message as { content: string };
    return new Response(
      Uint8Array.from(atob(content), (c) => c.charCodeAt(0)),
      {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="releve-${year}.pdf"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch {
    return refus('Le serveur ne répond pas. Réessayez dans un instant.', 502);
  }
};
