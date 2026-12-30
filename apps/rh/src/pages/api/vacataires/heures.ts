import type { APIRoute } from 'astro';
import {
  direRefusVacataire,
  RefusServeur,
  repondre,
  saisirHeures,
  SANS_CONFIRMATION,
  seanceEnCause,
} from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** « 8h30 », « 8:30 » → « 08:30 ». Le reste part tel quel : le serveur nomme la séance et dit la forme attendue. */
const heure = (v: unknown): string => {
  const [, h, m] = /^(\d{1,2})\s*[h:]\s*(\d{2})?$/i.exec(texte(v)) ?? [];
  return h ? `${h.padStart(2, '0')}:${m ?? '00'}` : texte(v);
};

/** Un mois d'heures. Un refus nomme la séance : l'écran la montre, et garde la saisie. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [vacataire, annee, mois, etat] = [lu?.vacataire, lu?.annee, lu?.mois, lu?.etat].map(texte);
  const seances = (Array.isArray(lu?.seances) ? lu.seances : []).map((s: any) => ({
    ...(texte(s?.id) ? { id: texte(s.id) } : {}),
    session_date: texte(s?.jour),
    start_time: heure(s?.de),
    end_time: heure(s?.a),
    course_type: texte(s?.type),
    subject: texte(s?.matiere),
    department: texte(s?.filiere),
    shared: s?.commune === true ? 1 : 0,
  }));
  if (!vacataire || !annee || !mois || !seances.length)
    return repondre({ error: 'Choisissez un vacataire, et saisissez au moins une séance.' }, 400);
  try {
    const rendu = await saisirHeures({ vacataire, annee, mois, seances, etat, lu: texte(lu?.lu) });
    return repondre({ dit: 'Heures enregistrées : le responsable de la filière les certifie', etat: rendu.name });
  } catch (e) {
    console.error('[api/vacataires/heures]', e instanceof Error ? e.message : 'erreur inconnue');
    if (!(e instanceof RefusServeur) || e.status >= 500)
      return repondre({ error: `${SANS_CONFIRMATION} Notez d’abord ce que vous avez saisi.` }, 502);
    const refus = direRefusVacataire(e, 'saisir');
    if (e.type === 'TimestampMismatchError')
      refus.error = `${refus.error} Votre saisie est encore ici : notez-la avant de recharger.`;
    return repondre({ ...refus, seance: seanceEnCause(refus.error) }, e.status === 403 ? 403 : 400);
  }
};
