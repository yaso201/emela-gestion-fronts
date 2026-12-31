import type { APIRoute } from 'astro';
import { lireIfu, repondre as json, repondreRefus, saveBeneficiaire } from '@emela/shared/rh-data';

export const prerender = false;

const TYPES = new Set(['Vacataire', 'Prestataire']);

/** Création / mise à jour d'un bénéficiaire externe (REST `Beneficiaire Externe` + CSRF).
 *  Le back reste l'autorité : DocPerm (HR User c/w, Director lecture) + validate()
 *  (nom et IFU requis ; composante requise si Vacataire).
 *  Ici on ne fait que relayer avec la session — AUCUNE identité client-fournie,
 *  AUCUN champ d'accès/compte (frontière O2, DEC-40). */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return json({ error: 'Non authentifié.' }, 401);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Requête invalide.' }, 400);
  }

  if (!TYPES.has(body?.type_beneficiaire)) return json({ error: 'Type de bénéficiaire invalide.' }, 400);
  if (!String(body?.nom_complet ?? '').trim()) return json({ error: 'Le nom / la raison sociale est requis.' }, 400);

  const ifu = lireIfu(String(body.ifu ?? ''));
  if (!ifu)
    return json(
      {
        error: 'L’IFU a treize chiffres. Sans lui, pas de facture normalisée, donc pas de paiement. Rien n’est parti.',
      },
      400,
    );
  // Le serveur le demande aussi, mais d'une fiche à compléter il ne dit pas pourquoi.
  if (body.type_beneficiaire === 'Vacataire' && !String(body.contact_email ?? '').trim())
    return json({ error: 'Un vacataire a une adresse e-mail : elle l’empêche de certifier ses propres heures.' }, 400);

  // Allowlist stricte des champs relayés — jamais statut_beneficiaire à la création
  // (défaut back = Actif), jamais reference_supplier_uf (peuplée par la transmission),
  // jamais un champ d'accès/compte (inexistant sur le doctype).
  const input = {
    name: body.name ? String(body.name) : undefined,
    type_beneficiaire: body.type_beneficiaire as 'Vacataire' | 'Prestataire',
    nom_complet: String(body.nom_complet).trim(),
    ifu,
    npi: String(body.npi ?? '').trim(),
    contact_email: String(body.contact_email ?? '').trim(),
    contact_tel: String(body.contact_tel ?? '').trim(),
    composante: String(body.composante ?? '').trim(),
    discipline: String(body.discipline ?? '').trim(),
    modified: body.name ? String(body.modified ?? '') : undefined,
  };
  if (input.name && !input.modified) return json({ error: 'Requête invalide.' }, 400);

  try {
    await saveBeneficiaire(input);
    return json({ dit: input.name ? 'Fiche mise à jour' : 'Fiche créée' });
  } catch (e) {
    return repondreRefus(e, 'api/beneficiaires/save', 'La fiche n’a pas été enregistrée.');
  }
};
