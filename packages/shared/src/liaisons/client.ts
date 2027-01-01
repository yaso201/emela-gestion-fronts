/* ============================================================
   @emela/shared — Les liaisons avec le campus et l'admission (MANDAT-G26).
   ------------------------------------------------------------
   Rien ne se calcule ici : ce qui s'affiche est ce que le serveur rend.
   ============================================================ */
import { method, writeMethod } from '../rh/client/frappe';

const API = 'benin_hr.api.liaisons';

export type Cote = 'campus' | 'admission';
/** Quand il est venu pour la dernière fois ; vide : jamais. */
export type Venue = { last_on: string | null; silent_days: number | null };
export type Refuse = {
  name: string;
  side: Cote;
  way: 'recu' | 'envoye';
  what: string;
  subject: string | null;
  who: string | null;
  about: string | null;
  since: string;
  last_on?: string;
  cause: string | null;
  times: number;
  can_replay: boolean;
  can_close: boolean;
  /** Refusé à la porte : le même dossier, passé depuis, fait-il partir la ligne ? */
  is_watched?: boolean;
};
export type Arrive = {
  side: Cote;
  what: string;
  on: string;
  subject: string | null;
  who: string | null;
  about: string | null;
  /** Vide pour qui ne lit pas les montants. */
  amount: number | null;
  state: 'facture' | 'deja' | 'pose' | 'recu' | 'annule';
  student_id?: string | null;
};
export type Liaisons = {
  sides: ({ side: Cote; doors: ({ key: string } & Venue)[] } & Venue)[];
  sends: ({ key: string; refused: number } & Venue)[];
  refused: Refuse[];
  refused_count: number;
  received: Arrive[];
  is_connected: boolean;
  /** Le site nomme le compte du campus : sans lui, aucune heure de vacataire n'entre. */
  has_campus_account?: boolean;
  /** Au-delà de ce nombre de jours sans rien, on le signale. */
  silent_after: number;
  /** Les années du campus. Vide pour qui n'y peut rien. */
  years: ({ missing: AnneeManquante[]; is_set: boolean } & Venue) | null;
  /** Posés ici, et que le campus, qui parle maintenant, n'a pas envoyés. */
  strangers: { program: string; program_name: string }[];
};
/** Une année dont on se sert ici, et que le campus n'a pas envoyée en entier. */
export type AnneeManquante = { year: string; students: number; missing: 'dates' | 'semestres' };

export const lireLiaisons = (): Promise<Liaisons> => method<Liaisons>(`${API}.read_liaisons`);

export type CorpsLiaison = { ligne?: string; niveau?: string; motif?: string };
type Rendu = { ok?: boolean; cause?: string | null; is_queued?: boolean; is_held?: boolean };
const GESTES: Record<string, { exige: (keyof CorpsLiaison)[]; faire: (c: CorpsLiaison) => Promise<Rendu> }> = {
  rejouer: {
    exige: ['ligne'],
    faire: (c) => writeMethod(`${API}.replay`, { name: c.ligne, ...(c.niveau ? { academic_level: c.niveau } : {}) }),
  },
  classer: {
    exige: ['ligne', 'motif'],
    faire: (c) => writeMethod(`${API}.close_refusal`, { name: c.ligne, reason: c.motif }),
  },
};
export const gesteLiaisonComplet = (geste: string, corps: CorpsLiaison): boolean =>
  Object.hasOwn(GESTES, geste) && GESTES[geste].exige.every((cle) => Boolean(corps[cle]));
export const faireGesteLiaison = (geste: string, corps: CorpsLiaison): Promise<Rendu> => GESTES[geste].faire(corps);

/** Ce qu'on dit après : un rejeu refusé de nouveau n'est pas une réussite. */
export function direFaitLiaison(geste: string, rendu: Rendu): { dit: string } | { error: string } {
  if (geste === 'classer') return { dit: 'Classé, avec votre nom et votre motif.' };
  if (rendu.is_held)
    return {
      error: 'Ce compte vient de l’ancien suivi : il s’annonce au campus depuis la page « Reprise », une fois relu.',
    };
  if (rendu.is_queued) return { dit: 'Redemandé au campus. Sa réponse paraît ici dans la minute.' };
  if (rendu.ok) return { dit: 'C’est passé : la ligne est réglée.' };
  return { error: `Refusé de nouveau. ${rendu.cause || 'Aucune raison donnée.'}` };
}
