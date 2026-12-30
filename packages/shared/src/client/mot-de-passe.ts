/* ============================================================
   @emela/shared — Changement du mot de passe (cœur de Frappe).
   ------------------------------------------------------------
   Les deux mots de passe ne vont que dans le corps du POST : ni adresse,
   ni journal, ni message d'erreur (`RefusServeur` ne porte que l'appel,
   le code HTTP et la raison traduite).
   ============================================================ */
import { sidDeReponse } from '../session';
import { postMethod } from './frappe';

/** Les deux saisies du salarié, telles qu'il les a tapées. */
export interface SaisieMotDePasse {
  ancien: string;
  nouveau: string;
}

/** Change le mot de passe de la session courante et ferme les autres sessions.
 *  Frappe ouvre alors une NOUVELLE session : on rend son `sid`, à reposer sur le
 *  navigateur (sinon il est déconnecté), ou null s'il n'en a pas rendu. */
export async function changePassword(saisie: SaisieMotDePasse): Promise<string | null> {
  const res = await postMethod('frappe.core.doctype.user.user.update_password', {
    logout_all_sessions: 1,
    old_password: saisie.ancien,
    new_password: saisie.nouveau,
  });
  return sidDeReponse(res);
}
