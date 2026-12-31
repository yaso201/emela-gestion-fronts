import type { APIRoute } from 'astro';
import { repondre } from '@emela/shared/rh-data';
import { lireEtatReprise } from '@emela/shared/reprise';

export const prerender = false;

/** Où en est une reprise qui tourne. Un mot, rien de ce qu'elle porte. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    return repondre({ etat: await lireEtatReprise(url.searchParams.get('nom') ?? '') });
  } catch {
    return repondre({ error: 'Le serveur n’a pas répondu.' }, 502); // la page redemandera
  }
};
