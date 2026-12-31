/* ============================================================
   @emela/shared — De quel tiroir sort l'argent (MANDAT-G20, L5 bis).
   Des espèces remises sortent de la caisse d'une personne, et elles y sont comptées le soir : on dit laquelle.
   ============================================================ */
import { method } from './frappe';

export type TiroirCaisse = {
  cashier: string;
  name: string;
  content: number;
  /** Close pour aujourd'hui : plus rien n'y entre ni n'en sort. */
  closed: boolean;
  is_mine: boolean;
};
/** Les caisses de la finance, aujourd'hui. Une liste vide : ce compte ne les lit pas, ou le serveur n'a pas répondu. */
export const lireTiroirs = (): Promise<TiroirCaisse[]> =>
  method<TiroirCaisse[]>('university_finance.api.cash_moves.list_drawers').catch(() => []);
