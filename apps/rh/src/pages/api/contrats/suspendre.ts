import type { APIRoute } from 'astro';
import {
  dateFr,
  deposerPiece,
  ecrireSuspensions,
  getContratSuspendable,
  lirePiece,
  moisDejaValides,
  nomDuMois,
  rattacherPiece,
  RefusServeur,
  repondre,
  repondreRefus,
  retirerPiece,
  SANS_CONFIRMATION,
  voitTousLesMois,
} from '@emela/shared/rh-data';
import type { PieceDeposee, Suspension } from '@emela/shared/rh-data';
import { jourCourant } from '../../../components/paiement/jour';

export const prerender = false;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHAMPS = ['geste', 'contrat', 'version', 'ligne', 'debut', 'fin', 'motif', 'part'] as const;
const CHANGE =
  'Quelqu’un a modifié ce contrat pendant que vous le lisiez. Rien n’a été écrit. Rechargez la page, puis relisez.';

/** Un mois validé ne se recalcule pas : ce que ces jours y changent se règle par un rappel. */
async function direMoisPayes(du: string, au: string | null): Promise<string | undefined> {
  const siUnMois = 'Si ces jours touchent un mois déjà validé, la paie ou le responsable RH demande un rappel.';
  let mois: string[];
  try {
    mois = (await moisDejaValides(du, au)).map(nomDuMois);
  } catch {
    return `L’écran n’a pas pu vérifier les mois déjà validés. ${siUnMois}`;
  }
  // Un mois passé que ce compte ne voit pas ne se dit pas « rien à faire ».
  const incomplet = du.slice(0, 7) < jourCourant().slice(0, 7) && !(await voitTousLesMois());
  if (!mois.length) return incomplet ? `Votre compte ne voit pas tous les mois. ${siUnMois}` : undefined;
  const liste = new Intl.ListFormat('fr').format(mois);
  const phrase = liste.charAt(0).toUpperCase() + liste.slice(1);
  return mois.length > 1
    ? `${phrase} sont déjà validés : la paie ne les refera pas. Pour chacun, la paie ou le responsable RH demande un rappel.`
    : `${phrase} est déjà validé : la paie ne le refera pas. La paie ou le responsable RH demande un rappel pour ce mois.`;
}
const lendemain = (jour: string): string =>
  new Date(Date.parse(`${jour}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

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
  let deposee: PieceDeposee | null = null;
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
      deposee = piece ? await deposerPiece(piece, `decision-suspension-${c.debut}`) : null;
      periodes = [
        ...periodes,
        {
          start_date: c.debut,
          end_date: c.fin || null,
          reason: c.motif,
          paid_percent: Number(part),
          decision: deposee?.file_url ?? null,
        },
      ];
    }
    ecrit = true;
    await ecrireSuspensions({ ...actuel, status }, periodes);
    // Les jours dont la paie change : ceux de la période, ou, pour une reprise, ceux d'après le dernier jour donné.
    const [du, au] =
      c.geste === 'suspendre'
        ? [c.debut, c.fin || null]
        : c.geste === 'retirer'
          ? [visee!.start_date, visee!.end_date]
          : visee!.end_date && visee!.end_date < c.fin
            ? [lendemain(visee!.end_date), c.fin]
            : [lendemain(c.fin), visee!.end_date];
    const suites = [au && au < du ? undefined : await direMoisPayes(du, au)];
    if (deposee)
      await rattacherPiece(deposee, 'Localized Contract', c.contrat).catch(() =>
        suites.unshift(
          'La suspension est écrite, mais vous seul pouvez lire la décision : joignez-la au contrat, au bureau.',
        ),
      );
    return repondre({
      suite: suites.filter(Boolean).join(' ') || undefined,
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
    // Sans réponse, la suspension est peut-être écrite, avec sa décision : on ne la retire que sur un refus.
    if (e instanceof RefusServeur && e.status < 500) await retirerPiece(deposee);
    if (e instanceof RefusServeur && e.type === 'TimestampMismatchError')
      return repondre({ error: CHANGE, recharger: true }, 409);
    if (ecrit && (!(e instanceof RefusServeur) || e.status >= 500)) {
      console.error('[api/contrats/suspendre]', c.geste, e instanceof Error ? e.message : 'erreur inconnue');
      return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
    }
    return repondreRefus(e, 'api/contrats/suspendre', 'La suspension n’a pas été enregistrée.');
  }
};
