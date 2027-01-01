import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import {
  deposerClasseur,
  direFaitReprise,
  faireGesteReprise,
  gesteRepriseComplet,
  lireClasseur,
} from '@emela/shared/reprise';
import type { CorpsReprise } from '@emela/shared/reprise';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un geste de la reprise. Le serveur décide de tout ; le classeur ne fait que passer. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = texte(lu?.geste);
  const corps: CorpsReprise = { fiche: texte(lu?.fiche) || undefined, empreinte: texte(lu?.empreinte) || undefined };
  try {
    if (geste === 'deposer') {
      const classeur = lireClasseur(lu?.piece);
      if ('refus' in classeur) return repondre({ error: classeur.refus }, 400);
      const fiche = await deposerClasseur(classeur.octets, corps.fiche);
      return repondre({ dit: 'Classeur reçu. Il se lit.', ecriture: fiche });
    }
    if (!gesteRepriseComplet(geste, corps))
      return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
    return repondre(direFaitReprise(geste, await faireGesteReprise(geste, corps)));
  } catch (e) {
    const status = e instanceof RefusServeur ? e.status : 0;
    // Le journal ne reçoit que le geste et le code : un classeur porte des noms et des salaires.
    console.error('[api/reprise/geste]', geste, status || 'sans réponse');
    if (e instanceof RefusServeur && status < 500)
      return repondre({ error: e.raison || 'Le serveur a refusé. Rien n’est enregistré.' }, status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu : le geste a pu passer. Rechargez la page pour le voir.', recharger: true },
      502,
    );
  }
};
