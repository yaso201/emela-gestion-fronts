import type { APIRoute } from 'astro';
import { recevoirMotDePasse } from '../../../../../packages/shared/src/comptes/mot-de-passe';

export const prerender = false;

/** Ouverte à tous : demander un lien, ou choisir son mot de passe avec celui qu'on a reçu. */
export const POST: APIRoute = ({ request }) => recevoirMotDePasse(request);
