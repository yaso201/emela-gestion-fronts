import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { direRefusTiroir, faireGesteTiroir, gesteTiroirComplet } from '@emela/shared/scolarite';
import type { CorpsTiroir } from '@emela/shared/scolarite';
import { servirFichier } from '../../../components/scolarite/fichier';

export const prerender = false;

const TEXTES = [
  'banque',
  'montant',
  'reference',
  'tiroir',
  'nature',
  'objet',
  'motif',
  'mouvement',
  'arrete',
  'lu',
] as const;
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Le retrait de banque et la boîte des menues dépenses. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsTiroir = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.piece = texte(lu?.piece?.contenu) || undefined;
  corps.montant = corps.montant?.replace(/\s/g, '');
  if (corps.montant && !/^\d{1,9}$/.test(corps.montant))
    return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  const { geste } = lu ?? {};
  if (geste === 'depenser_boite' && !corps.piece)
    return repondre({ error: 'Joignez le reçu : sans lui, la dépense ne se note pas.' }, 400);
  if (geste === 'recharger_boite' && !corps.tiroir && !(corps.banque && corps.reference))
    return repondre({ error: 'Choisissez une caisse ; ou le compte de banque, et le numéro du chèque.' }, 400);
  if (!gesteTiroirComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    return repondre(await faireGesteTiroir(geste, corps));
  } catch (e) {
    const connu = e instanceof RefusServeur && e.status < 500;
    console.error(
      '[api/scolarite/tiroir]',
      geste,
      e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse',
    );
    if (connu) return repondre(direRefusTiroir(e), e.status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu. Rechargez la page : elle dit ce qui est fait.', recharger: true },
      502,
    );
  }
};

/** Le reçu d'une menue dépense. */
export const GET: APIRoute = async ({ url, cookies, redirect }) =>
  cookies.get('sid')?.value
    ? servirFichier('university_finance.api.cash_moves.open_petty_receipt', url.searchParams.get('recu') ?? '', 'recu')
    : redirect('/connexion');
