import type { APIRoute } from 'astro';
import {
  deciderAbsence,
  deciderCorrection,
  deciderVersement,
  demanderAbsence,
  demanderCorrection,
  deposerPiece,
  direRefusAbsence,
  lirePiece,
  RefusServeur,
  repondre,
  retirerPiece,
  saisirVersement,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { PieceDeposee } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const manque = (error: string) => repondre({ error: `${error} Rien n’est parti.` }, 400);

/** Un geste sur une absence, ou sur ce que la CNSS verse. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const t = (cle: string) => texte(lu?.[cle]);
  const geste = t('geste');
  const deposees: PieceDeposee[] = [];
  const joindre = async (brut: unknown, nom: string): Promise<string | undefined> => {
    if (!brut) return undefined;
    const piece = lirePiece(typeof brut === 'string' ? { contenu: brut } : brut);
    if ('refus' in piece) throw new RefusServeur('piece', 400, `${piece.refus} Rien n’est parti.`);
    const deposee = await deposerPiece(piece, nom);
    deposees.push(deposee);
    return deposee.file_url;
  };
  const coche = (cle: string) => (lu?.[cle] === true ? 1 : 0);
  const vu = { absence: t('absence'), seen: t('vu'), reason: t('motif') || undefined };

  try {
    if (geste === 'demander') {
      const [employee, sorte, debut, fin, motif] = ['employee', 'sorte', 'debut', 'fin', 'motif'].map(t);
      if (!employee) return manque('Choisissez d’abord la personne, dans la liste sous son nom.');
      if (!sorte || !debut || !fin || !motif) return manque('Dites la sorte d’absence, ses deux dates et son motif.');
      if (!lu.piece) return manque('Joignez le certificat.');
      await demanderAbsence({
        employee,
        kind: sorte,
        first_day: debut,
        last_day: fin,
        reason: motif,
        document: await joindre(lu.piece, 'certificat'),
        employer_percent: t('part_universite') || undefined,
        cnss_percent: t('part_cnss') || undefined,
        share_document: await joindre(t('piece_parts'), 'piece-parts'),
        advance: coche('avance'),
        advance_taxable: coche('avance_imposee'),
        advance_social: coche('avance_cotisee'),
      });
      return repondre({ dit: 'Absence enregistrée : la direction décide', suite: 'Rien ne change avant son accord.' });
    }
    if (!vu.absence || !vu.seen) return manque('Requête invalide.');

    if (geste === 'accorder') {
      await deciderAbsence({ ...vu, decision: 'approve' });
      return repondre({
        dit: 'Absence accordée',
        suite:
          'Une paie en préparation est à générer de nouveau. Pour un mois déjà émis, cette page dit le rappel à demander.',
      });
    }
    if (geste === 'corriger') {
      if (!t('debut') || !t('fin') || !vu.reason) return manque('Donnez les deux dates, et dites pourquoi.');
      if (!lu.piece) return manque('Joignez la pièce de cette correction.');
      await demanderCorrection({
        ...vu,
        first_day: t('debut'),
        last_day: t('fin'),
        document: await joindre(lu.piece, 'piece-correction'),
      });
      return repondre({ dit: 'Correction demandée : la direction décide' });
    }
    if (geste === 'correction_accorder') {
      await deciderCorrection({ ...vu, decision: 'approve' });
      return repondre({
        dit: 'Correction accordée',
        suite:
          'Une paie en préparation est à générer de nouveau. Pour un mois déjà émis, cette page dit le rappel à demander.',
      });
    }

    if (geste === 'versement' || geste === 'ecart') {
      const montant = t('montant').replace(/\s/g, '');
      if (!/^-?\d{1,12}$/.test(montant)) return manque('Écrivez le montant en francs entiers, sans point ni virgule.');
      if (geste === 'ecart' && !vu.reason) return manque('Dites pourquoi la CNSS ne versera pas ce reste.');
      if (geste === 'versement' && !t('reference')) return manque('Écrivez la référence du versement.');
      if (geste === 'versement' && !lu.piece) return manque('Joignez l’avis de la banque ou le décompte de la CNSS.');
      await saisirVersement({
        ...vu,
        kind: geste === 'ecart' ? 'Ecart' : 'Versement',
        amount: montant,
        received_on: t('recu_le') || undefined,
        reference: t('reference') || undefined,
        document: await joindre(lu.piece, geste === 'ecart' ? 'reponse-cnss' : 'versement-cnss'),
      });
      return repondre({
        dit:
          geste === 'ecart'
            ? 'Écart à accepter par une autre personne'
            : 'Versement saisi : une autre personne le confirme',
      });
    }
    if (geste === 'versement_accorder' || geste === 'mois_accorder') {
      await deciderVersement({ ...vu, receipt: t('ligne'), decision: 'approve' });
      return repondre(
        geste === 'mois_accorder'
          ? { dit: 'Confirmé : l’avance peut partir', suite: 'Une paie en préparation est à générer de nouveau.' }
          : { dit: 'Confirmé : l’écriture est passée' },
      );
    }

    if (!vu.reason) return manque('Dites pourquoi : le motif reste au dossier.');
    if (geste === 'mois_regle') {
      await saisirVersement({ ...vu, kind: 'Mois regle', amount: '0', received_on: t('recu_le') });
      return repondre({ dit: 'C’est noté : une autre personne le confirme', suite: 'D’ici là, l’avance ne part pas.' });
    }
    if (geste === 'refuser') {
      await deciderAbsence({ ...vu, decision: 'reject' });
      return repondre({ dit: 'Absence refusée : rien ne change' });
    }
    if (geste === 'annuler') {
      const a = await demanderCorrection({ ...vu, cancelled: 1 });
      return repondre({
        dit: a.status === 'Annulee' ? 'Demande annulée : rien n’a changé' : 'Annulation demandée : la direction décide',
      });
    }
    if (geste === 'correction_refuser') {
      await deciderCorrection({ ...vu, decision: 'reject' });
      return repondre({ dit: 'Correction refusée : les dates tiennent' });
    }
    if (geste === 'versement_refuser' || geste === 'versement_annuler' || geste === 'mois_annuler') {
      const annule = geste !== 'versement_refuser';
      await deciderVersement({
        ...vu,
        receipt: t('ligne'),
        decision: annule ? 'cancel' : 'reject',
        on_statement: coche('releve'),
      });
      return repondre({
        dit:
          geste === 'versement_annuler'
            ? 'Ligne annulée : son écriture est contre-passée'
            : annule
              ? 'Ligne annulée : l’avance de ce mois attend de nouveau'
              : 'Ligne refusée',
      });
    }
    return manque('Requête invalide.');
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/absences/geste]', geste, e.type);
      // Sans réponse, la fiche existe peut-être, avec ses pièces : on ne les retire que sur un refus.
      for (const piece of deposees) await retirerPiece(piece);
      return repondre(direRefusAbsence(e, geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/absences/geste]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
