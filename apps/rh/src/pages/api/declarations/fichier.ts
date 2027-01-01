import type { APIRoute } from 'astro';
import { FICHIERS } from '@emela/shared/rh-data';
import { servirFichier } from '../../../components/scolarite/fichier';

export const prerender = false;

/** Une quittance, ou l'archive d'un mois. */
export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  if (!cookies.get('sid')?.value) return redirect('/connexion');
  const quoi = url.searchParams.get('quoi') ?? '';
  const fonction = Object.hasOwn(FICHIERS, quoi) ? FICHIERS[quoi] : undefined;
  return servirFichier(fonction, url.searchParams.get('nom') ?? '', quoi);
};
