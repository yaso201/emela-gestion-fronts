import type { APIRoute } from 'astro';
import { dateFr, getContratSuspendable, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

/** Les suspensions d'un contrat, prêtes à lire, et la version lue : elle repart avec toute écriture. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const contrat = url.searchParams.get('contrat');
  if (!contrat) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { modified, status, suspensions } = await getContratSuspendable(contrat);
    return repondre({
      version: modified,
      suspendu: status === 'Suspendu',
      suspendable: status === 'Actif' || status === 'Suspendu',
      periodes: suspensions.map((s, i) => ({
        ligne: s.name,
        dates: s.end_date
          ? `Du ${dateFr(s.start_date)} au ${dateFr(s.end_date)}`
          : `Depuis le ${dateFr(s.start_date)}, sans date de reprise`,
        paye: s.paid_percent ? `${s.paid_percent} % du salaire maintenu` : 'Aucun salaire pour ces jours',
        motif: s.reason,
        piece: s.decision
          ? `/api/contrats/piece?contrat=${encodeURIComponent(contrat)}&ligne=${encodeURIComponent(s.name)}`
          : '',
        reprend: !s.end_date || (status === 'Suspendu' && i === suspensions.length - 1),
      })),
    });
  } catch (e) {
    return repondreRefus(e, 'api/contrats/suspensions', 'Les suspensions n’ont pas pu être lues.');
  }
};
