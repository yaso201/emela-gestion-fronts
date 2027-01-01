import type { APIRoute } from 'astro';
import { corrigerPremiereDirection, ouvrirPremiereDirection, repondre, repondreRefus } from '@emela/shared/rh-data';

export const prerender = false;

const CHAMPS = ['adresse', 'prenom', 'nom', 'genre', 'naissance', 'entree'] as const;
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Le premier compte de direction, à l'installation. Le serveur n'ouvre cette porte qu'une fois ; l'adresse se corrige tant que personne n'est entré. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const correction = lu?.geste === 'corriger-direction';
  const corps = Object.fromEntries(CHAMPS.map((cle) => [cle, texte(lu?.[cle])])) as Record<
    (typeof CHAMPS)[number],
    string
  >;
  if (correction ? !corps.adresse : CHAMPS.some((cle) => !corps[cle]))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  // Une faute ici ouvrirait le compte de personne, et la porte ne sert qu'une fois.
  if (texte(lu?.adresse2).toLowerCase() !== corps.adresse.toLowerCase())
    return repondre({ error: 'Les deux adresses ne sont pas les mêmes. Relisez-les : rien n’est parti.' }, 400);
  try {
    if (correction) {
      const { user, invitation_sent } = await corrigerPremiereDirection(corps.adresse);
      return repondre({
        suite: invitation_sent
          ? `Adresse corrigée : un lien neuf est parti à ${user}. Celui d’avant ne sert plus.`
          : `Adresse corrigée en ${user}, mais le lien n’est pas parti. Vérifiez le courriel de ce serveur ; la personne clique ensuite « Mot de passe oublié ? », à la page de connexion.`,
      });
    }
    const fait = await ouvrirPremiereDirection(corps);
    return repondre({
      suite: fait.invitation_sent
        ? `Le compte de ${corps.prenom} ${corps.nom} est ouvert, et son lien est parti à ${fait.user}. Il sert une fois, pendant trois jours.`
        : `Le compte de ${corps.prenom} ${corps.nom} est ouvert, mais le lien n’est pas parti. Vérifiez le courriel de ce serveur ; la personne clique ensuite « Mot de passe oublié ? », à la page de connexion.`,
    });
  } catch (e) {
    return repondreRefus(e, 'api/comptes/direction', 'Le serveur a refusé. Rien n’est enregistré.');
  }
};
