import type { APIRoute } from 'astro';
import {
  approuverRappel,
  deMois,
  demandeATort,
  demanderRappel,
  direARevoir,
  deposerPiece,
  direMontantRappel,
  direProposition,
  direRefusRappel,
  getRappels,
  lirePiece,
  PROPOSITIONS,
  proposerRappel,
  RefusServeur,
  rejeterRappel,
  repereDuRappel,
  retirerPiece,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { PieceDeposee } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** « 44 000 » se lit 44000 ; « 44.000 » est refusé : ce serait 44 francs. */
const somme = (v: unknown): number => {
  const chiffres = texte(v).replace(/\s/g, '');
  return /^\d{1,12}$/.test(chiffres) ? Number(chiffres) : NaN;
};

/** Une liste de fiches, telle que la page l'a reçue. */
const lireNoms = (v: unknown): string[] | null => {
  try {
    const noms: unknown = JSON.parse(texte(v));
    return Array.isArray(noms) && noms.length && noms.every((n) => typeof n === 'string') ? noms : null;
  } catch {
    return null;
  }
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
      const [p, connus] = await Promise.all([proposerRappel(employee, annee, mois), getRappels(employee)]);
      return repondre({
        dit: direProposition(p, annee, mois, connus),
        montant: p.amount ? Math.abs(p.amount) : null,
        sens: p.amount ? (p.amount < 0 ? 'trop' : 'manque') : null,
        formulaire: !demandeATort(p, connus) && (PROPOSITIONS[p.code]?.formulaire ?? true),
        heures: p.overtime ?? [],
        // Quand le calcul tient compte des demandes, sa phrase les dit déjà.
        existants: (p.code === 'PROPOSED' ? [] : p.rappels).map((r) => direMontantRappel(r.amount)),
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
    // Celles que la personne a lues : relues ici, une déclaration validée depuis se dirait payée sans l'être.
    const heures = lu.heures === true ? lireNoms(lu.heures_lues) : [];
    if (!heures) return repondre({ error: 'Requête invalide.' }, 400);
    let deposee: PieceDeposee | null = null;
    try {
      deposee = piece ? await deposerPiece(piece, `piece-rappel-${annee}-${mois}`) : null;
      const { amount } = await demanderRappel({
        employee,
        annee,
        mois,
        montant: lu.sens === 'trop' ? -montant : montant,
        motif,
        piece: deposee?.file_url,
        plafond,
        heures,
      });
      return repondre({ dit: `Rappel demandé, ${direMontantRappel(amount)} : une autre personne l’approuve` });
    } catch (e) {
      // Sans réponse, le rappel existe peut-être, avec sa pièce : on ne la retire que sur un refus.
      if (e instanceof RefusServeur && e.status < 500) await retirerPiece(deposee);
      return refuser(e, true);
    }
  }
  if (geste === 'approuver' || geste === 'rejeter') {
    if (!rappel) return repondre({ error: 'Requête invalide.' }, 400);
    if (geste === 'rejeter' && !motif) return repondre({ error: 'Dites pourquoi : le motif reste au dossier.' }, 400);
    let lue = 0;
    if (geste === 'approuver') {
      const vu = texte(lu?.vu);
      if (!vu) return repondre({ error: 'Requête invalide.' }, 400);
      try {
        const actuel = (await getRappels()).find((r) => r.name === rappel);
        if (actuel && repereDuRappel(actuel) !== vu)
          return repondre(
            {
              error: `Cette demande a changé pendant que vous la lisiez : elle porte maintenant sur ${direMontantRappel(actuel.amount)}, pour ${actuel.employee_name ?? actuel.employee}, paie ${deMois({ annee: actuel.origin_year, mois: actuel.origin_month })}. Rien n’est approuvé. Rechargez la page, puis relisez.`,
              recharger: true,
            },
            409,
          );
        lue = actuel?.amount ?? 0;
      } catch (e) {
        return refuser(e, false);
      }
    }
    try {
      if (geste === 'rejeter') {
        const { to_review = [] } = await rejeterRappel(rappel, motif);
        // Le rejet est fait : une relecture qui manque n'en fait pas un échec.
        const connus = to_review.length ? await getRappels().catch(() => []) : [];
        return repondre({ dit: 'Rappel rejeté', suite: direARevoir(to_review, connus) });
      }
      const { amount } = await approuverRappel(rappel, lue, motif || undefined);
      return repondre({ dit: `Rappel approuvé : ${direMontantRappel(amount)}, au prochain bulletin généré` });
    } catch (e) {
      return refuser(e, true);
    }
  }
  return repondre({ error: 'Requête invalide.' }, 400);
};
