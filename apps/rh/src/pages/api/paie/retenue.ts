import type { APIRoute } from 'astro';
import {
  annulerVersement,
  changerRetenue,
  deciderEtape,
  deciderRetenue,
  deposerPiece,
  direDejaNote,
  direDeMois,
  direMois,
  direRefusRetenue,
  francs,
  getRetenues,
  lirePiece,
  RefusServeur,
  rendrePiece,
  repondre,
  repondreRefus,
  retirerPiece,
  saisirRetenue,
  SANS_CONFIRMATION,
  verserParCheque,
  verserRetenue,
} from '@emela/shared/rh-data';
import type { PieceDeposee } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** « 44 000 » se lit 44000 ; « 44.000 » est refusé : ce serait 44 francs. */
const somme = (v: unknown): number => {
  const chiffres = texte(v).replace(/\s/g, '');
  return /^\d{1,12}$/.test(chiffres) ? Number(chiffres) : NaN;
};
/** Un mois en deux listes : « 2027-02 », '' s'il est vide, `null` s'il est à moitié choisi. */
const leMois = (lu: any, nom: string): string | null => {
  const [a, m] = [texte(lu?.[`${nom}_a`]), texte(lu?.[`${nom}_m`])];
  if (!a && !m) return '';
  return /^\d{4}$/.test(a) && /^(0[1-9]|1[0-2])$/.test(m) ? `${a}-${m}` : null;
};
/** « 0045004 » à « 0045006 » : trois numéros, qui gardent leurs zéros. Plus de cent, c'est un autre carnet. */
function sautes(du: string, au: string): string[] | null {
  if (!/^\d{1,18}$/.test(du) || !/^\d{1,18}$/.test(au)) return null;
  const n = Number(BigInt(au) - BigInt(du)) + 1;
  return n < 1 || n > 100
    ? null
    : Array.from({ length: n }, (_, i) => String(BigInt(du) + BigInt(i)).padStart(du.length, '0'));
}
const manque = (error: string) => repondre({ error: `${error} Rien n’est parti.` }, 400);

/** La pièce d'une retenue ou d'un de ses changements. On la nomme par la fiche, jamais par l'adresse du fichier. */
export const GET: APIRoute = async ({ url, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const demande = url.searchParams.get('piece');
  try {
    const { retenues } = await getRetenues();
    const fiche = retenues.flatMap((r) => [r, ...r.steps]).find((f) => f.name === demande);
    if (!fiche?.document) return repondre({ error: 'Cette retenue n’a pas de pièce.' }, 404);
    return await rendrePiece(fiche.document);
  } catch (e) {
    return repondreRefus(e, 'api/paie/retenue', 'La pièce n’a pas pu être lue.');
  }
};

/** Où l'argent d'un bénéficiaire est versé : seuls les champs de son mode partent. */
const leCompte = (t: (cle: string) => string) => {
  const mode = t('mode');
  return {
    payee_mode: mode || undefined,
    payee_bank: mode === 'Bank' ? t('banque') : mode === 'Mobile Money' ? t('operateur') : undefined,
    payee_account: mode === 'Bank' ? t('compte') : mode === 'Mobile Money' ? t('numero_mobile') : undefined,
  };
};

/** Un geste sur une retenue, ou sur ce qu'on en verse. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const t = (cle: string) => texte(lu?.[cle]);
  const geste = t('geste');
  let deposee: PieceDeposee | null = null;
  const joindre = async (nom: string): Promise<string | undefined> => {
    if (!lu?.piece) return undefined;
    const piece = lirePiece(lu.piece);
    if ('refus' in piece) throw new RefusServeur('piece', 400, `${piece.refus} Rien n’est parti.`);
    deposee = await deposerPiece(piece, nom);
    return deposee.file_url;
  };

  try {
    if (geste === 'saisir') {
      const [sorte, employee, motif] = [t('sorte'), t('employee'), t('motif')];
      const pret = sorte === 'Pret';
      if (!employee) return manque('Choisissez d’abord la personne, dans la liste sous son nom.');
      if (!sorte) return manque('Choisissez la sorte de retenue.');
      const parMois = somme(lu?.montant);
      if (!(parMois > 0)) return manque('Écrivez le montant par mois, en francs entiers, sans point ni virgule.');
      const total = t('total') ? somme(lu.total) : 0;
      if (Number.isNaN(total) || (pret && !total))
        return manque(`Écrivez ${pret ? 'la somme prêtée' : 'le total'}, en francs entiers, sans point ni virgule.`);
      const [debut, fin] = [leMois(lu, 'debut'), leMois(lu, 'fin')];
      if (!debut) return manque('Choisissez le premier mois de paie.');
      if (fin === null) return manque('Choisissez le dernier mois en entier, ou laissez-le vide.');
      if (['Pension', 'Saisie'].includes(sorte) && !lu.piece)
        return manque('Joignez le jugement ou l’acte : une pension ou une saisie ne se retient pas sans lui.');
      const r = await saisirRetenue({
        employee,
        kind: sorte,
        monthly_amount: parMois,
        total_amount: total || undefined,
        first_month: debut,
        last_month: fin || undefined,
        reason: motif,
        document: await joindre(`piece-retenue-${debut}`),
        payee_name: pret ? undefined : t('beneficiaire'),
        ...(pret ? {} : leCompte(t)),
        takeover_paid_on: pret && lu.deja === true ? t('verse_le') : undefined,
      });
      return repondre({ dit: `Retenue saisie, ${francs(r.monthly_amount)} par mois : une autre personne l’approuve` });
    }

    if (geste === 'changer') {
      const [retenue, action, mois] = [t('retenue'), t('changement'), leMois(lu, 'depuis')];
      if (!retenue || !action) return manque('Choisissez ce qui change.');
      if (!mois) return manque('Choisissez le premier mois du changement.');
      const montant = action === 'Montant' ? somme(lu.montant) : 0;
      if (action === 'Montant' && !(montant > 0))
        return manque('Écrivez le nouveau montant, en francs entiers, sans point ni virgule.');
      await changerRetenue({
        retenue,
        action,
        from_month: mois,
        reason: t('motif'),
        monthly_amount: montant || undefined,
        document: await joindre(`piece-retenue-${mois}`),
      });
      return repondre({
        dit: 'Changement demandé : une autre personne l’approuve',
        suite: `Rien ne change encore. D’ici l’accord, la paie retient comme avant, même celle ${direDeMois(mois)}.`,
      });
    }

    if (geste === 'renoncer') {
      if (!t('retenue')) return manque('Requête invalide.');
      await changerRetenue({
        retenue: t('retenue'),
        action: 'Renoncer',
        reason: t('motif'),
        document: await joindre('piece-abandon'),
      });
      return repondre({
        dit: 'Abandon demandé : une autre personne l’approuve',
        suite: 'Rien ne change encore. D’ici l’accord, ne versez pas ce prêt.',
      });
    }

    if (geste === 'corriger_compte') {
      if (!t('retenue')) return manque('Requête invalide.');
      if (!lu.piece) return manque('Joignez le papier qui porte ce compte : la personne qui approuve le compare.');
      await changerRetenue({
        retenue: t('retenue'),
        action: 'Beneficiaire',
        reason: t('motif'),
        document: await joindre('piece-compte'),
        ...leCompte(t),
      });
      return repondre({
        dit: 'Compte à corriger : une autre personne l’approuve',
        suite: 'Rien ne change encore. D’ici l’accord, ne versez pas à l’ancien compte.',
      });
    }

    if (/^(approuver|rejeter)(_etape)?$/.test(geste)) {
      const [nom, vu, motif] = [t('nom'), t('vu'), t('motif')];
      if (!nom || !vu) return manque('Requête invalide.');
      const oui = geste.startsWith('approuver');
      if (!oui && !motif) return manque('Dites pourquoi : le motif reste au dossier.');
      const decision = oui ? 'approve' : 'reject';
      if (geste.endsWith('_etape')) {
        await deciderEtape(nom, decision, vu, motif || undefined);
        return repondre(
          oui && t('compte')
            ? { dit: 'Compte corrigé : ce qui n’est pas encore versé y partira' }
            : oui
              ? {
                  dit: 'Changement approuvé',
                  suite: 'Une paie en préparation ne le sait pas encore : la paie la génère de nouveau.',
                }
              : { dit: 'Changement rejeté : la retenue continue comme avant' },
        );
      }
      const r = await deciderRetenue(nom, decision, vu, motif || undefined);
      if (!oui) return repondre({ dit: 'Retenue rejetée : rien n’est retenu' });
      return repondre(
        r.state === 'A verser'
          ? {
              dit: 'Prêt approuvé',
              suite:
                'L’argent n’est pas encore donné. Une troisième personne le verse, plus bas dans cette page ; la retenue commence après.',
            }
          : { dit: `Retenue approuvée, à partir de ${direMois(r.starts_on ?? r.first_month)}` },
      );
    }

    if (geste === 'verser') {
      const v = { type: t('type'), piece: t('fiche'), vu: t('vu'), date: t('date') || undefined };
      if (!v.type || !v.piece || !v.vu) return manque('Requête invalide.');
      let rep;
      if (t('mode') === 'Cheque') {
        const numero = t('cheque').replace(/\s/g, '');
        if (!/^\d{1,18}$/.test(numero)) return manque('Écrivez le numéro du chèque, en chiffres.');
        const du = t('saute_du');
        const perdus = du ? sautes(du, t('saute_au') || du) : [];
        if (!perdus) return manque('Les numéros sautés s’écrivent en chiffres, du premier au dernier, cent au plus.');
        if (perdus.length && !t('saute_motif')) return manque('Dites ce que sont devenus les chèques sautés.');
        rep = await verserParCheque({
          ...v,
          numero,
          sautes: perdus.map((number) => ({ number, reason: t('saute_motif') })),
          carnets: t('carnet_motif') ? [{ number: numero, reason: t('carnet_motif') }] : [],
        });
      } else {
        const frais = t('frais').replace(/\s/g, '');
        if (frais && !/^\d{1,9}$/.test(frais))
          return manque('Écrivez les frais en francs entiers, en chiffres seulement.');
        rep = await verserRetenue({
          ...v,
          reference: t('reference') || undefined,
          frais,
          tiroir: t('tiroir') || undefined,
          memeVirement: lu.meme === true,
        });
      }
      const ecriture = rep.journal_entry ?? rep.journal_entries?.join(', ') ?? '';
      if (rep.status === 'already_paid')
        return repondre({
          suite: direDejaNote(ecriture, t('mode') === 'Cash'),
        });
      return repondre({ dit: `Versement noté : écriture ${ecriture}` });
    }

    if (geste === 'annuler_versement') {
      const [type, piece, ecriture, motif] = [t('type'), t('fiche'), t('ecriture'), t('motif')];
      if (!type || !piece || !ecriture) return manque('Requête invalide.');
      if (!motif) return manque('Dites pourquoi : le motif reste dans l’écriture.');
      await annulerVersement({
        type,
        piece,
        ecriture,
        motif,
        date: t('date') || undefined,
        releve: lu.releve === true,
        tiroir: t('tiroir') || undefined,
      });
      return repondre({
        dit: 'Versement annulé',
        suite:
          'À verser de nouveau. Si l’argent est parti, notez-le sans le renvoyer. Une autre personne paiera peut-être : dites-le-lui.',
      });
    }
    return manque('Requête invalide.');
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/paie/retenue]', geste, e.type);
      // Sans réponse, la fiche existe peut-être, avec sa pièce : on ne la retire que sur un refus.
      await retirerPiece(deposee);
      return repondre(direRefusRetenue(e, geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/paie/retenue]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    const debut = geste === 'verser' ? 'Ne donnez pas d’argent avant d’avoir vérifié. ' : '';
    return repondre({ error: debut + SANS_CONFIRMATION, recharger: true }, 502);
  }
};
