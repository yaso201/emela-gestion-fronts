import type { APIRoute } from 'astro';
import {
  deciderRevision,
  demanderRappelsRevision,
  demanderRevision,
  deposerPiece,
  direRefusRevision,
  lirePiece,
  luDeLaLigne,
  preparerRevision,
  RefusServeur,
  repondre,
  retirerPiece,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { PieceDeposee, Termes } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const manque = (error: string) => repondre({ error: `${error} Rien n’est parti.` }, 400);

/** Demander une augmentation, en décider, puis demander ses rappels. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const t = (cle: string) => texte(lu?.[cle]);
  const geste = t('geste');
  let deposee: PieceDeposee | null = null;

  try {
    if (geste === 'demander') {
      const lignes: [string, string][] = Array.isArray(lu.lignes) ? lu.lignes : [];
      if (!lignes.length) return manque('Gardez au moins une personne.');
      if (!t('motif')) return manque('Écrivez le motif.');
      const piece = lirePiece(lu.piece);
      if (!lu.piece || 'refus' in piece)
        return manque('refus' in piece && lu.piece ? piece.refus : 'Joignez la décision.');
      const termes: Termes = Object.fromEntries(
        ['effective_date', 'raise_kind', 'raise_value', 'new_salary_category', 'new_designation'].map((c) => [
          c,
          texte(lu.termes?.[c]),
        ]),
      ) as unknown as Termes;
      const employees = lignes.map(([qui]) => String(qui));
      // Ce qui part est ce que la personne a lu : la liste se relit, et une ligne changée depuis s'arrête ici.
      const avant = await preparerRevision({ ...termes, group: 'Choix', employees });
      const lues = new Map(avant.lines.map((l) => [l.employee, l]));
      const changees = lignes.filter(([qui, avantLu]) => !lues.has(qui) || luDeLaLigne(lues.get(qui)!) !== avantLu);
      if (changees.length) {
        const noms = changees.map(
          ([qui]) => [...avant.lines, ...avant.left_out].find((l) => l.employee === qui)?.employee_name ?? qui,
        );
        return repondre(
          { error: `Ceci a changé depuis que vous l’avez lu : ${noms.join(', ')}. Rien n’est parti.`, recharger: true },
          400,
        );
      }
      deposee = await deposerPiece(piece, 'decision-augmentation');
      const r = await demanderRevision({
        ...termes,
        employees,
        reason: t('motif'),
        document: deposee.file_url,
        seen: avant.seen,
      });
      return repondre({
        dit: 'Augmentation demandée : la direction décide',
        suite: {
          texte: 'Aucun salaire ne change avant son accord.',
          lignes: [{ texte: 'Ouvrir la demande', vers: `/augmentations?revision=${encodeURIComponent(r.name)}` }],
        },
      });
    }

    const vu = { revision: t('revision'), seen: t('vu'), reason: t('motif') || undefined };
    if (!vu.revision) return manque('Requête invalide.');
    if (geste === 'accorder') {
      const r = await deciderRevision({ ...vu, decision: 'approve' });
      return repondre({
        dit: 'Augmentation accordée',
        suite: r.waiting
          ? 'Votre propre ligne attend une autre personne de la direction.'
          : r.months.length
            ? 'Des mois sont déjà émis : leurs rappels se demandent plus bas.'
            : 'Une paie en préparation est à générer de nouveau.',
      });
    }
    if (geste === 'refuser') {
      if (!vu.reason) return manque('Dites pourquoi : le motif reste au dossier.');
      const r = await deciderRevision({ ...vu, decision: 'reject' });
      return repondre({
        dit:
          r.status === 'Refusee'
            ? 'Augmentation refusée : aucun salaire ne change'
            : 'Lignes refusées : ces salaires ne changent pas',
      });
    }
    if (geste === 'rappels') {
      const rows = (Array.isArray(lu.rappels) ? lu.rappels : []).map((x: Record<string, unknown>) => ({
        employee: texte(x?.employee),
        month: texte(x?.month),
      }));
      if (!rows.length) return manque('Gardez au moins un rappel.');
      const n = (await demanderRappelsRevision(vu.revision, rows)).requested.length;
      return repondre({
        dit: n > 1 ? `${n} rappels demandés` : n ? 'Rappel demandé' : 'Ces rappels étaient déjà demandés',
        suite: n ? 'Une autre personne les approuve à la page « Rappels ».' : undefined,
      });
    }
    return manque('Requête invalide.');
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/augmentations/geste]', geste, e.type);
      // Sans réponse, la fiche existe peut-être, avec sa pièce : on ne la retire que sur un refus.
      await retirerPiece(deposee);
      return repondre(direRefusRevision(e, geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/augmentations/geste]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
