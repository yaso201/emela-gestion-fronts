import type { APIRoute } from 'astro';
import {
  dateFr,
  deposerPiece,
  ecrireSuspensions,
  getContratSuspendable,
  lirePiece,
  RefusServeur,
  repondre,
  repondreRefus,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { Suspension } from '@emela/shared/rh-data';
import { jourCourant } from '../../../components/paiement/jour';

export const prerender = false;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHAMPS = ['geste', 'contrat', 'version', 'ligne', 'debut', 'fin', 'motif', 'part'] as const;
const CHANGE =
  'Quelqu’un a modifié ce contrat pendant que vous le lisiez. Rien n’a été écrit. Rechargez la page, puis relisez.';

/** Suspend un contrat, le reprend, ou retire une période saisie par erreur. Les règles sont celles du serveur. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const c = Object.fromEntries(CHAMPS.map((n) => [n, typeof lu?.[n] === 'string' ? lu[n].trim() : ''])) as Record<
    (typeof CHAMPS)[number],
    string
  >;
  const refuser = (error: string) => repondre({ error }, 400);
  if (!['suspendre', 'reprendre', 'retirer'].includes(c.geste) || !c.contrat || !c.version)
    return refuser('Requête invalide.');
  if (c.geste !== 'suspendre' && !c.ligne) return refuser('Requête invalide.');
  if (c.geste === 'suspendre' && !DATE.test(c.debut)) return refuser('Indiquez le premier jour suspendu.');
  if (c.geste === 'reprendre' && !DATE.test(c.fin)) return refuser('Indiquez le dernier jour suspendu.');
  if (c.fin && !DATE.test(c.fin)) return refuser('Le dernier jour suspendu est invalide.');
  if (c.geste === 'suspendre' && !c.motif) return refuser('Écrivez le motif de la suspension.');
  const part = c.part.replace(',', '.') || '0';
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(part) || Number(part) > 100)
    return refuser('La part maintenue va de 0 à 100, par exemple 50.');
  const piece = lu?.piece ? lirePiece(lu.piece) : null;
  if (piece && 'refus' in piece) return refuser(piece.refus);
  // Dit avant de déposer quoi que ce soit ; le serveur le redit de toute façon.
  if (c.geste === 'suspendre' && Number(part) > 0 && !piece)
    return refuser('Payer une part pendant la suspension demande une décision écrite : joignez-la.');

  let ecrit = false;
  try {
    const actuel = await getContratSuspendable(c.contrat);
    const visee = actuel.suspensions.find((s) => s.name === c.ligne);
    if (actuel.modified !== c.version || (c.ligne && !visee)) return repondre({ error: CHANGE, recharger: true }, 409);

    let periodes: Partial<Suspension>[] = actuel.suspensions;
    let status = actuel.status;
    if (c.geste === 'retirer') periodes = periodes.filter((s) => s !== visee);
    else if (c.geste === 'reprendre') {
      periodes = periodes.map((s) => (s === visee ? { ...s, end_date: c.fin } : s));
      if (status === 'Suspendu') status = 'Actif';
    } else {
      const jour = jourCourant();
      // Une suspension qui court, ou sans fin, suspend le contrat ; passée ou à venir et datée, la paie la compte seule.
      if (status === 'Actif' && (!c.fin || (c.debut <= jour && c.fin >= jour))) status = 'Suspendu';
      periodes = [
        ...periodes,
        {
          start_date: c.debut,
          end_date: c.fin || null,
          reason: c.motif,
          paid_percent: Number(part),
          decision: piece
            ? await deposerPiece(piece, `decision-suspension-${c.debut}`, {
                doctype: 'Localized Contract',
                name: c.contrat,
              })
            : null,
        },
      ];
    }
    ecrit = true;
    await ecrireSuspensions({ ...actuel, status }, periodes);
    return repondre({
      dit:
        c.geste === 'reprendre'
          ? `Dernier jour suspendu : ${dateFr(c.fin)}`
          : c.geste === 'retirer'
            ? 'Suspension retirée'
            : status === 'Suspendu'
              ? 'Suspension enregistrée : le contrat est suspendu'
              : 'Suspension enregistrée',
    });
  } catch (e) {
    if (e instanceof RefusServeur && e.type === 'TimestampMismatchError')
      return repondre({ error: CHANGE, recharger: true }, 409);
    if (ecrit && (!(e instanceof RefusServeur) || e.status >= 500)) {
      console.error('[api/contrats/suspendre]', c.geste, e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
    }
    return repondreRefus(e, 'api/contrats/suspendre', 'La suspension n’a pas été enregistrée.');
  }
};
