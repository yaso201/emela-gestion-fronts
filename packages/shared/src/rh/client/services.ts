/* Nos filières et nos services (MANDAT-G27, A5), et le premier compte de direction (A1). Le serveur décide de tout. */
import { method, writeMethod } from './frappe';

const API = 'benin_hr.api.referentiels';

export type Service = {
  name: string;
  label: string;
  is_open: boolean;
  /** Les personnes en poste, les vacataires, et ceux qui certifient ses heures : tant qu'il en reste, il ne se ferme pas. */
  people: number;
  teachers: number;
  certifiers: number;
};
export type Services = { can_edit: boolean; services: Service[] };
export const lireServices = (): Promise<Services> => method(`${API}.list_services`);

export type CorpsService = { service?: string; nom?: string };
type Rendu = { name: string; label: string; reopened?: boolean };
const GESTES: Record<
  string,
  { exige: keyof CorpsService; faire: (c: CorpsService) => Promise<Rendu>; dit: (r: Rendu) => string }
> = {
  ajouter_service: {
    exige: 'nom',
    faire: (c) => writeMethod(`${API}.add_service`, { label: c.nom }),
    dit: (r) =>
      r.reopened
        ? `« ${r.label} » existait, fermé : il est rouvert.`
        : `« ${r.label} » est ajouté. Il se propose dès maintenant.`,
  },
  fermer_service: {
    exige: 'service',
    faire: (c) => writeMethod(`${API}.close_service`, { name: c.service }),
    dit: (r) => `« ${r.label} » est fermé. Il ne se propose plus, et son histoire reste.`,
  },
  rouvrir_service: {
    exige: 'service',
    faire: (c) => writeMethod(`${API}.reopen_service`, { name: c.service }),
    dit: (r) => `« ${r.label} » est rouvert.`,
  },
};
export const gesteServiceComplet = (geste: string, corps: CorpsService): boolean =>
  Object.hasOwn(GESTES, geste) && Boolean(corps[GESTES[geste].exige]);
export const faireGesteService = async (geste: string, corps: CorpsService): Promise<string> =>
  GESTES[geste].dit(await GESTES[geste].faire(corps));

/** Qui s'en sert, en mots : « 3 personnes, 1 vacataire ». */
export function direUsage(s: Service): string {
  const mots = [
    s.people && `${s.people} personne${s.people > 1 ? 's' : ''} en poste`,
    s.teachers && `${s.teachers} vacataire${s.teachers > 1 ? 's' : ''}`,
    s.certifiers && `${s.certifiers} responsable${s.certifiers > 1 ? 's' : ''} de ses heures`,
  ].filter(Boolean);
  return mots.length ? mots.join(', ') : 'Personne n’y est rattaché';
}

// ------------------------------------------------------------------ le premier compte de direction

export type PremiereDirection = {
  is_open: boolean;
  mail_ready: boolean | null;
  /** Son compte est ouvert et personne n'y est encore entré : son adresse se corrige. */
  waiting: { user: string; full_name: string } | null;
  genders: string[];
};
export const corrigerPremiereDirection = (adresse: string): Promise<{ user: string; invitation_sent: boolean }> =>
  writeMethod('benin_hr.api.provisioning.correct_first_direction', { email: adresse });
export const lirePremiereDirection = (): Promise<PremiereDirection> =>
  method('benin_hr.api.provisioning.first_direction');
export type CorpsDirection = {
  adresse: string;
  prenom: string;
  nom: string;
  genre: string;
  naissance: string;
  entree: string;
};
export const ouvrirPremiereDirection = (
  c: CorpsDirection,
): Promise<{ user: string; employee: string; invitation_sent: boolean }> =>
  writeMethod('benin_hr.api.provisioning.open_first_direction', {
    email: c.adresse,
    first_name: c.prenom,
    last_name: c.nom,
    gender: c.genre,
    date_of_birth: c.naissance,
    date_of_joining: c.entree,
  });
