import type { APIRoute } from 'astro';
import { dateFr, getContratSuspendable, piecesDuContrat, repondre, repondreRefus } from '@emela/shared/rh-data';
import { jourCourant } from '../../../components/paiement/jour';

export const prerender = false;

/** Les suspensions d'un contrat, prêtes à lire, et la version lue : elle repart avec toute écriture. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const contrat = url.searchParams.get('contrat');
  if (!contrat) return repondre({ error: 'Requête invalide.' }, 400);
  try {
    const { modified, status, suspensions } = await getContratSuspendable(contrat);
    const jointes = suspensions.some((s) => s.decision) ? await piecesDuContrat(contrat) : [];
    // On reprend la suspension qui court ; une autre, prévue plus tard, reste comme elle est.
    const jour = jourCourant();
    const enCours = suspensions.findLast((s) => s.start_date <= jour) ?? suspensions.at(-1);
    return repondre({
      version: modified,
      suspendu: status === 'Suspendu',
      suspendable: status === 'Actif' || status === 'Suspendu',
      periodes: suspensions.map((s) => ({
        ligne: s.name,
        debut: s.start_date,
        fin: s.end_date ?? '',
        part: s.paid_percent ? String(s.paid_percent) : '',
        dates: s.end_date
          ? `Du ${dateFr(s.start_date)} au ${dateFr(s.end_date)}`
          : `Depuis le ${dateFr(s.start_date)}, sans date de reprise`,
        paye: s.paid_percent ? `${s.paid_percent} % du salaire maintenu` : 'Aucun salaire pour ces jours',
        motif: s.reason,
        piece: s.decision
          ? `/api/contrats/piece?contrat=${encodeURIComponent(contrat)}&ligne=${encodeURIComponent(s.name)}`
          : '',
        // Une réponse perdue après l'écriture laisse la décision jointe à rien : seule la personne qui l'a déposée la lit.
        sansPiece: Boolean(s.decision) && !jointes.includes(s.decision!),
        reprend: !s.end_date || (status === 'Suspendu' && s === enCours && s.end_date <= jour),
      })),
    });
  } catch (e) {
    return repondreRefus(e, 'api/contrats/suspensions', 'Les suspensions n’ont pas pu être lues.');
  }
};
