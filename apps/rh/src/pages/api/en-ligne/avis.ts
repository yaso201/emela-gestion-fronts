import type { APIRoute } from 'astro';
import { transmettreAvis } from '@emela/shared/en-ligne';

export const prerender = false;

/** Ici arrive le prestataire de paiement. Le bureau de Frappe, lui, n'est pas ouvert au monde. */
export const POST: APIRoute = ({ request }) => transmettreAvis(request);
