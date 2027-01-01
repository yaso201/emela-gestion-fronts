import type { APIRoute } from 'astro';
import { recevoirPayeur } from '@emela/shared/en-ligne';

export const prerender = false;

export const POST: APIRoute = ({ request }) => recevoirPayeur('payer', request);
