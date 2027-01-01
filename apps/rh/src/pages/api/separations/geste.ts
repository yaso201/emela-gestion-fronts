import type { APIRoute } from 'astro';
import {
  deciderAnnulation,
  deciderBeneficiaire,
  deciderDepart,
  deciderSolde,
  demanderAnnulation,
  demanderBeneficiaire,
  demanderDepart,
  deposerPiece,
  direRefusDepart,
  getDepart,
  imprimerDocument,
  jourFr,
  lirePiece,
  RefusServeur,
  repondre,
  retirerPiece,
  reprendrePersonne,
  saisirSolde,
  SANS_CONFIRMATION,
  SORTES_SOLDE,
} from '@emela/shared/rh-data';
import type { DocumentDepart, LigneSaisie, PieceDeposee, SorteSolde } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** « 44 000 » se lit 44000 ; « 44.000 » est refusé : ce serait 44 francs. */
const somme = (v: string): number => {
  const chiffres = v.replace(/\s/g, '');
  return !chiffres ? 0 : /^\d{1,12}$/.test(chiffres) ? Number(chiffres) : NaN;
};
const manque = (error: string) => repondre({ error: `${error} Rien n’est parti.` }, 400);
const OUI_NON = ['oui', 'non'];
const DOCUMENTS: Record<string, [DocumentDepart, string]> = {
  certificat: ['certificate', 'Certificat fait : ouvrez-le pour l’imprimer'],
  recu: ['receipt', 'Reçu fait : ouvrez-le pour l’imprimer'],
  lettre: ['claim', 'Lettre faite : ouvrez-la pour l’imprimer'],
};

/** Un geste sur un départ, ou sur son solde. Le serveur décide de tout ; ici, on traduit. */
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
  const vu = { depart: t('depart'), seen: t('vu'), reason: t('motif') || undefined };

  try {
    if (geste === 'demander') {
      const [employee, sorte, jour, motif] = ['employee', 'sorte', 'dernier_jour', 'motif'].map(t);
      if (!employee) return manque('Choisissez d’abord la personne, dans la liste sous son nom.');
      if (!sorte) return manque('Choisissez la sorte de départ.');
      if (!jour) return manque('Écrivez le dernier jour travaillé.');
      if (!lu.piece) return manque('Joignez la pièce : la lettre, le contrat ou l’acte.');
      const d = await demanderDepart({
        employee,
        departure_type: sorte,
        last_day: jour,
        reason: motif,
        document: await joindre(lu.piece, 'piece-depart'),
        authorization: await joindre(t('autorisation'), 'piece-autorisation'),
      });
      return repondre({
        dit: 'Départ enregistré : la direction décide',
        suite: `Rien ne change avant son accord. À décider par ${d.deciders.join(', ')}.`,
      });
    }
    if (!vu.depart || !vu.seen) return manque('Requête invalide.');

    if (geste === 'accorder') {
      const d = await deciderDepart({
        ...vu,
        decision: 'approve',
        close_access_now: lu.fermer === true ? 1 : 0,
        settle_loans: lu.prets === true ? 1 : 0,
      });
      return repondre({
        dit: `Départ accordé, au ${jourFr(d.last_day)}`,
        suite: 'La paie saisit maintenant le solde de tout compte. Une paie en préparation est à générer de nouveau.',
      });
    }
    if (geste === 'refuser') {
      if (!vu.reason) return manque('Dites pourquoi : le motif reste au dossier.');
      await deciderDepart({ ...vu, decision: 'reject' });
      return repondre({ dit: 'Départ refusé : rien ne change' });
    }

    if (geste === 'saisir_solde') {
      const lignes: LigneSaisie[] = [];
      for (const [sorte, nom] of Object.entries(SORTES_SOLDE) as [SorteSolde, string][]) {
        const montant = somme(t(`${sorte}_montant`));
        if (Number.isNaN(montant)) return manque(`${nom} : écrivez des francs entiers, sans point ni virgule.`);
        if (!montant) continue;
        const exonere = somme(t(`${sorte}_exonere`));
        if (Number.isNaN(exonere)) return manque(`${nom} : la part exonérée s’écrit en francs entiers.`);
        // Un oubli n'est pas un « non » : la personne répond aux deux questions.
        const [impose, cotise] = [t(`${sorte}_impose`), t(`${sorte}_cotise`)];
        if (!OUI_NON.includes(impose)) return manque(`${nom} : dites si la somme est imposée.`);
        if (!OUI_NON.includes(cotise)) return manque(`${nom} : dites si la somme est soumise à la CNSS.`);
        lignes.push({
          kind: sorte,
          label: sorte === 'Autre' ? t('Autre_libelle') : undefined,
          days: Number(t(`${sorte}_jours`).replace(',', '.')) || 0,
          amount: montant,
          taxable: impose === 'oui' ? 1 : 0,
          social: cotise === 'oui' ? 1 : 0,
          exempt_amount: exonere,
          source: t('source'),
        });
      }
      if (!lignes.length && lu.rien !== true)
        return manque('Écrivez au moins une somme, ou cochez « Rien à ajouter au dernier salaire ».');
      if (lignes.length && lu.rien === true)
        return manque('Vous avez coché « Rien à ajouter », et écrit une somme : gardez l’un des deux.');
      const avant = await getDepart(vu.depart);
      const calcul = (lignes.length && (await joindre(lu.piece, 'piece-solde'))) || avant.lines[0]?.document;
      if (lignes.length && !calcul) return manque('Joignez le calcul de ces montants.');
      const payeur = (await joindre(t('piece_beneficiaire'), 'piece-beneficiaire')) ?? avant.payee_document;
      await saisirSolde({
        ...vu,
        lines: lignes.map((l) => ({ ...l, document: calcul })),
        payee_name: t('beneficiaire') || undefined,
        payee_document: t('beneficiaire') ? (payeur ?? undefined) : undefined,
      });
      return repondre({ dit: 'Solde saisi : une autre personne l’approuve' });
    }
    if (geste === 'approuver_solde') {
      await deciderSolde({ ...vu, decision: 'approve' });
      return repondre({
        dit: 'Solde approuvé',
        suite: 'Il part sur la dernière paie, ou sur la première encore ouverte : la paie la génère de nouveau.',
      });
    }
    if (geste === 'renvoyer_solde' || geste === 'rouvrir_solde') {
      if (!vu.reason) return manque('Dites pourquoi : la personne qui a saisi le solde le lit.');
      await deciderSolde({ ...vu, decision: geste === 'renvoyer_solde' ? 'reject' : 'reopen' });
      return repondre({ dit: 'Solde à reprendre : la paie le saisit de nouveau' });
    }

    if (geste === 'beneficiaire') {
      if (!t('beneficiaire') || !t('piece_beneficiaire')) return manque('Écrivez à qui verser, et joignez sa pièce.');
      await demanderBeneficiaire({
        ...vu,
        payee_name: t('beneficiaire'),
        payee_document: await joindre(t('piece_beneficiaire'), 'piece-beneficiaire'),
      });
      return repondre({
        dit: 'Correction demandée : une autre personne l’accorde',
        suite: 'D’ici là, rien ne se paie.',
      });
    }
    if (geste === 'beneficiaire_accorder' || geste === 'beneficiaire_refuser') {
      const oui = geste === 'beneficiaire_accorder';
      const d = await deciderBeneficiaire({ ...vu, decision: oui ? 'approve' : 'reject' });
      return repondre({ dit: `À verser à ${d.payee_name}` });
    }

    if (geste === 'annuler') {
      if (!vu.reason) return manque('Dites pourquoi : le motif reste au dossier.');
      const d = await demanderAnnulation(vu);
      return repondre({
        dit: d.status === 'Annule' ? 'Départ annulé : rien n’a changé' : 'Annulation demandée : la direction décide',
      });
    }
    if (geste === 'annulation_accorder' || geste === 'annulation_refuser') {
      const oui = geste === 'annulation_accorder';
      await deciderAnnulation({ ...vu, decision: oui ? 'approve' : 'reject' });
      return repondre({
        dit: oui ? 'Départ annulé : la personne reste' : 'Le départ tient',
        suite: oui
          ? 'Le contrat, la fiche, le compte et l’équipe sont revenus. Les congés annulés, eux, se redemandent. Une paie en préparation est à générer de nouveau.'
          : undefined,
      });
    }
    if (geste === 'reprendre') {
      if (!t('debut')) return manque('Écrivez le premier jour du nouveau contrat.');
      const d = await reprendrePersonne({ ...vu, start_date: t('debut') });
      return repondre({
        dit: 'Contrat neuf ouvert, en brouillon',
        suite: `Il attend sa signature à la page « Contrats » : ${d.new_contract}. L’ancien garde sa date de fin.`,
      });
    }
    if (DOCUMENTS[t('document')] && geste === 'imprimer') {
      const [kind, dit] = DOCUMENTS[t('document')];
      await imprimerDocument({ ...vu, kind });
      return repondre({ dit });
    }
    return manque('Requête invalide.');
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/separations/geste]', geste, e.type);
      // Sans réponse, la fiche existe peut-être, avec ses pièces : on ne les retire que sur un refus.
      for (const piece of deposees) await retirerPiece(piece);
      return repondre(direRefusDepart(e, geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/separations/geste]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
