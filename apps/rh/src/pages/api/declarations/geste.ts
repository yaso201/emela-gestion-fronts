import type { APIRoute } from 'astro';
import {
  direFaitOrganisme,
  direRefusOrganisme,
  direVerification,
  faireGesteOrganisme,
  gesteOrganismeComplet,
  RefusServeur,
  repondre,
  verifierArchive,
} from '@emela/shared/rh-data';
import type { CorpsOrganisme } from '@emela/shared/rh-data';

export const prerender = false;

const TEXTES = [
  'obligation', 'periode', 'banque', 'reference', 'date', 'paiement', 'numero', 'montant', 'motif', 'mois', 'sorte', 'lu', 'ecriture',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Payer un organisme, garder un mois. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsOrganisme = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.piece = texte(lu?.piece?.contenu) || undefined;
  corps.releve = lu?.releve === true;
  corps.montant = corps.montant?.replace(/\s/g, '');
  if (corps.montant && !/^\d{1,12}$/.test(corps.montant))
    return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  const { geste } = lu ?? {};
  if ((geste === 'joindre_quittance' || geste === 'remplacer_quittance') && !corps.piece)
    return repondre({ error: 'Joignez la quittance, en PDF ou en photo.' }, 400);
  try {
    if (geste === 'verifier_archive') {
      const archive = texte(lu?.archive);
      if (!archive) return repondre({ error: 'Il manque une information.' }, 400);
      return repondre({ dit: 'Archive relue', suite: direVerification(await verifierArchive(archive)) });
    }
    if (!gesteOrganismeComplet(geste, corps))
      return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
    return repondre(direFaitOrganisme(geste, await faireGesteOrganisme(geste, corps), corps));
  } catch (e) {
    const connu = e instanceof RefusServeur && e.status < 500;
    console.error(
      '[api/declarations/geste]',
      String(geste).slice(0, 40),
      e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse',
    );
    if (connu) return repondre(direRefusOrganisme(e), e.status === 403 ? 403 : 400);
    return repondre(
      { error: 'Le serveur n’a pas répondu. Rechargez la page : elle dit ce qui est fait.', recharger: true },
      502,
    );
  }
};
