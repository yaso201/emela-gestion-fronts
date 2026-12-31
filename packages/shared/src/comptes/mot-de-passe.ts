/* ============================================================
   @emela/shared — Mot de passe oublié, pour les deux applications.
   ------------------------------------------------------------
   La réponse ne dit jamais si une adresse a un compte. La clé du lien
   arrive après un `#` : elle ne part qu'une fois, dans le corps de la
   demande, et n'entre dans aucun journal.
   ============================================================ */
import { exigerOk, RefusServeur, repondre } from '../erreurs';
import { authHeaders } from '../session';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';

async function appeler(methode: string, corps: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${ROOT}/api/method/benin_hr.api.accounts.${methode}`, {
    method: 'POST',
    // Sans session : ces deux portes sont celles d'une personne qui ne peut pas entrer.
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...authHeaders('') },
    body: JSON.stringify(corps),
  });
  await exigerOk(res, methode);
  return (await res.json()).message;
}

/** Le serveur peut-il envoyer un courriel ? `null` : il ne répond pas. */
export const courrielRegle = (): Promise<boolean | null> =>
  appeler('request_password_reset', {}).then(
    (r) => r?.ready === true,
    () => null,
  );

/** Le formulaire demande un lien ; la page ouverte par le lien pose le mot de passe. */
export async function recevoirMotDePasse(request: Request): Promise<Response> {
  const vers = (suite: string) => new Response(null, { status: 303, headers: { Location: `/mot-de-passe?${suite}` } });
  if (!(request.headers.get('Content-Type') ?? '').includes('application/json')) {
    const adresse = String((await request.formData()).get('usr') ?? '').trim();
    try {
      await appeler('request_password_reset', { user: adresse });
      return vers('demande=1');
    } catch (e) {
      console.error('[api/mot-de-passe]', e instanceof Error ? e.message : 'erreur inconnue');
      return vers('panne=1');
    }
  }
  const lu = await request.json().catch(() => null);
  if (typeof lu?.cle !== 'string' || typeof lu?.nouveau !== 'string' || !lu.cle || !lu.nouveau)
    return repondre({ error: 'Écrivez votre nouveau mot de passe, deux fois.' }, 400);
  try {
    await appeler('set_password', { key: lu.cle, new_password: lu.nouveau });
    return repondre({ fait: true });
  } catch (e) {
    console.error('[api/mot-de-passe]', e instanceof Error ? e.message : 'erreur inconnue');
    if (e instanceof RefusServeur && e.status < 500)
      return repondre({ error: e.raison || 'Le serveur a refusé ce mot de passe.' }, 400);
    return repondre(
      { error: 'Pas de réponse : le mot de passe a pu changer. Essayez de vous connecter avec le nouveau.' },
      502,
    );
  }
}
