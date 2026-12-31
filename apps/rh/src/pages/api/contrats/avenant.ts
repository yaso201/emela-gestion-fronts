import type { APIRoute } from 'astro';
import {
  avancerCorrection,
  deposerPiece,
  FICHE_CHANGEE,
  getCorrections,
  lirePiece,
  proposerCorrection,
  RefusServeur,
  rendrePiece,
  repondre,
  repondreRefus,
  retirerPiece,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { Correction, PieceDeposee } from '@emela/shared/rh-data';
import { jourCourant } from '../../../components/paiement/jour';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const manque = (error: string) => repondre({ error: `${error} Rien n’est parti.` }, 400);
const RAPPEL =
  'Un mois déjà validé ne se refait pas : la paie dit l’écart, et le règle par un rappel. Une paie en préparation est à générer de nouveau.';

/** La pièce d'une correction. On la nomme par l'avenant, jamais par l'adresse du fichier. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  try {
    const avenant = (await getCorrections()).find((a) => a.name === url.searchParams.get('avenant'));
    if (!avenant?.document) return repondre({ error: 'Cette correction n’a pas de pièce.' }, 404);
    return await rendrePiece(avenant.document);
  } catch (e) {
    return repondreRefus(e, 'api/contrats/avenant', 'La pièce n’a pas pu être lue.');
  }
};

/** Corriger les dates, le type ou une suspension d'un contrat signé : proposer, approuver, appliquer. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const t = (cle: string) => texte(lu?.[cle]);
  const geste = t('geste');
  let deposee: PieceDeposee | null = null;
  try {
    if (geste === 'corriger_contrat' || geste === 'corriger_suspension') {
      const deContrat = geste === 'corriger_contrat';
      const retiree = !deContrat && lu.retiree === true;
      const part = t('part').replace(',', '.') || '0';
      if (!t('contrat') || (!deContrat && !t('ligne'))) return manque('Requête invalide.');
      if (deContrat && !t('type')) return manque('Choisissez le type du contrat.');
      if (!retiree && !t('debut')) return manque('Écrivez le premier jour.');
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(part) || Number(part) > 100)
        return manque('La part maintenue va de 0 à 100, par exemple 50.');
      if (!lu.piece) return manque('Joignez la pièce : le contrat signé, ou la décision.');
      const piece = lirePiece(lu.piece);
      if ('refus' in piece) return manque(piece.refus);
      deposee = await deposerPiece(piece, 'piece-avenant');
      const correction: Correction = {
        contract: t('contrat'),
        effective_date: jourCourant(),
        reason: t('motif'),
        document: deposee.file_url,
        ...(deContrat
          ? {
              amendment_type: 'Contrat',
              new_contract_type: t('type'),
              new_start_date: t('debut'),
              new_end_date: t('fin') || null,
            }
          : {
              amendment_type: 'Suspension',
              suspension: t('ligne'),
              suspension_removed: retiree ? 1 : 0,
              ...(retiree
                ? {}
                : { new_start_date: t('debut'), new_end_date: t('fin') || null, new_paid_percent: Number(part) }),
            }),
      };
      await proposerCorrection(correction);
      return repondre({
        dit: 'Correction proposée : la direction décide',
        suite: 'Le contrat ne change pas encore. La correction attend en haut de cette page.',
      });
    }

    const [name, modified] = [t('avenant'), t('vu')];
    if (!name || !modified) return manque('Requête invalide.');
    if (geste === 'approuver_avenant') {
      await avancerCorrection({ name, modified }, ['Valide Direction', 'Signe']);
      return repondre({
        dit: 'Correction approuvée',
        suite: 'Il reste à l’appliquer : le responsable RH ou la paie le fait, en haut de cette page.',
      });
    }
    if (geste === 'refuser_avenant') {
      await avancerCorrection({ name, modified }, ['Rejete']);
      return repondre({ dit: 'Correction refusée : le contrat ne change pas' });
    }
    if (geste === 'appliquer_avenant') {
      await avancerCorrection({ name, modified }, ['Applique']);
      return repondre({ dit: 'Contrat corrigé', suite: RAPPEL });
    }
    if (geste === 'envoyer_avenant') {
      await avancerCorrection({ name, modified }, ['Valide RH']);
      return repondre({ dit: 'Correction proposée : la direction décide' });
    }
    return manque('Requête invalide.');
  } catch (e) {
    console.error('[api/contrats/avenant]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    if (!(e instanceof RefusServeur) || e.status >= 500)
      return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
    // Sans réponse, l'avenant existe peut-être, avec sa pièce : on ne la retire que sur un refus.
    await retirerPiece(deposee);
    if (e.type === 'TimestampMismatchError') return repondre({ error: FICHE_CHANGEE, recharger: true }, 409);
    const droit = e.status === 403 && (!e.raison || /rôle|n’a pas le droit/.test(e.raison));
    return repondre(
      {
        error: droit
          ? 'Ce geste revient à la direction, puis au responsable RH ou à la paie.'
          : e.raison || 'Le serveur a refusé cette correction.',
      },
      e.status === 403 ? 403 : 400,
    );
  }
};
