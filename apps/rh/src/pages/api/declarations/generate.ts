import type { APIRoute } from 'astro';
import { generateDeclaration, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

const ALLOWED = new Set([
  'generate_cnss_declaration',
  'generate_its_declaration',
  'generate_vps_declaration',
  'generate_its_annual_recap',
  'generate_cnss_annual_recap',
  'generate_salary_register',
  'generate_nominative_declaration',
  'generate_its_vps_declaration',
]);

/** Génération d'une déclaration/état social (lecture ; le back gate DECLARATION_ROLES). */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Requête invalide.' }, 400);
  }
  if (!ALLOWED.has(body?.method)) return repondre({ error: 'Méthode de génération invalide.' }, 400);
  try {
    return repondre(await generateDeclaration(String(body.method), body.params || {}));
  } catch (e) {
    return repondreRefus(e, 'api/declarations/generate', 'L’état n’a pas été produit.');
  }
};
