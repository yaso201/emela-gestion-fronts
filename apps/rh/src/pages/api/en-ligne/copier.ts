import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { creerLien } from '@emela/shared/en-ligne';

export const prerender = false;

/** Un lien de paiement neuf, pour un étudiant ou un payeur. Il n'entre dans aucun journal. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [matricule, payeur] = ['matricule', 'payeur'].map((cle) =>
    typeof lu?.[cle] === 'string' ? lu[cle].trim() : '',
  );
  if (Boolean(matricule) === Boolean(payeur)) return repondre({ error: 'Il manque à qui sert ce lien.' }, 400);
  try {
    const { url, expires_on } = await creerLien({ matricule, payeur });
    return repondre({ url, jusqu: expires_on });
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 0;
    console.error('[api/en-ligne/copier]', status || 'sans réponse');
    if (e instanceof RefusServeur && status < 500)
      return repondre(
        { error: e.raison || 'Le serveur a refusé : aucun lien n’est fait.' },
        status === 403 ? 403 : 400,
      );
    return repondre({ error: 'Le serveur ne répond pas. Recommencez dans un instant.' }, 502);
  }
};
