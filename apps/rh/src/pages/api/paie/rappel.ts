import type { APIRoute } from 'astro';
import {
  approuverRappel,
  demanderRappel,
  deposerPiece,
  direMontantRappel,
  direProposition,
  direRefusRappel,
  francs,
  lirePiece,
  PROPOSITIONS,
  proposerRappel,
  RefusServeur,
  rejeterRappel,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** « 44 000 » se lit 44000 ; « 44.000 » est refusé : ce serait 44 francs. */
const somme = (v: unknown): number => {
  const chiffres = texte(v).replace(/\s/g, '');
  return /^\d{1,12}$/.test(chiffres) ? Number(chiffres) : NaN;
};

/** Un geste sur un rappel de paie. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = texte(lu?.geste);
  const [employee, annee, mois, motif, rappel] = ['employee', 'annee', 'mois', 'motif', 'rappel'].map((c) =>
    texte(lu?.[c]),
  );
  const refuser = (e: unknown, ecrit: boolean) => {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/paie/rappel]', geste, e.type);
      return repondre(direRefusRappel(e, geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/paie/rappel]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    return ecrit
      ? repondre({ error: SANS_CONFIRMATION, recharger: true }, 502)
      : repondre({ error: 'Le serveur ne répond pas. Rien n’a été écrit. Réessayez dans un instant.' }, 502);
  };

  if (geste === 'proposer' || geste === 'demander') {
    if (!employee) return repondre({ error: 'Choisissez d’abord la personne.' }, 400);
    if (!/^\d{4}$/.test(annee) || !/^(0[1-9]|1[0-2])$/.test(mois))
      return repondre({ error: 'Choisissez le mois à corriger.' }, 400);
  }
  if (geste === 'proposer') {
    try {
      const p = await proposerRappel(employee, annee, mois);
      return repondre({
        dit: direProposition(p, annee, mois),
        montant: p.amount ? Math.abs(p.amount) : null,
        sens: p.amount ? (p.amount < 0 ? 'trop' : 'manque') : null,
        formulaire: PROPOSITIONS[p.code]?.formulaire ?? true,
        existants: p.rappels.map((r) => direMontantRappel(r.amount)),
      });
    } catch (e) {
      return refuser(e, false);
    }
  }
  if (geste === 'demander') {
    const montant = somme(lu?.montant);
    if (!['manque', 'trop'].includes(lu?.sens))
      return repondre({ error: 'Dites si l’on doit à cette personne, ou si elle a trop reçu.' }, 400);
    if (!(montant > 0))
      return repondre({ error: 'Écrivez le montant brut, en francs entiers, sans point ni virgule.' }, 400);
    if (!motif) return repondre({ error: 'Écrivez le motif : la personne le lira sur son bulletin.' }, 400);
    const plafond = texte(lu?.plafond) && lu.sens === 'trop' ? somme(lu.plafond) : 0;
    if (Number.isNaN(plafond))
      return repondre({ error: 'La reprise au plus par mois s’écrit en francs entiers, sans point ni virgule.' }, 400);
    const piece = lu?.piece ? lirePiece(lu.piece) : null;
    if (piece && 'refus' in piece) return repondre({ error: piece.refus }, 400);
    try {
      const adresse = piece ? await deposerPiece(piece, `piece-rappel-${annee}-${mois}`) : undefined;
      await demanderRappel({
        employee,
        annee,
        mois,
        montant: lu.sens === 'trop' ? -montant : montant,
        motif,
        piece: adresse,
        plafond,
      });
      return repondre({ dit: `Rappel demandé, ${francs(montant)} : une autre personne l’approuve` });
    } catch (e) {
      return refuser(e, true);
    }
  }
  if (geste === 'approuver' || geste === 'rejeter') {
    if (!rappel) return repondre({ error: 'Requête invalide.' }, 400);
    if (geste === 'rejeter' && !motif) return repondre({ error: 'Dites pourquoi : le motif reste au dossier.' }, 400);
    try {
      if (geste === 'approuver') await approuverRappel(rappel, motif || undefined);
      else await rejeterRappel(rappel, motif);
      return repondre({
        dit: geste === 'approuver' ? 'Rappel approuvé : il passera au prochain bulletin généré' : 'Rappel rejeté',
      });
    } catch (e) {
      return refuser(e, true);
    }
  }
  return repondre({ error: 'Requête invalide.' }, 400);
};
