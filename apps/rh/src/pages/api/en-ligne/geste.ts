import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { direFaitEnLigne, faireGesteEnLigne, gesteEnLigneComplet } from '@emela/shared/en-ligne';
import type { CorpsEnLigne } from '@emela/shared/en-ligne';

export const prerender = false;

const TEXTES = [
  'paiement', 'frais', 'motif', 'ligne', 'reference', 'jour', 'montant', 'virement', 'issue', 'matricule',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un geste de la finance sur le paiement en ligne. Le serveur décide de tout. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = texte(lu?.geste);
  const corps: CorpsEnLigne = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.paiements = Array.isArray(lu?.paiements) ? lu.paiements.map(texte).filter(Boolean) : undefined;
  corps.montant = corps.montant?.replace(/\s/g, '');
  if (corps.montant && !/^\d{1,10}$/.test(corps.montant))
    return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  if (!gesteEnLigneComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    return repondre(direFaitEnLigne(geste, await faireGesteEnLigne(geste, corps)));
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 0;
    // Le journal ne reçoit que le geste et le code : ni nom, ni montant.
    console.error('[api/en-ligne/geste]', geste, status || 'sans réponse');
    if (e instanceof RefusServeur && status < 500)
      return repondre({ error: e.raison || 'Le serveur a refusé. Rien n’est enregistré.' }, status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu : le geste a pu passer. Rechargez la page pour le voir.', recharger: true },
      502,
    );
  }
};
