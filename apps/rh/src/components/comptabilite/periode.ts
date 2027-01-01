/* La période que l'on lit : un exercice, et deux dates dedans. */
import type { Exercice } from '@emela/shared/comptabilite';
import { jourCourant } from '../paiement/jour';

const JOUR = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export type Periode = { exercice: Exercice; du: string; au: string; hors: boolean };

/** L'exercice demandé, sinon celui des dates, sinon celui d'aujourd'hui. Une date d'un autre exercice ne vaut pas : `hors` le dit. */
export function lirePeriode(url: URL, exercices: Exercice[]): Periode | null {
  const lu = (nom: string) => (JOUR.test(url.searchParams.get(nom) ?? '') ? url.searchParams.get(nom)! : '');
  const [du, au] = [lu('du'), lu('au')];
  const dedans = (jour: string, e: Exercice) => Boolean(jour) && e.start <= jour && jour <= e.end;
  const aujourdhui = jourCourant();
  const exercice =
    exercices.find((e) => e.name === url.searchParams.get('exercice')) ??
    exercices.find((e) => dedans(au, e)) ??
    exercices.find((e) => dedans(aujourdhui, e)) ??
    exercices[0];
  if (!exercice) return null;
  // Un autre exercice choisi dans la liste : les dates de l'ancien ne sont pas une faute, il prend les siennes.
  const change = url.searchParams.has('avant') && url.searchParams.get('avant') !== exercice.name;
  const fin = dedans(aujourdhui, exercice) ? aujourdhui : exercice.end;
  return {
    exercice,
    du: dedans(du, exercice) ? du : exercice.start,
    au: dedans(au, exercice) ? au : fin,
    hors: !change && [du, au].some((jour) => jour && !dedans(jour, exercice)),
  };
}
