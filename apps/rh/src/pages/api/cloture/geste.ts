import type { APIRoute } from 'astro';
import {
  direFaitCloture,
  direRefusCloture,
  faireGesteCloture,
  gesteClotureComplet,
  RefusServeur,
  repondre,
} from '@emela/shared/rh-data';
import type { CorpsCloture, LigneEnvoyee } from '@emela/shared/rh-data';

export const prerender = false;

const TEXTES = ['exercice', 'regularisation', 'lu', 'motif', 'ecriture'] as const;
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Une ligne proposée se garde ou se corrige ; une ligne ajoutée dit son compte et son sens. */
const ligne = (l: any): LigneEnvoyee => {
  const commun = { amount: texte(l?.montant), reason: texte(l?.motif) };
  const cle = texte(l?.cle);
  return cle
    ? { key: cle, ...commun }
    : { label: texte(l?.nature), account: texte(l?.compte), side: texte(l?.sens), ...commun };
};

/** Régulariser la fin de l'exercice, expliquer une écriture d'AIB. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsCloture = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  if (Array.isArray(lu?.lignes)) corps.lignes = lu.lignes.map(ligne);
  const { geste } = lu ?? {};
  if (!gesteClotureComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    await faireGesteCloture(geste, corps);
    return repondre(direFaitCloture(geste));
  } catch (e) {
    const connu = e instanceof RefusServeur && e.status < 500;
    console.error('[api/cloture/geste]', geste, e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse');
    if (connu) return repondre(direRefusCloture(e), e.status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu. Rechargez la page : elle dit ce qui est fait.', recharger: true },
      502,
    );
  }
};
