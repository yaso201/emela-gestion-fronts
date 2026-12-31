/* ============================================================
   @emela/shared — Ce que l'écran des absences dit aux personnes.
   ============================================================ */
import type { RefusServeur } from '../erreurs';
import type { Absence, AbsenceLue, JoursDuBulletin, MoisAbsence, SorteAbsence, VersementCnss } from './client/absences';
import type { RefusDit } from './paie-textes';
import { francs } from './paiement-textes';
import { direMois } from './retenues-textes';
import { jourFr } from './vacataires-textes';

export const SORTES_ABSENCE: Record<SorteAbsence, string> = {
  Maternite: 'Maternité',
  Maladie: 'Maladie',
  Accident: 'Accident du travail',
};
type Etat = { variant: string; label: string };
export function etatAbsence(a: Absence): Etat {
  if (a.status === 'Demande') return { variant: 'warning', label: 'À décider' };
  if (a.status === 'Refusee') return { variant: 'neutral', label: 'Refusée' };
  if (a.change_requested_by) return { variant: 'warning', label: 'Correction à décider' };
  if (a.owed && a.owed > 0) return { variant: 'info', label: 'La CNSS doit' };
  return a.status === 'Annulee' ? { variant: 'neutral', label: 'Annulée' } : { variant: 'success', label: 'Accordée' };
}
export const direDates = (a: { first_day: string; last_day: string }): string =>
  `du ${jourFr(a.first_day)} au ${jourFr(a.last_day)}`;
const part = (n: number): string => `${n.toLocaleString('fr-FR')} %`;
/** Qui paie ces jours, en une phrase. */
export function direParts(a: Absence): string {
  const reste = Math.max(0, Math.round((100 - a.employer_percent - a.cnss_percent) * 100) / 100);
  return `L’université paie ${part(a.employer_percent)}, la CNSS ${part(a.cnss_percent)}${
    reste ? `, et la personne perd ${part(reste)}` : ''
  }.`;
}
export const direAvance = (a: Absence): string =>
  !a.cnss_percent
    ? ''
    : !a.advance
      ? 'La CNSS verse sa part à la personne : elle ne passe pas par la paie.'
      : `L’université avance la part de la CNSS, sur le bulletin. ${
          a.advance_taxable ? 'L’avance est imposée' : 'L’avance n’est pas imposée'
        }, ${a.advance_social ? 'et soumise à la CNSS et au VPS' : 'et ni la CNSS ni le VPS ne la comptent'}.`;

export function direSuiteAbsence(a: AbsenceLue): string {
  if (a.status === 'Demande')
    return 'Rien ne change avant l’accord de la direction : la paie compte encore ces jours en entier.';
  if (a.status === 'Refusee') return 'La direction a refusé : ces jours se paient comme les autres.';
  if (a.status === 'Annulee')
    return 'Cette absence est annulée : ces jours se paient comme les autres. Un mois déjà émis se corrige par un rappel.';
  if (a.change_requested_by) return 'Une correction attend la direction. D’ici là, les dates tiennent.';
  return 'Les bulletins suivent ces dates. Ces jours ne prennent pas sur les congés.';
}
/** Ce que le bulletin dit à la personne : les trois montants, jamais la sorte d'absence. */
export const direJours = (j: JoursDuBulletin): string =>
  `${direDates(j)} : ces jours valent ${francs(j.value)}. L’université en paie ${francs(j.employer)}, la CNSS ${francs(j.cnss)}${
    j.lost ? `, et il vous manque ${francs(j.lost)}` : ''
  }.`.replace(/^d/, 'D');

/** Ce que la CNSS doit encore, et depuis quand. */
export const direDu = (a: Absence): string =>
  !a.advanced
    ? ''
    : a.owed! > 0
      ? `La CNSS doit encore ${francs(a.owed!)}${a.since ? `, depuis ${direMois(a.since)}` : ''}.`
      : a.owed! < 0
        ? `La CNSS a versé ${francs(-a.owed!)} de plus que l’avance.`
        : 'La CNSS ne doit plus rien.';

/** Ce qu'il reste à faire sur ce mois ; vide quand il est juste. `owed` : ce que la CNSS doit encore sur toute l'absence. */
export function direMoisAbsence(m: MoisAbsence, owed: number | null | undefined): string {
  const emis = m.slip_status && m.slip_status !== 'Preparation';
  return [
    m.paid_elsewhere
      ? 'Ce mois s’est payé avant ce système : son avance ne part pas d’ici.'
      : !m.slip_status && 'Pas encore payé.',
    m.slip_status === 'Preparation' && 'En préparation : générez de nouveau ce mois.',
    emis && !m.arrears && !m.arrears_reason && !m.advanced_too_much && 'Payé.',
    emis && m.arrears_reason ? `À vérifier à la main. ${m.arrears_reason}.` : '',
    m.by_hand !== undefined
      ? `${
          m.by_hand < 0
            ? `Des rappels ont déjà repris ${francs(-m.by_hand)} pour ce mois.`
            : m.by_hand > 0
              ? `Des rappels ont déjà versé ${francs(m.by_hand)} pour ce mois.`
              : 'Aucun rappel n’a encore rien repris pour ce mois.'
        } ${
          m.settled === 'Confirme'
            ? 'Il est réglé : l’avance de la CNSS passe au prochain bulletin.'
            : m.settled
              ? 'Une autre personne doit confirmer qu’il est réglé.'
              : 'L’avance de la CNSS attend que la paie le dise réglé.'
        }`
      : '',
    emis && m.arrears
      ? m.arrears > 0
        ? `Payé avec ${francs(m.arrears)} de moins : demandez ce rappel.`
        : `Payé avec ${francs(-m.arrears)} de trop : demandez d’abord leur reprise. L’avance de la CNSS passe ensuite.`
      : '',
    m.advanced_too_much
      ? `La CNSS ne remboursera pas ${francs(m.advanced_too_much)} de cette avance. La personne les a déjà : ils comptent dans ce que ce mois lui doit.${owed && owed > 0 ? ' Acceptez-les en écart, plus bas.' : ''}`
      : '',
  ]
    .filter(Boolean)
    .join(' ');
}
export const etatVersement = (v: VersementCnss): Etat =>
  v.cancelled_by
    ? { variant: 'neutral', label: v.confirmed_on ? 'Annulé' : 'Refusé' }
    : v.confirmed_on
      ? { variant: 'success', label: { Versement: 'Reçu', Ecart: 'Écart accepté', 'Mois regle': 'Confirmé' }[v.kind] }
      : { variant: 'warning', label: 'À confirmer' };
export const direVersement = (v: VersementCnss): string =>
  v.kind === 'Ecart'
    ? 'Écart que l’on ne réclame plus'
    : v.kind === 'Mois regle'
      ? `Paie réglée pour ${direMois(v.received_on)}`
      : `Versement du ${jourFr(v.received_on)}`;

export function direRefusAbsence(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  if (type === 'PermissionError' && (!raison || /^Votre (rôle|compte)/.test(raison)))
    return {
      type,
      error: /versement|ecart|mois/.test(geste)
        ? 'Ce geste revient à la paie, puis à la personne qui paie ou à la direction.'
        : /accorder|refuser/.test(geste)
          ? 'Ce geste revient à la direction.'
          : 'Ce geste revient aux ressources humaines.',
    };
  if (type === 'AbsenceChangedError')
    return {
      type,
      recharger: true,
      error: raison || 'Cette absence a changé depuis que vous l’avez lue. Rien n’est écrit.',
    };
  return { type, error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.` };
}
