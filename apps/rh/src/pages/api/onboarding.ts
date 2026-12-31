import type { APIRoute } from 'astro';
import {
  activerContrat,
  completerFiche,
  corrigerContrat,
  demanderNumero,
  direRefusEmbauche,
  embaucher,
  provisionUser,
  RefusServeur,
  repondre,
  rouvrirContrat,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** « 300 000 » se lit 300000 ; « 300.000 » est refusé : ce serait 300 francs. */
const somme = (v: unknown): number => {
  const chiffres = texte(v).replace(/\s/g, '');
  return /^\d{1,12}$/.test(chiffres) ? Number(chiffres) : NaN;
};
const manque = (error: string) => repondre({ error: `${error} Rien n’est enregistré.` }, 400);

/** Ce que la page écrit sur la fiche, sous le nom que le serveur lui donne. */
const FICHE: Record<string, string> = {
  courriel: 'company_email',
  telephone: 'cell_number',
  cnss: 'custom_cnss_number',
  ifu: 'custom_ifu',
  mode: 'salary_mode',
  banque: 'bank_name',
  compte: 'bank_ac_no',
  operateur: 'custom_mobile_money_operator',
  numero_mobile: 'custom_mobile_money_number',
  fonction: 'custom_affiliation_type',
  categorie: 'custom_salary_category',
};
const laFiche = (lu: any): Record<string, string> =>
  Object.fromEntries(
    Object.entries(FICHE)
      .filter(([champ]) => typeof lu?.[champ] === 'string')
      .map(([champ, nom]) => [nom, texte(lu[champ])]),
  );

/** Créer un compte, ou un geste d'une embauche. Le serveur vérifie le rôle, et que deux personnes signent. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  if (!lu) return repondre({ error: 'Requête invalide.' }, 400);
  const t = (cle: string) => texte(lu[cle]);
  const geste = t('geste');
  if (!geste) return creerCompte(lu);

  try {
    const [nom, vu] = [t('nom'), t('vu')];
    const contrat = { name: nom, base_salary: Number(lu.salaire_lu), modified: vu };
    if (geste === 'numero') {
      if (!t('fiche')) return manque('Requête invalide.');
      await demanderNumero(t('fiche'));
      return repondre({
        dit: 'Redemandé au campus',
        suite: 'La réponse arrive en quelques minutes. La paie ne l’attend pas.',
      });
    }
    if (!nom) return manque('Requête invalide.');

    if (geste === 'creer' || geste === 'corriger') {
      const salaire = somme(lu.salaire);
      if (!(salaire > 0)) return manque('Écrivez le salaire de base, en francs entiers, sans point ni virgule.');
      if (!t('sorte') || !t('debut')) return manque('Donnez la sorte de contrat et son premier jour.');
      if (t('sorte') === 'CDD' && !t('fin')) return manque('Un CDD a un dernier jour : donnez-le.');
      const termes = {
        contract_type: t('sorte'),
        start_date: t('debut'),
        end_date: t('fin'),
        base_salary: salaire,
        work_permit_number: t('permis'),
      };
      if (geste === 'corriger') {
        await corrigerContrat({ ...contrat, terms: termes });
        return repondre({ dit: 'Contrat corrigé : une autre personne l’approuve' });
      }
      const e = await embaucher({
        name: nom,
        gender: t('genre'),
        date_of_birth: t('naissance'),
        person: laFiche(lu),
        contract: termes,
        former: t('ancien') || undefined,
        homonym: lu.homonyme === true ? 1 : undefined,
      });
      return repondre({
        dit: `Dossier ${e.employee} créé`,
        suite:
          'Le contrat attend l’accord d’une autre personne. Tant qu’il n’est pas approuvé, la personne n’est pas payée.',
      });
    }
    if (geste === 'completer') {
      await completerFiche({ name: nom, person: laFiche(lu), modified: vu });
      return repondre({ dit: 'Fiche complétée' });
    }
    if (!vu || !(contrat.base_salary > 0)) return manque('Requête invalide.');
    if (geste === 'activer') {
      await activerContrat({ ...contrat, salary_category: t('categorie_lue') });
      return repondre({ dit: 'Contrat approuvé : la prochaine paie le lit' });
    }
    if (geste === 'rouvrir') {
      await rouvrirContrat(contrat);
      return repondre({
        dit: 'Contrat remis au brouillon',
        suite: 'Corrigez-le maintenant : tant qu’une autre personne ne l’a pas approuvé de nouveau, il n’est pas payé.',
      });
    }
    return manque('Requête invalide.');
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/onboarding]', geste, e.type);
      return repondre(direRefusEmbauche(e), e.status === 403 ? 403 : 400);
    }
    console.error('[api/onboarding]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};

/** Le compte d'accès : le serveur vérifie l'autorisation, la liste des rôles, et qu'on ne se sert pas soi-même. */
async function creerCompte(lu: any): Promise<Response> {
  if (!lu.email || !lu.full_name || !Array.isArray(lu.roles) || lu.roles.length === 0)
    return repondre({ error: 'E-mail, nom et au moins un rôle sont requis.' }, 400);
  try {
    return repondre(
      await provisionUser({
        email: String(lu.email).trim(),
        full_name: String(lu.full_name).trim(),
        roles: lu.roles.map((r: unknown) => String(r)),
        employee: lu.employee ? String(lu.employee).trim() : undefined,
      }),
    );
  } catch (e) {
    // La phrase du serveur dit ce qui manque : l'adresse du dossier, le matricule, un métier qu'on ne peut pas donner.
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/onboarding] compte', e.status, e.type);
      return repondre(
        { error: `${e.raison || 'Le serveur a refusé.'} Aucun compte n’est ouvert.` },
        e.status === 403 ? 403 : 400,
      );
    }
    console.error('[api/onboarding] compte', e instanceof Error ? e.message : 'erreur inconnue');
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
}
