import { RefusServeur } from '@emela/shared/rh-data';
import { getProfiles } from '@emela/shared/session';

export const ROUTE = '/api/comptabilite/geste';
/** Ce qu'on dit quand une lecture échoue. Le journal ne reçoit que la page et le code. */
export function direPanne(e: unknown, page: string): string {
  const refus = e instanceof RefusServeur ? e : null;
  console.error('[comptabilite]', page, refus?.status ?? 'sans réponse');
  if (refus?.status === 403)
    return 'Votre compte ne lit pas cette page. Elle revient à la comptabilité et à la direction.';
  if (refus && refus.status < 500 && refus.raison) return refus.raison;
  return 'Le serveur n’a pas répondu. Rechargez la page dans un instant.';
}
/** La direction lit tout, et n'écrit rien : la page le dit, et ne montre aucun bouton. */
export const lectureSeule = (): boolean => !getProfiles().includes('finance');
