/* Les comptes (MANDAT-G22) : ce qu'une personne peut faire, ce qui l'attend, et les gestes. Le serveur décide de tout. */
import { method, writeMethod } from './frappe';

const API = 'benin_hr.api.accounts';

export type CompteTrouve = { ref: string; user: string; full_name: string; enabled: number; roles: string[] };
export type Marque = { by: string; on: string; reason: string };
export type MetierTenu = {
  role: string;
  /** Combien d'autres comptes ouverts le tiennent. */
  others: number;
  /** Sans personne pour le tenir, quelque chose s'arrête. */
  needed: boolean;
  can_remove: boolean;
  marked: Marque | null;
};
export type GesteCompte = { kind: string; role: string | null; reason: string; by: string; on: string };
export type Compte = {
  user: string;
  ref: string;
  full_name: string;
  enabled: number;
  last_active: string | null;
  last_login: string | null;
  itself: boolean;
  is_machine: boolean;
  employee: { name: string; status: string } | null;
  roles: MetierTenu[];
  can_mark: boolean;
  can_close: boolean;
  can_reopen: boolean;
  can_reset_factor: boolean;
  /** Il lui faudrait un code neuf, reçu par courriel, et ce site n'en envoie aucun : la personne resterait dehors. */
  locked_out: boolean;
  closed_by: string | null;
  /** Les administrateurs qui pourraient rouvrir : d'autres personnes, donc d'autres dossiers, que la personne connectée. */
  could_reopen: number;
  remains: { what: string; count: number; others: number }[];
  history: GesteCompte[];
};

/** Par un POST : le nom cherché n'entre dans aucune adresse. */
export const chercherComptes = (text: string): Promise<CompteTrouve[]> => writeMethod(`${API}.find_accounts`, { text });
export const getCompte = (ref: string): Promise<Compte> => method(`${API}.get_account`, { ref });

const GESTES = {
  retirer: 'remove_role',
  fermer: 'close_account',
  rouvrir: 'reopen_account',
  facteur: 'reset_second_factor',
  marquer: 'mark_role',
  maintenir: 'mark_role',
} as const;
export type NomGesteCompte = keyof typeof GESTES;
export const estGesteCompte = (nom: unknown): nom is NomGesteCompte =>
  typeof nom === 'string' && Object.hasOwn(GESTES, nom);
export type RenduCompte = { already: boolean; roles?: string[]; closed_by?: string };

export const faireGesteCompte = (
  geste: NomGesteCompte,
  corps: { compte: string; metier: string; motif: string },
): Promise<RenduCompte> =>
  writeMethod(`${API}.${GESTES[geste]}`, {
    user: corps.compte,
    reason: corps.motif,
    ...(corps.metier && { role: corps.metier }),
    ...(geste === 'maintenir' && { keep: 1 }),
  });
