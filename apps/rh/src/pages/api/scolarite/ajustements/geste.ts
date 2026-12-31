import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import {
  cleConnue,
  DEJA_PAYE,
  DEJA_REVENU,
  direDateChangee,
  direDejaAnnule,
  direDemandesTombees,
  direFaitAjustement,
  direPayesEntreTemps,
  direRefusAjustement,
  direSansReponse,
  faireGesteAjustement,
  FRAIS_CHANGE,
  gesteAjustementComplet,
  lireCompteAjuste,
  lireDemandes,
  lireMoi,
  lireRemboursements,
  PAGE_CHANGEE,
  relirePaiementCandidat,
  relireRemboursement,
  REPONSE_PERDUE,
  vuDuFrais,
} from '@emela/shared/ajustements';
import type { CorpsAjustement, Remboursement } from '@emela/shared/ajustements';

export const prerender = false;

const TEXTES = [
  'frais', 'genre', 'montant', 'motif', 'piece', 'cle', 'date', 'bourse', 'demande', 'lu', 'vu', 'avoir', 'mode', 'remboursement',
  'reference', 'preuve', 'paiement', 'cause', 'matricule',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Le statut que la page montrait. Un remboursement payé entre-temps ne s'annule pas : son argent est dehors. */
const ATTENDU: Record<string, string[]> = {
  approuver_rendu: ['Pending Approval'],
  annuler_rendu: ['Pending Approval', 'Approved'],
  autoriser_retour: ['Paid'],
  recevoir_retour: ['Paid'],
};

/** L'argent change de main : l'écran ne dit « remettez », ou « rangez », qu'à la personne qui a vraiment fait le geste. */
const SIGNES = ['payer_rendu', 'recevoir_retour', 'annuler_candidat'];

/** Réduire, arrêter, rendre. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsAjustement = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  // « 100 000 » : on ôte les espaces, on refuse le reste. Une virgule deviendrait cent fois la somme.
  corps.montant = corps.montant?.replace(/\s/g, '');
  if (corps.montant && (!/^\d{1,9}$/.test(corps.montant) || Number(corps.montant) === 0))
    return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  const geste: unknown = lu?.geste;
  if (!gesteAjustementComplet(geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);

  let tombables: Remboursement[] = [];
  let moi = '';
  try {
    if (SIGNES.includes(geste)) moi = (await lireMoi()).compte;
    if (geste === 'annuler_candidat') {
      const paiement = await relirePaiementCandidat(corps.paiement!);
      if (paiement.payment_status === 'Annulé')
        return repondre({ dit: 'Déjà annulé', suite: direDejaAnnule(paiement, moi) });
      corps.mode = paiement.payment_mode;
    }
    const change = await changeDepuis(geste, corps);
    if (change) return repondre({ error: change, recharger: true }, 400);
    if (geste === 'payer_rendu') {
      // Tombée, ou pas encore approuvée : le serveur refuse, et l'écran demande si l'argent est déjà remis.
      const { status, payment_mode } = await relireRemboursement(corps.remboursement!);
      if (status === 'Paid') return repondre({ dit: 'Déjà noté payé', suite: DEJA_PAYE });
      corps.mode = payment_mode;
    }
    if (ATTENDU[geste]) {
      const { status } = await relireRemboursement(corps.remboursement!);
      if (!ATTENDU[geste].includes(status)) {
        if (geste === 'recevoir_retour' && status === 'Cancelled')
          return repondre({ dit: 'Déjà noté', suite: DEJA_REVENU });
        return repondre({ error: PAGE_CHANGEE, recharger: true }, 400);
      }
    }
    // Défaire un arrêt annule des demandes : on garde de quoi les nommer.
    if (geste === 'defaire') tombables = (await lireRemboursements()).refunds;
  } catch (e) {
    return refuser(e, geste, 'Le serveur ne répond pas. Rien n’est parti.');
  }

  try {
    const rep = await faireGesteAjustement(geste, corps);
    // Deux personnes au même instant : le serveur rend le paiement de l'autre, sans erreur.
    if (geste === 'payer_rendu' && rep.paid_by !== moi) return repondre({ dit: 'Déjà noté payé', suite: DEJA_PAYE });
    if (geste === 'recevoir_retour') {
      const { cancelled_by, credit_note } = await relireRemboursement(corps.remboursement!);
      if (cancelled_by !== moi) return repondre({ dit: 'Déjà noté', suite: DEJA_REVENU });
      // Il est revenu entre-temps : son frais a pu reprendre cet argent.
      rep.a_rendre = (await lireRemboursements()).to_request.some((a) => a.name === credit_note);
    }
    if (geste === 'annuler_candidat') {
      const paiement = await relirePaiementCandidat(corps.paiement!);
      if (paiement.cancelled_by !== moi) return repondre({ dit: 'Déjà annulé', suite: direDejaAnnule(paiement, moi) });
    }
    const fait = direFaitAjustement(geste, rep, corps);
    if (geste === 'defaire' && rep.kind === 'Arrêt') {
      const restent = await lireRemboursements().catch(() => null);
      const noms = new Set(restent?.refunds.map((r) => r.name));
      const parties = restent ? tombables.filter((r) => !noms.has(r.name) && r.student_id === corps.matricule) : [];
      // Partie de la liste : annulée par l'arrêt défait, ou payée au même instant. Seul son statut le dit.
      const statuts = await Promise.all(
        parties.map((r) =>
          relireRemboursement(r.name).then(
            (x) => x.status,
            () => null,
          ),
        ),
      );
      const au = (statut: string | null) => parties.filter((_, i) => statuts[i] === statut);
      fait.suite = [
        fait.suite,
        direDemandesTombees(au('Cancelled')),
        direPayesEntreTemps(au('Paid')),
        direSansReponse(au(null)),
      ]
        .filter(Boolean)
        .join(' ');
    }
    return repondre(fait);
  } catch (e) {
    return refuser(e, geste, REPONSE_PERDUE, corps.mode);
  }
};

/** Deux personnes, chacune sur sa page : ce que celle-ci montrait n'est plus vrai. `null` : rien n'a bougé. */
async function changeDepuis(geste: string, corps: CorpsAjustement): Promise<string | null> {
  if (['ajuster', 'bourse', 'arreter', 'utiliser'].includes(geste)) {
    if (await cleConnue('Fee Adjustment', corps.cle!)) return null;
    const frais = (await lireCompteAjuste(corps.matricule!)).fees.find((f) => f.name === corps.frais);
    return frais && vuDuFrais(frais) === corps.vu ? null : FRAIS_CHANGE;
  }
  if (geste === 'demander_rendu') {
    if (await cleConnue('Fee Refund', corps.cle!)) return null;
    const avoir = (await lireRemboursements()).to_request.find((a) => a.name === corps.avoir);
    return String(avoir?.free) === corps.vu ? null : PAGE_CHANGEE;
  }
  if (geste === 'approuver') {
    const d = (await lireDemandes({ matricule: corps.matricule })).find((x) => x.name === corps.demande);
    return d?.kind === 'Arrêt' && d.stop_date !== corps.vu ? direDateChangee(d.stop_date) : null;
  }
  return null;
}

/** Le journal ne reçoit que le geste et le code : ni nom, ni montant. */
function refuser(e: unknown, geste: string, panne: string, mode?: string): Response {
  const connu = e instanceof RefusServeur && e.status < 500;
  console.error(
    '[api/scolarite/ajustements]',
    geste,
    e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse',
  );
  if (connu) return repondre(direRefusAjustement(e, geste, mode), e.status === 403 ? 403 : 400);
  return repondre({ error: panne, recharger: true, incertain: true }, 502);
}
