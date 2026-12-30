import type { APIRoute } from 'astro';
import { changePassword, repondre, repondreRefus } from '@emela/shared/data';

export const prerender = false;

/** Changement du mot de passe par le salarié connecté.
 *  Les mots de passe n'existent que dans le corps du POST : jamais dans l'adresse,
 *  jamais dans le journal, jamais dans la réponse. Frappe vérifie l'ancien et la
 *  solidité du nouveau, puis ouvre une nouvelle session, reposée ici. */
export const POST: APIRoute = async ({ request, cookies }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return repondre({ error: 'Corps de requête invalide.' }, 400);
  }
  const ancien = typeof body?.old_password === 'string' ? body.old_password : '';
  const nouveau = typeof body?.new_password === 'string' ? body.new_password : '';
  if (!ancien || !nouveau) return repondre({ error: 'Saisissez le mot de passe actuel et le nouveau.' }, 400);
  if (ancien === nouveau) return repondre({ error: 'Le nouveau mot de passe est identique à l’actuel.' }, 400);
  try {
    const sid = await changePassword({ ancien, nouveau });
    // Pas de nouvelle session rendue : l'ancienne est fermée, il faut se reconnecter.
    if (!sid) {
      cookies.delete('sid', { path: '/' });
      return repondre({ reconnexion: true });
    }
    cookies.set('sid', sid, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: Boolean((import.meta as any).env?.PROD),
    });
    return repondre({ reconnexion: false });
  } catch (e) {
    return repondreRefus(e, 'api/compte/mot-de-passe', 'Le mot de passe n’a pas été changé.');
  }
};
