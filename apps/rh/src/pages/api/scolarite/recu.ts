import type { APIRoute } from 'astro';
import { RefusServeur } from '@emela/shared/rh-data';
import { lireRecu } from '@emela/shared/scolarite';

export const prerender = false;

const page = (corps: string, status: number, politique: string): Response =>
  new Response(corps, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; ${politique} base-uri 'none'; frame-ancestors 'none'`,
    },
  });
const refus = (phrase: string, status: number): Response =>
  page(
    `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><title>Reçu</title><body style="font-family:sans-serif;margin:2rem"><p>${phrase}</p></body></html>`,
    status,
    '',
  );

/** Le reçu tel que le serveur l'écrit, prêt à imprimer. Il ne charge rien, et ne lance que l'impression. */
export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  if (!cookies.get('sid')?.value) return redirect('/connexion');
  const versement = url.searchParams.get('versement') ?? '';
  if (!/^[\w-]{4,60}$/.test(versement)) return refus('Ce reçu est introuvable.', 400);
  try {
    const { html } = await lireRecu(versement);
    const cle = crypto.randomUUID();
    return page(
      html.replace(
        /<\/body>\s*<\/html>\s*$/i,
        `<script nonce="${cle}">addEventListener('load', () => print());</script></body></html>`,
      ),
      200,
      `script-src 'nonce-${cle}';`,
    );
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 502;
    console.error('[api/scolarite/recu]', status);
    if (status === 403) return refus('Votre compte n’a pas le droit de lire ce reçu.', 403);
    return refus(
      status < 500
        ? 'Ce reçu est introuvable. Revenez au compte de l’étudiant.'
        : 'Le serveur ne répond pas. Le versement n’a pas bougé : rouvrez le reçu dans un instant.',
      status < 500 ? 404 : 502,
    );
  }
};
