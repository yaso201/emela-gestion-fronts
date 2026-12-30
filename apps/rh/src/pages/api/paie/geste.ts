import type { APIRoute } from 'astro';
import {
  direRefusPaie,
  estUnGeste,
  faireGeste,
  RefusServeur,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { Corps } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);

/** Un geste sur le mois de paie. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: Corps = {
    campagne: texte(lu?.campagne),
    annee: texte(lu?.annee),
    mois: texte(lu?.mois),
    motif: texte(lu?.motif) || undefined,
    empreinte: texte(lu?.empreinte) || undefined,
  };
  const complet = lu?.geste === 'open' ? corps.annee && corps.mois : corps.campagne;
  if (!estUnGeste(lu?.geste) || !complet) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    // La page se recharge : elle n'a besoin que du nouveau statut, jamais d'un montant.
    const { status } = await faireGeste(lu.geste, corps);
    return repondre({ statut: status });
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/paie/geste]', lu.geste, e.message, e.type);
      return repondre(direRefusPaie(e, lu.geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/paie/geste]', lu.geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
