import type { APIRoute } from 'astro';
import {
  direIdentite,
  direRetour,
  direRefusVacataire,
  ecrireFiche,
  engagerVacataire,
  fixerFin,
  getDossierVacataire,
  getFichesPaiement,
  jourFr,
  lireIfu,
  reengagerVacataire,
  RefusServeur,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const JOUR = /^\d{4}-\d{2}-\d{2}$/;
const IFU =
  'L’IFU a treize chiffres, recopiés de l’attestation fiscale. Sans lui, pas de facture normalisée, donc pas de paiement. Rien n’est parti.';

/** Ce que la fiche dit de la façon de payer : le mode, et les seuls champs que ce mode montre. */
const paiement = (t: Record<string, string>): Record<string, string | null> => ({
  payment_mode: t.mode || null,
  ...(t.mode === 'Bank'
    ? { bank_name: t.banque || null, bank_ac_no: t.compte || null, iban: t.iban || null }
    : t.mode === 'Mobile Money'
      ? { mobile_money_operator: t.operateur || null, mobile_money_number: t.numero || null }
      : {}),
});

/** Engager, compléter la fiche de paiement, fixer la fin. Deux écritures font une personne : l'écran dit laquelle a pris. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const t: Record<string, string> = Object.fromEntries(Object.entries(lu ?? {}).map(([cle, v]) => [cle, texte(v)]));
  const refus = (error: string) => repondre({ error }, 400);
  try {
    if (t.geste === 'engager') {
      const manque = ['prenom', 'nom', 'adresse', 'genre', 'naissance', 'filiere', 'debut'].find((cle) => !t[cle]);
      if (manque) return refus('Il manque une information. Rien n’est parti.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t.adresse)) return refus('Cette adresse e-mail n’est pas complète.');
      const ifu = lireIfu(t.ifu ?? '');
      if (!ifu) return refus(IFU);
      if (![t.naissance, t.debut].every((j) => JOUR.test(j)) || t.naissance >= t.debut)
        return refus('Vérifiez la date de naissance et la date de début.');
      if (!t.fin && lu.sansFin !== true) return refus('Donnez la date de fin, ou cochez « pas encore connue ».');
      if (t.fin && t.fin < t.debut)
        return refus(`La fin doit venir après le début, le ${jourFr(t.debut)}. Rien n’a changé.`);
      const { status } = await engagerVacataire({
        prenom: t.prenom,
        nom: t.nom,
        adresse: t.adresse,
        genre: t.genre,
        naissance: t.naissance,
        telephone: t.telephone,
        debut: t.debut,
        fin: t.fin,
      });
      const { dit, reste } = direIdentite(status);
      const nom = `${t.prenom} ${t.nom}`;
      // Le dossier existe : quoi qu'il arrive à la fiche, un second engagement serait une erreur. On le dit.
      const fiche = await ecrireFiche(null, {
        nom_complet: nom,
        contact_email: t.adresse,
        contact_tel: t.telephone || null,
        composante: t.filiere,
        ifu,
        grade: t.grade || null,
      }).then(
        () => '',
        (e) =>
          `${nom} : l’engagement est fait, la fiche de paiement ne l’est pas. ${
            (e instanceof RefusServeur && e.raison) || 'Le serveur n’a pas répondu.'
          } Ne l’engagez pas une seconde fois : complétez sa fiche, dans « À régler ».`,
      );
      return repondre({ dit, suite: [fiche, reste].filter(Boolean).join(' ') || undefined });
    }
    if (t.geste === 'fiche') {
      const ifu = lireIfu(t.ifu ?? '');
      if (!t.nom || !t.adresse || !t.filiere) return refus('Il manque une information. Rien n’est parti.');
      if (!ifu) return refus(IFU);
      // Deux onglets, ou deux personnes de la RH : la fiche est peut-être née depuis que la page a été lue.
      const deja = t.fiche || (await getFichesPaiement()).find((f) => f.contact_email === t.adresse)?.name || null;
      if (deja && !t.fiche)
        return repondre(
          { recharger: true, error: `Cette personne a déjà une fiche, ${deja}. Rechargez la page, puis ouvrez-la.` },
          400,
        );
      if (deja && !t.lu) return refus('Requête invalide.');
      await ecrireFiche(
        deja,
        {
          nom_complet: t.nom,
          contact_email: t.adresse,
          composante: t.filiere,
          ifu,
          grade: t.grade || null,
          ...paiement(t),
        },
        t.lu,
      );
      return repondre({ dit: 'Fiche de paiement enregistrée' });
    }
    if (t.geste === 'fixer_fin') {
      if (!t.dossier || !t.lu || !JOUR.test(t.fin ?? ''))
        return refus('Donnez la date du dernier jour. Rien n’est parti.');
      const dossier = await getDossierVacataire(t.dossier);
      if (!dossier) return refus('Ce dossier n’est pas celui d’un vacataire. Rien n’a changé.');
      if (t.fin < (dossier.date_of_joining ?? ''))
        return refus(`La fin doit venir après le début, le ${jourFr(dossier.date_of_joining)}. Rien n’a changé.`);
      await fixerFin(t.dossier, t.fin, t.lu);
      return repondre({ dit: `Fin fixée au ${jourFr(t.fin)} : l’accès sera coupé dans la nuit qui suit` });
    }
    if (t.geste === 'reengager') {
      if (!t.dossier || ![t.debut, t.fin].every((j) => JOUR.test(j ?? '')))
        return refus('Donnez le début et le dernier jour du nouveau contrat. Rien n’est parti.');
      const { status } = await reengagerVacataire(t.dossier, t.debut, t.fin);
      const { suite, refus: aRefaire } = direRetour(status);
      // Le tiroir reste ouvert, avec ses dates : le même envoi, refait, ne renvoie que l'avis au campus.
      if (aRefaire) return repondre({ error: aRefaire }, 502);
      return repondre({ dit: `Réengagé jusqu’au ${jourFr(t.fin)} : même dossier, même fiche, même compte`, suite });
    }
    if (t.geste === 'renvoyer_avis') {
      const dossier = t.dossier ? await getDossierVacataire(t.dossier) : null;
      if (dossier?.status === 'Left')
        return refus('Ce contrat est fini : rechargez la page, puis choisissez « Réengager ». Rien n’est parti.');
      if (!dossier?.date_of_joining || !dossier.contract_end_date)
        return refus('Fixez d’abord la fin de ce contrat. Rien n’est parti.');
      // La même date de fin : le serveur renvoie l'avis, et ne change rien d'autre.
      const { status } = await reengagerVacataire(t.dossier, dossier.date_of_joining, dossier.contract_end_date);
      const { suite, refus: aRefaire } = direRetour(status);
      if (aRefaire) return repondre({ error: aRefaire }, 502);
      return repondre({ dit: suite ? 'Avis renvoyé' : 'Le campus a rouvert son accès', suite });
    }
    return refus('Requête invalide.');
  } catch (e) {
    console.error('[api/vacataires/personne]', t.geste, e instanceof Error ? e.message : 'erreur inconnue');
    if (e instanceof RefusServeur && e.status < 500)
      return repondre(direRefusVacataire(e, t.geste), e.status === 403 ? 403 : 400);
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
