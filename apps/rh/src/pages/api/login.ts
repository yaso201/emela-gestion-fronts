import type { APIRoute } from 'astro';
import { ATTENTE, DUREE_ATTENTE, frappeLogout, seConnecter } from '@emela/shared/session';

export const prerender = false;

const temoin = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: Boolean((import.meta as any).env?.PROD), // https en prod, http en local
} as const;

/** POST /api/login (usr, pwd ; puis code, pour un rôle à deux facteurs) : pose le cookie `sid`, redirige. */
export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  // Sur un poste partagé, la session de la personne d'avant se ferme ici : la seconde étape abandonnée la laisserait ouverte.
  const avant = cookies.get('sid')?.value;
  if (avant) {
    await frappeLogout(avant);
    cookies.delete('sid', { path: '/' });
  }
  const { vers, sid, attente } = await seConnecter(await request.formData(), cookies.get(ATTENTE)?.value);
  if (attente) cookies.set(ATTENTE, attente, { ...temoin, maxAge: DUREE_ATTENTE });
  else cookies.delete(ATTENTE, { path: '/' });
  if (sid) cookies.set('sid', sid, temoin);
  return redirect(vers);
};
