import { authHeaders } from '@emela/shared/session';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  zip: 'application/zip',
};
const phrase = (texte: string, status: number): Response =>
  new Response(texte, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });

/** Un fichier que le serveur sert par une de ses fonctions, à qui a le droit de le lire. Le navigateur n'en donne que le numéro. */
export async function servirFichier(fonction: string | undefined, name: string, sorte: string): Promise<Response> {
  if (!fonction || !/^[\w.-]{4,140}$/.test(name)) return phrase('Ce fichier est introuvable.', 400);
  let res: Response;
  try {
    res = await fetch(`${ROOT}/api/method/${fonction}?${new URLSearchParams({ name })}`, { headers: authHeaders() });
  } catch {
    return phrase('Le serveur ne répond pas. Recommencez dans un instant.', 502);
  }
  if (!res.ok) {
    console.error('[fichier]', sorte, res.status);
    return res.status === 403
      ? phrase('Votre compte ne lit pas ce fichier.', 403)
      : phrase('Ce fichier est introuvable. Rechargez la page.', res.status < 500 ? 404 : 502);
  }
  const fin = /filename\*?=(?:UTF-8'')?"?[^";]*\.(\w{2,4})/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  const extension = fin?.toLowerCase() ?? '';
  if (!TYPES[extension]) return phrase('Ce fichier est d’une sorte inattendue.', 502);
  return new Response(res.body, {
    headers: {
      'Content-Type': TYPES[extension],
      'Content-Disposition': `attachment; filename="${sorte}-${name}.${extension}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
