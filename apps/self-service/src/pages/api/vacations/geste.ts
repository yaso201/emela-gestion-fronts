import type { APIRoute } from 'astro';
import {
  certifierHeures,
  direRefusVacataire,
  faireGesteVacataire,
  gesteVacataireComplet,
  lirePiece,
  RefusServeur,
  rendreHeures,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { CorpsVacataire } from '@emela/shared/rh-data';

export const prerender = false;

const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Certifier, renvoyer, déposer. Rien de ce que rend le serveur ne passe à l'écran : ni montant, ni avis. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [geste, etat, vu, motif] = [lu?.geste, lu?.etat, lu?.lu, lu?.motif].map(texte);
  const manque = () => repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    if (geste === 'certifier') {
      if (!etat || !vu) return manque();
      const motifs = Object.fromEntries(Object.entries(lu.motifs ?? {}).map(([seance, m]) => [seance, texte(m)]));
      await certifierHeures(etat, vu, motifs);
      return repondre({ dit: 'Heures certifiées. La RH émet la note quand chaque filière a signé' });
    }
    if (geste === 'rendre') {
      if (!etat || !vu || !motif) return manque();
      await rendreHeures(etat, vu, motif);
      return repondre({ dit: 'Heures renvoyées à la RH, avec votre motif' });
    }
    if (geste !== 'deposer') return repondre({ error: 'Requête invalide.' }, 400);

    const corps: CorpsVacataire = Object.fromEntries(
      ['note', 'sorte', 'numero', 'code', 'date'].map((cle) => [cle, texte(lu[cle]) || undefined]),
    );
    corps.montant = texte(lu.montant).replace(/\s/g, '');
    if (!/^\d{1,9}$/.test(corps.montant))
      return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
    if (!lu.piece?.contenu) return repondre({ error: 'Choisissez le fichier de cette pièce. Rien n’est parti.' }, 400);
    const recue = lirePiece(lu.piece);
    if ('refus' in recue) return repondre({ error: recue.refus }, 400);
    corps.contenu = String(lu.piece.contenu);
    if (!gesteVacataireComplet('deposer', corps)) return manque();
    await faireGesteVacataire('deposer', corps);
    return repondre({ dit: 'Pièce déposée : la finance la contrôle' });
  } catch (e) {
    console.error('[api/vacations/geste]', geste, e instanceof Error ? e.message : 'erreur inconnue');
    if (e instanceof RefusServeur && e.status < 500)
      return repondre(direRefusVacataire(e, geste), e.status === 403 ? 403 : 400);
    return repondre({ error: SANS_CONFIRMATION, recharger: true }, 502);
  }
};
