import { RefusServeur } from '@emela/shared/rh-data';
import { getProfiles } from '@emela/shared/session';

/** Ce qu'on dit quand une lecture échoue. Le journal ne reçoit que la page et le code. */
export function direPanne(e: unknown, page: string): string {
  const refus = e instanceof RefusServeur ? e : null;
  console.error('[scolarite]', page, refus?.status ?? 'sans réponse');
  if (refus?.status === 403) return 'Votre compte ne lit pas cette page. Elle revient à la finance et à la direction.';
  if (refus && refus.status < 500 && refus.raison) return refus.raison;
  return 'Le serveur n’a pas répondu. Rechargez la page dans un instant.';
}
/** Le numéro de page demandé, jamais autre chose qu'un entier. */
export const pageDemandee = (url: URL): number =>
  Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
/** La direction lit ; seule la finance agit. Chaque bouton dépend aussi de ce que le serveur permet. */
export const lectureSeule = (): boolean => !getProfiles().includes('finance');
/** Qui ne tient que le guichet : le serveur lui ferme tout le reste, la page ne le demande donc pas. */
export const guichetSeul = (): boolean => !getProfiles().some((p) => p === 'finance' || p === 'dir');
export const ROUTE = '/api/scolarite/geste';
