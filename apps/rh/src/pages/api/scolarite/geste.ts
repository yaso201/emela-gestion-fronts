import type { APIRoute } from 'astro';
import { francs, RefusServeur, repondre } from '@emela/shared/rh-data';
import {
  ARGENT_INCERTAIN,
  aVerifier,
  cursus,
  direFaitScolarite,
  direNouveauPrix,
  direRefusScolarite,
  ecartARelire,
  faireGesteScolarite,
  faitParUnAutre,
  gesteScolariteComplet,
  lireCompte,
  lireTarif,
  nommer,
  pageDepassee,
  sansEffet,
  VERSEMENT_INCERTAIN,
} from '@emela/shared/scolarite';
import type { CorpsScolarite } from '@emela/shared/scolarite';

export const prerender = false;

const TEXTES = [
  'frais', 'montant', 'mode', 'reference', 'versement', 'motif', 'jour', 'arrete', 'piece', 'demande', 'niveau', 'paiement',
  'annee', 'debut', 'fin', 'tarif', 'lu', 'programme', 'droits', 'scolarite', 'acompte', 'matricule', 'caissier', 'cause',
  'remise', 'issue', 'nom', 'prenoms', 'naissance', 'telephone', 'papier',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Un geste de la scolarité. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsScolarite = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.vu = lu?.vu === true;
  corps.sans_droits = lu?.sans_droits === true;
  corps.liste = Array.isArray(lu?.liste) ? lu.liste.map(texte).filter(Boolean) : undefined;
  corps.prix = Object.fromEntries(Object.entries(lu?.prix ?? {}).map(([frais, somme]) => [frais, texte(somme)]));
  // « 100 000 » : on ôte les espaces, on refuse le reste. Une virgule deviendrait cent fois la somme.
  // Seule une caisse se compte en moins : un jour où il en sort plus qu'il n'en entre.
  const forme = lu?.geste === 'compter' ? /^-?\d{1,9}$/ : /^\d{1,9}$/;
  for (const cle of ['montant', 'droits', 'scolarite'] as const) {
    corps[cle] = corps[cle]?.replace(/\s/g, '').replace(/^[−–]/, '-');
    if (corps[cle] && !forme.test(corps[cle]))
      return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  }
  const { geste } = lu ?? {};
  try {
    if (geste === 'imputer' && corps.matricule && !corps.frais) {
      const trouve = await droitsDe(corps.matricule, corps.annee);
      if ('error' in trouve) return repondre(trouve, 400);
      // Rattacher un paiement à la mauvaise personne ne se voit plus ensuite : on lit son nom avant.
      if (!corps.vu) return repondre({ error: trouve.lu, type: 'PersonneAVerifier' }, 400);
      corps.frais = trouve.frais;
    }
    if (!gesteScolariteComplet(geste, corps))
      return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
    const depassee = await pageDepassee(geste, corps);
    if (depassee) return repondre({ error: depassee, recharger: true }, 400);
    if (geste === 'voir_remise' && !corps.vu) {
      const ecart = await ecartARelire(corps);
      if (ecart) return repondre({ error: ecart, type: 'EcartARelire' }, 400);
    }
    // Un zéro oublié vaudrait aussitôt : on relit l'ancien et le nouveau avant.
    if (geste === 'corriger_tarif' && !corps.vu) {
      const nouveau = direNouveauPrix(await lireTarif(corps.tarif!), corps);
      if (nouveau) return repondre({ error: nouveau, type: 'PrixAVerifier' }, 400);
    }
  } catch (e) {
    return refuser(e, geste, 'Le serveur ne répond pas. Rien n’est parti.');
  }
  try {
    const rep = await faireGesteScolarite(geste, corps);
    const autre = await faitParUnAutre(geste, corps);
    if (autre) return repondre({ error: autre, recharger: true }, 400);
    const relire = aVerifier(geste, rep);
    if (relire) return repondre(relire, 400);
    const rien = sansEffet(geste, rep, corps);
    if (rien) return repondre({ error: rien, type: 'SansEffet' }, 400);
    return repondre({ ...direFaitScolarite(geste, rep, corps), ecriture: rep.payment_name });
  } catch (e) {
    return refuser(e, geste, geste === 'encaisser' ? VERSEMENT_INCERTAIN : ARGENT_INCERTAIN);
  }
};

/** Le journal ne reçoit que le geste et le code : ni nom, ni montant. */
function refuser(e: unknown, geste: string, panne: string): Response {
  const connu = e instanceof RefusServeur && e.status < 500;
  console.error(
    '[api/scolarite/geste]',
    String(geste),
    e instanceof RefusServeur ? `${e.status} ${e.type}` : 'sans réponse',
  );
  if (connu) return repondre(direRefusScolarite(e, geste), e.status === 403 ? 403 : 400);
  return repondre({ error: panne, recharger: true, incertain: true }, 502);
}

/** Les droits d'inscription encore dus de cet étudiant : un seul, sinon la personne précise. */
async function droitsDe(matricule: string, annee?: string): Promise<{ frais: string; lu: string } | { error: string }> {
  const { fees, student_name } = await lireCompte(matricule);
  if (!fees.length) return { error: `Aucun compte pour le matricule ${matricule}. Rien n’est parti.` };
  const siens = fees.filter(
    (f) =>
      f.fee_category === "Droits d'inscription" &&
      f.financial_status !== 'ANN' &&
      (!annee || f.academic_year === annee),
  );
  const dus = siens.filter((f) => f.can_pay);
  const droits = dus.length ? dus : siens;
  if (droits.length === 1 && !dus.length)
    return {
      frais: droits[0].name,
      lu: `Ce paiement irait à ${nommer(student_name, matricule)} : ${cursus(droits[0])}. Ses droits d’inscription sont déjà payés : toute la somme sera gardée à son compte, en avoir. Vérifiez, cochez, puis rattachez.`,
    };
  if (droits.length === 1)
    return {
      frais: droits[0].name,
      lu: `Ce paiement irait à ${nommer(student_name, matricule)} : ${cursus(droits[0])}, reste ${francs(droits[0].outstanding_amount)} de droits d’inscription. Vérifiez, cochez, puis rattachez.`,
    };
  return {
    error: droits.length
      ? `Cet étudiant a des droits d’inscription pour plusieurs années (${droits.map((f) => f.academic_year).join(', ')}) : précisez l’année. Rien n’est parti.`
      : 'Cet étudiant n’a pas de droits d’inscription. Rien n’est parti.',
  };
}
