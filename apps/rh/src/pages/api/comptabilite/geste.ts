import type { APIRoute } from 'astro';
import { lirePiece, RefusServeur, repondre } from '@emela/shared/rh-data';
import { direFaitCompta, direRefusCompta, faireGesteCompta, gesteComptaComplet } from '@emela/shared/comptabilite';
import type { CorpsCompta } from '@emela/shared/comptabilite';

export const prerender = false;

const TEXTES = [
  'fournisseur', 'objet', 'autre', 'montant', 'jour', 'numero', 'precision', 'avant', 'depense', 'reste', 'moyen', 'banque', 'caisse',
  'reference', 'tiroir', 'paiement', 'devenu', 'motif', 'nom', 'telephone', 'ifu', 'note', 'mois', 'lu', 'vues',
  'ligne', 'pieces', 'empreinte', 'exercice', 'demande', 'du', 'au', 'champ',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const RIEN = 'Rien n’est parti.';

/** Un geste de la comptabilité. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const geste = lu?.geste;
  const corps: CorpsCompta = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.confirme = lu?.confirme === true;
  // « 100 000 » : on ôte les espaces, on refuse le reste. Une virgule deviendrait cent fois la somme.
  corps.montant = corps.montant?.replace(/\s/g, '');
  if (corps.montant && !/^[1-9]\d{0,8}$/.test(corps.montant))
    return repondre({ error: `Écrivez le montant en francs entiers, en chiffres seulement. ${RIEN}` }, 400);
  if (geste === 'saisir_depense') {
    const piece = lirePiece(lu?.piece);
    if ('refus' in piece)
      return repondre(
        { error: lu?.piece ? `${piece.refus} ${RIEN}` : `Joignez la facture : un PDF, ou une photo. ${RIEN}` },
        400,
      );
    corps.contenu = lu.piece.contenu;
  }
  if (geste === 'ecrire_releve') corps.contenu = texte(lu?.piece?.contenu) || undefined;
  if (!gesteComptaComplet(geste, corps)) return repondre({ error: `Il manque une information. ${RIEN}` }, 400);
  try {
    return repondre(direFaitCompta(geste, await faireGesteCompta(geste, corps), corps));
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    // Le journal ne reçoit que le geste et le code : ni nom, ni montant.
    console.error(
      '[api/comptabilite/geste]',
      geste,
      e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse',
    );
    if (refus) return repondre(direRefusCompta(refus, geste), refus.status === 403 ? 403 : 400);
    return repondre(
      {
        error: 'Le serveur n’a pas répondu. Rechargez la page et regardez si c’est fait, avant de recommencer.',
        recharger: true,
      },
      502,
    );
  }
};
