import type { APIRoute } from 'astro';
import {
  direFaitReglage,
  direRefusReglage,
  faireGesteReglage,
  gesteReglageComplet,
  RefusServeur,
  repondre,
  repondreRefus,
  updatePayrollParameter,
} from '@emela/shared/rh-data';
import type { CorpsReglage } from '@emela/shared/rh-data';

export const prerender = false;

const TEXTES = ['reglage', 'valeur', 'depuis', 'source', 'demande', 'lu'] as const;

/** Les deux réglages de la fin d'exercice : demander, puis accorder ou refuser. Le serveur décide de tout. */
async function reglerADeux(lu: any): Promise<Response> {
  const corps: CorpsReglage = Object.fromEntries(
    TEXTES.map((cle) => [cle, typeof lu[cle] === 'string' && lu[cle].trim() ? lu[cle].trim() : undefined]),
  );
  if (!gesteReglageComplet(lu.geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    await faireGesteReglage(lu.geste, corps);
    return repondre(direFaitReglage(lu.geste));
  } catch (e) {
    console.error('[api/parametres]', lu.geste, e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse');
    if (e instanceof RefusServeur && e.status < 500) return repondre(direRefusReglage(e), e.status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu. Rechargez la page : elle dit ce qui est fait.', recharger: true },
      502,
    );
  }
}

/** Un taux, tracé ; ou un réglage de fin d'exercice, à deux. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Requête invalide.' }, 400);
  }
  if (body?.geste) return reglerADeux(body);
  if (!body?.parameter_key || body?.parameter_value == null) {
    return repondre({ error: 'Clé et valeur requises.' }, 400);
  }
  try {
    return repondre(await updatePayrollParameter(String(body.parameter_key), String(body.parameter_value)));
  } catch (e) {
    return repondreRefus(e, 'api/parametres', 'Le paramètre n’a pas été enregistré.');
  }
};
