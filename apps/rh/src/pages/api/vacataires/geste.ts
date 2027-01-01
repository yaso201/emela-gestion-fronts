import type { APIRoute } from 'astro';
import {
  direAvis,
  direFaitVacataire,
  direRefusVacataire,
  faireGesteVacataire,
  gesteVacataireComplet,
  lirePiece,
  RefusServeur,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { CorpsVacataire } from '@emela/shared/rh-data';

export const prerender = false;

const TEXTES = [
  'etat', 'lu', 'motif', 'note', 'piece_nom', 'sorte', 'numero', 'code', 'date', 'montant', 'personne', 'nature', 'grade',
  'tarif', 'nom', 'type', 'filiere', 'compte', 'debut', 'fin', 'reference', 'annee', 'mois',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un geste sur les heures, les notes, les comptes ou les réglages. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const { piece_nom, ...textes } = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  const corps: CorpsVacataire = { ...textes, piece: piece_nom };
  // « 134 500 » : le serveur y lirait autre chose. On ôte les espaces, on refuse le reste.
  for (const cle of ['montant', 'tarif'] as const) {
    corps[cle] = corps[cle]?.replace(/\s/g, '');
    if (corps[cle] && !/^\d{1,9}$/.test(corps[cle]))
      return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  }
  if (lu?.geste === 'deposer') {
    if (!lu.piece?.contenu) return repondre({ error: 'Choisissez le fichier de cette pièce. Rien n’est parti.' }, 400);
    const recue = lirePiece(lu.piece);
    if ('refus' in recue) return repondre({ error: recue.refus }, 400);
    corps.contenu = String(lu.piece.contenu);
  }
  if (!gesteVacataireComplet(lu?.geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    const rep = await faireGesteVacataire(lu.geste, corps);
    return repondre({ dit: direFaitVacataire(lu.geste), suite: direAvis(rep) });
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/vacataires/geste]', lu.geste, e.message, e.type);
      return repondre(direRefusVacataire(e, lu.geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/vacataires/geste]', lu.geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
