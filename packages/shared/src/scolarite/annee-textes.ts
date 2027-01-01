/* ============================================================
   @emela/shared — Ce que disent les écrans d'une année entière (MANDAT-G21, second lot).
   ============================================================ */
import { francs } from '../rh/paiement-textes';
import type { CorpsScolarite } from './client';
import type { Changement, Couvert, Payeur, PriseEnCharge } from './annee';

type Fait = { dit: string; suite?: string };
const s = (n: number): string => (n > 1 ? 's' : '');
const SECONDE = 'Un collègue de la finance le confirme sur la page « À approuver ». D’ici là, rien ne change.';

/** « 2026-2027 » donne « 2027-2028 ». */
export const anneeApres = (annee: string): string => annee.replace(/\d{4}/g, (a) => String(Number(a) + 1));
export const GENRES_PAYEUR: Payeur['kind'][] = ['État', 'Entreprise', 'ONG', 'Parent'];
export const CHOIX_PRIX = {
  ENTIER: 'Le prix entier de la nouvelle filière, comme s’il y était depuis la rentrée.',
  PRORATA: 'Au prorata : une part de l’ancienne filière reste due, et le reste de l’année est au nouveau prix.',
};
/** « INFO, L1 ». */
export const filiere = (program: string, level?: string | null): string => [program, level].filter(Boolean).join(', ');
export const direChangement = (c: Changement): string =>
  `${filiere(c.program, c.academic_level)} vers ${filiere(c.new_program, c.new_level)}`;
/** Ce qu'on répond à l'étudiant qui demande s'il doit quelque chose. */
export const direCouvert = (c: Couvert): string =>
  c.outstanding > 0
    ? `Son payeur doit encore ${francs(c.outstanding)}. Ce n’est pas à l’étudiant de les verser.`
    : 'Son payeur a tout payé.';
export const PRISE: Record<PriseEnCharge['kind'], string> = {
  'Prise en charge': 'Prise en charge',
  "Part rendue à l'étudiant": 'Part que l’étudiant paie à sa place',
};

export const FAIT_ANNEE: Record<string, (r: Record<string, any>, c: CorpsScolarite) => Fait> = {
  demander_changement: () => ({ dit: 'Changement demandé', suite: SECONDE }),
  confirmer_changement: (r) =>
    r.status === 'Défait'
      ? { dit: 'Changement défait : tout est comme avant' }
      : {
          dit: `Il est maintenant en ${filiere(r.new_fee.program, r.new_fee.academic_level)}`,
          suite: `Il lui reste ${francs(r.new_fee.outstanding_amount)} à payer. Ses remises et ses bourses n’ont pas suivi : si elles valent encore, redemandez-les sur sa nouvelle scolarité.`,
        },
  defaire_changement: () => ({ dit: 'Retour demandé', suite: SECONDE }),
  ajouter_payeur: (r) => ({
    dit: `Payeur ajouté : ${r.payer_name}`,
    suite: 'Ouvrez maintenant le compte de chaque étudiant, et cliquez « Un tiers paie ».',
  }),
  corriger_payeur: () => ({ dit: 'Fiche corrigée' }),
  demander_prise: () => ({ dit: 'Prise en charge demandée', suite: SECONDE }),
  confirmer_prise: (r) =>
    r.status === 'Défait'
      ? {
          dit: 'Prise en charge retirée',
          suite: `L’étudiant doit de nouveau toute sa scolarité : il lui reste ${francs(r.student.outstanding_amount)}.`,
        }
      : {
          dit: 'Prise en charge confirmée',
          suite: `Il reste ${francs(r.student.outstanding_amount)} à l’étudiant, et ${francs(r.third.outstanding_amount)} à son payeur.`,
        },
  defaire_prise: () => ({ dit: 'Retrait demandé', suite: SECONDE }),
  refuser_demande: (r) => ({
    dit: r.status === 'Appliqué' ? 'Retrait refusé : rien ne change' : 'Demande refusée',
  }),
  rendre_part: (r, c) => ({
    dit: `${francs(Number(c.montant))} reviennent à l’étudiant`,
    suite: `Il lui reste ${francs(r.student.outstanding_amount)} à payer. Prévenez-le : la date est sur ses échéances.`,
  }),
  defaire_part: () => ({ dit: 'La part est revenue au payeur' }),
  enregistrer_virement: (r) => ({
    dit: `${francs(r.amount)} répartis sur ${r.parts.length} étudiant${s(r.parts.length)}`,
    suite: 'Une autre personne dit maintenant qu’elle le voit au relevé, sur cette page.',
  }),
  annuler_virement: (r, c) => ({
    dit: `Virement annulé pour ${r.parts.length} étudiant${s(r.parts.length)}`,
    suite:
      c.cause === 'impaye'
        ? 'La banque ne l’a pas crédité. Le payeur doit de nouveau cette somme.'
        : 'Il était mal saisi ? L’argent est toujours à la banque : saisissez-le de nouveau, juste.',
  }),
  voir_virement: () => ({ dit: 'Virement vu au relevé' }),
  noter_appel: () => ({ dit: 'Appel noté' }),
  compter_absent: (r) => ({
    dit: 'Caisse comptée à sa place',
    suite: !r.difference
      ? 'Le compte est juste. Une troisième personne la clôt : ni vous, ni son caissier.'
      : `Écart de ${francs(r.difference)}. ${r.difference_reason ? 'Son motif est noté.' : 'Recomptez, puis écrivez-en le motif : sans lui, elle ne se clôt pas.'} Une troisième personne la clôt.`,
  }),
  preparer_annee: (r) => ({
    dit: `${r.academic_year} : ${r.created} prix et ${r.schedules} calendrier${s(r.schedules)} proposés`,
    suite: r.kept
      ? `${r.kept} prix existai${r.kept > 1 ? 'en' : ''}t déjà : ils n’ont pas bougé.`
      : 'Rien ne sert encore. Corrigez ligne à ligne ; une autre personne active.',
  }),
  ajouter_programme: (r) => ({
    dit: `${r.program_name} : programme ajouté`,
    suite: 'Donnez-lui son prix : sans prix, aucun étudiant ne s’y facture.',
  }),
  retirer_programme: () => ({ dit: 'Programme retiré' }),
  rapprocher_programme: (r) =>
    r.waits
      ? {
          dit: 'C’est noté',
          suite: 'Des étudiants y sont facturés : un autre responsable de la finance le confirme ici.',
        }
      : {
          dit: `Un seul programme, sous le code ${r.program}`,
          suite: 'Ses prix et ses étudiants ont suivi. Aucun montant n’a changé.',
        },
  retirer_rapprochement: () => ({ dit: 'Demande retirée : rien n’a bougé' }),
  poser_dates: () => ({
    dit: 'Échéances proposées',
    suite: 'Un autre responsable de la finance les relit, puis les active. D’ici là, aucune inscription ne passe.',
  }),
  corriger_dates: (r) => ({
    dit: 'Échéances corrigées',
    suite: r.withdrawn
      ? 'Elles ne servent plus. Un autre responsable de la finance les relit, puis les active. D’ici là, aucune inscription ne passe.'
      : undefined,
  }),
  activer_annee: (r) => ({
    dit: r.activated
      ? `${r.academic_year} : ${r.activated} prix actif${s(r.activated)}`
      : `${r.academic_year} : les échéances sont actives`,
  }),
};
