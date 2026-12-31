/* ============================================================
   @emela/shared — Ce que l'écran des retenues dit aux personnes.
   ============================================================ */
import { RefusServeur } from '../erreurs';
import type {
  ChangementRetenue,
  EtapeRetenue,
  EtatRetenue,
  LigneAVerser,
  MaRetenue,
  Retenue,
  SorteRetenue,
} from './client/retenues';
import { deMois, nomDuMois } from './mois';
import type { RefusDit } from './paie-textes';
import { francs, MODES } from './paiement-textes';

export const SORTES_RETENUE: Record<SorteRetenue, string> = {
  Pension: 'Pension',
  Saisie: 'Saisie sur salaire',
  Pret: 'Prêt de l’université',
  Autre: 'Autre retenue',
};
export const ETAT_RETENUE: Record<EtatRetenue, { variant: string; label: string }> = {
  Demande: { variant: 'warning', label: 'À approuver' },
  Rejete: { variant: 'neutral', label: 'Rejetée' },
  'A verser': { variant: 'warning', label: 'Prêt à verser' },
  'En cours': { variant: 'info', label: 'En cours' },
  Suspendue: { variant: 'warning', label: 'Suspendue' },
  Arretee: { variant: 'neutral', label: 'Arrêtée' },
  Soldee: { variant: 'success', label: 'Terminée' },
};
/** « 2027-02 » → « février 2027 ». */
const enMois = (m: string) => ({ annee: m.slice(0, 4), mois: m.slice(5, 7) });
export const direMois = (m: string): string => nomDuMois(enMois(m));
export const direDeMois = (m: string): string => deMois(enMois(m));

/** Combien, sur combien, jusqu'à quand. */
export const direTermes = (r: Pick<Retenue, 'monthly_amount' | 'total_amount' | 'last_month'>): string =>
  [
    `${francs(r.monthly_amount)} par mois`,
    r.total_amount ? `${francs(r.total_amount)} en tout` : '',
    r.last_month ? `jusqu’à la paie ${direDeMois(r.last_month)}` : '',
  ]
    .filter(Boolean)
    .join(', ');

const enMode = (m: string | null) => m && (MODES[m as keyof typeof MODES] ?? m).toLowerCase().replace(/s$/, '');
/** « virement, sa banque, son numéro ». */
export const direCompte = (r: Pick<Retenue, 'payee_mode' | 'payee_bank' | 'payee_account'>): string =>
  [enMode(r.payee_mode), r.payee_bank, r.payee_account].filter(Boolean).join(', ');
/** Où l'argent est versé. */
export const direBeneficiaire = (r: Pick<Retenue, 'payee_name' | 'payee_mode' | 'payee_bank' | 'payee_account'>) =>
  r.payee_name ? `${r.payee_name}, ${direCompte(r)}` : 'l’université, qui a prêté';

/** Arrêtée avant même sa première paie, elle est finie : rien ne la fera vivre d'ici là. */
export const etatDit = (r: Retenue): EtatRetenue =>
  r.state === 'En cours' &&
  !r.withheld &&
  r.steps.some(
    (e) => e.action === 'Arreter' && e.status === 'Approuve' && e.from_month! <= (r.starts_on ?? r.first_month),
  )
    ? 'Arretee'
    : r.state;

/** Où en est la retenue. Les montants sont ceux du serveur. */
export function direSuiviRetenue(r: Retenue): string {
  if (r.state === 'Demande')
    return `À partir de la paie ${direDeMois(r.first_month)}. Rien n’est retenu avant l’accord d’une autre personne.`;
  if (r.state === 'Rejete') return 'Rejetée : rien n’est retenu.';
  if (r.state === 'A verser')
    return r.withheld
      ? `À verser de nouveau. ${francs(r.withheld)} ont déjà été retenus : la personne attend son argent.`
      : 'Approuvé, pas encore versé au salarié. La retenue commencera après le versement, jamais avant.';
  if (r.state === 'Arretee' && !r.withheld) return 'Arrêtée avant sa première paie : rien n’est retenu.';
  const pris = r.withheld ? `${francs(r.withheld)} retenus` : 'Rien n’est encore retenu';
  const reste = r.remaining ? `, reste ${francs(r.remaining)}` : '';
  if (r.state === 'Soldee') return `${pris} : tout est rendu.`;
  if (r.state === 'Arretee') return `${pris}${reste}. Plus rien ne se retient.`;
  return `${pris}${reste}. Première paie : ${direMois(r.starts_on ?? r.first_month)}.`;
}
/** Ce qui était dû et n'a pas pu être pris. La bonne réponse est de ne rien faire : on le dit. */
export const direReport = (r: Retenue): string =>
  `${francs(r.carried)} n’ont pas pu être retenus : le salaire était au minimum qu’on doit laisser. ${
    r.state === 'En cours'
      ? 'La prochaine paie les reprendra. Ne les demandez pas à la personne.'
      : 'Rien ne les reprendra tant que la retenue est à l’arrêt.'
  }`;

const CHANGEMENT: Record<ChangementRetenue, (e: EtapeRetenue) => string> = {
  Montant: (e) => `${francs(e.monthly_amount)} par mois à partir ${direDeMois(e.from_month!)}`,
  Suspendre: (e) => `Suspendue à partir ${direDeMois(e.from_month!)}`,
  Arreter: (e) => `Arrêtée à partir ${direDeMois(e.from_month!)}`,
  Beneficiaire: (e) => {
    const [mode, ...reste] = (e.previous_payee ?? '').split(', ');
    return `Compte corrigé : ${direCompte(e)}${mode && ` (avant : ${[enMode(mode), ...reste].join(', ')})`}`;
  },
};
export const direEtape = (e: EtapeRetenue): string => CHANGEMENT[e.action](e);

const MA_RETENUE: Partial<Record<EtatRetenue, string>> = {
  'A verser': 'pas encore versé, rien ne se retient',
  Suspendue: 'suspendue, plus rien ne se retient pour l’instant',
  Arretee: 'arrêtée, plus rien ne se retient',
  Soldee: 'terminée',
};
/** L'espace personnel : ma retenue, en une phrase. */
export const direMaRetenue = (r: MaRetenue): string => {
  const pour = r.kind === 'Pret' ? 'Prêt de l’université' : `${SORTES_RETENUE[r.kind]}, pour ${r.payee_name}`;
  const reste = r.remaining ? ` Il reste ${francs(r.remaining)}.` : '';
  return `${pour} : ${MA_RETENUE[r.state] ?? `${francs(r.monthly_amount)} par mois`}. ${francs(r.withheld)} déjà retenus.${reste}`;
};

/** « Pension de janvier 2027 », « prêt à verser ». */
export const direObjet = (l: LigneAVerser): string =>
  l.piece_type === 'Retenue Salariale'
    ? 'Prêt à verser au salarié'
    : `${SORTES_RETENUE[l.kind]}, retenue sur la paie ${direDeMois(l.month)}`;

// Un message d'argent se relit avec cette question : si l'argent est déjà parti, que se passe-t-il quand on obéit ?
export const DEJA_VERSE = 'Déjà donné ? Dites-le à la personne qui paie : elle le note, sans payer une deuxième fois.';

export function direRefusRetenue(e: RefusServeur, geste: string): RefusDit {
  const { type, raison } = e;
  const argent = geste === 'verser' ? ` ${DEJA_VERSE}` : '';
  if (type === 'PermissionError' && (!raison || /^Votre (rôle|compte)/.test(raison)))
    return {
      type,
      error:
        geste === 'verser' || geste === 'annuler_versement'
          ? `Ce geste revient à la personne qui paie.${argent}`
          : geste.startsWith('approuver')
            ? 'Ce geste revient à la personne qui paie, ou à la direction.'
            : 'Ce geste revient à la paie, ou au responsable RH.',
    };
  if (type === 'SeparationOfDutiesError' || type === 'PermissionError') return { type, error: `${raison}${argent}` };
  if (type === 'PaymentChangedError')
    return {
      type,
      recharger: true,
      error: `Rien n’a été écrit : la liste a changé depuis que vous l’avez lue. ${raison}`,
    };
  if (type === 'WithholdingChangedError')
    return { type, recharger: true, error: 'Cette fiche a changé depuis que vous l’avez lue. Rien n’est décidé.' };
  return { type, error: raison || `Le serveur a refusé, sans dire pourquoi${type ? ` (${type})` : ''}.` };
}
