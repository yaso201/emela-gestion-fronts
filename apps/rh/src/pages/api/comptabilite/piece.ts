import type { APIRoute } from 'astro';
import { RefusServeur } from '@emela/shared/rh-data';
import { ouvrirPiece } from '@emela/shared/comptabilite';

export const prerender = false;

const refus = (phrase: string, status: number): Response =>
  new Response(
    `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><title>Pièce</title><body style="font-family:sans-serif;margin:2rem"><p>${phrase}</p></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );

/** La pièce d'une dépense, ou d'une note de frais. Le serveur dit qui la lit. */
export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  if (!cookies.get('sid')?.value) return redirect('/connexion');
  const [depense, note, piece] = ['depense', 'note', 'piece'].map((cle) =>
    (url.searchParams.get(cle) ?? '').slice(0, 140),
  );
  if (!depense && !(note && piece)) return refus('Cette pièce est introuvable.', 400);
  try {
    return await (depense ? ouvrirPiece('depense', depense, piece) : ouvrirPiece('note', note, piece));
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 502;
    console.error('[api/comptabilite/piece]', status);
    if (status === 403) return refus('Votre compte n’a pas le droit d’ouvrir cette pièce.', 403);
    if (e instanceof RefusServeur && status === 404 && e.raison) return refus(e.raison, 404);
    return refus(
      status < 500
        ? 'Cette pièce est introuvable. Revenez à la liste.'
        : 'Le serveur ne répond pas. Rouvrez la pièce dans un instant.',
      status < 500 ? 404 : 502,
    );
  }
};
