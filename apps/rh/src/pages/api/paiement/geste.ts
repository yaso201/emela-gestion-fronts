import type { APIRoute } from 'astro';
import {
  direFaitPaiement,
  direRefusPaiement,
  direSuite,
  estPayeur,
  faireGestePaiement,
  gestePaiementComplet,
  getOrdres,
  getOrdresVacataires,
  paiementRemplace,
  refusPayeur,
  RefusServeur,
  repondre,
  SANS_CONFIRMATION,
} from '@emela/shared/rh-data';
import type { CorpsPaiement } from '@emela/shared/rh-data';

export const prerender = false;

const TEXTES = [
  'campagne', 'mode', 'banque', 'empreinte', 'date', 'reference', 'frais', 'motif', 'ordre', 'operateur', 'ecriture',
  'bulletin', 'cheque', 'statut', 'numero', 'carnet', 'cas', 'note', 'pour', 'tiroir',
] as const; // prettier-ignore
const texte = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const liste = (v: unknown): any[] => (Array.isArray(v) ? v : []);
/** Un trou de plus de cent numéros n'est pas un oubli : c'est un autre carnet. */
const TROP = 100;

type Explication = { quoi: 'gache' | 'carnet'; du: string; au: string; motif: string };
const explication = (l: any): Explication => ({
  quoi: l?.quoi === 'carnet' ? 'carnet' : 'gache',
  du: texte(l?.du),
  au: texte(l?.au) || texte(l?.du),
  motif: texte(l?.motif),
});
/** « du 0045004 au 0045006 » : trois numéros, qui gardent leurs zéros. */
function numeros({ du, au }: Explication): string[] | null {
  if (!/^\d{1,18}$/.test(du) || !/^\d{1,18}$/.test(au)) return null;
  const nombre = Number(BigInt(au) - BigInt(du)) + 1;
  if (nombre < 1 || nombre > TROP) return null;
  return Array.from({ length: nombre }, (_, i) => String(BigInt(du) + BigInt(i)).padStart(du.length, '0'));
}

/** Un geste de paiement. Le serveur décide de tout ; ici, on traduit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const corps: CorpsPaiement = Object.fromEntries(TEXTES.map((cle) => [cle, texte(lu?.[cle]) || undefined]));
  corps.rendu = lu?.rendu === true;
  corps.malgre = lu?.malgre === true;
  corps.releve = lu?.releve === true;
  corps.acomptes = liste(lu?.acomptes).map(texte).filter(Boolean);
  corps.notes = liste(lu?.notes).map(texte).filter(Boolean);
  corps.cheques = liste(lu?.cheques).map((c) => ({ piece: texte(c?.piece), number: texte(c?.number) }));
  corps.sautes = [];
  corps.carnets = [];
  for (const e of liste(lu?.explications).map(explication)) {
    const trouves = numeros(e);
    if (!trouves)
      return repondre(
        {
          error: `« ${e.du || 'vide'} » à « ${e.au || 'vide'} » : donnez des numéros en chiffres, cent au plus à la fois.`,
        },
        400,
      );
    if (!e.motif)
      return repondre({ error: `Dites ce qui est arrivé au chèque ${e.du} : le motif reste au carnet.` }, 400);
    if (e.quoi === 'carnet') corps.carnets.push({ number: e.du, reason: e.motif });
    else corps.sautes.push(...trouves.map((number) => ({ number, reason: e.motif })));
  }
  // « 1 500 » : le serveur y lirait zéro, et « 750,50 » deviendrait 75 050. On ôte les espaces, on refuse le reste.
  corps.frais = corps.frais?.replace(/\s/g, '');
  if (corps.frais && !/^\d{1,9}$/.test(corps.frais))
    return repondre({ error: 'Écrivez les frais en francs entiers, en chiffres seulement. Rien n’est parti.' }, 400);
  if (!gestePaiementComplet(lu?.geste, corps))
    return repondre({ error: 'Il manque une information. Rien n’est parti.' }, 400);
  try {
    // Le droit d'abord : la relecture qui suit répondrait à sa place.
    if (!(await estPayeur()))
      return repondre({ error: refusPayeur(lu.geste, 'Ce geste revient à la personne qui paie.') }, 403);
    if (await paiementRemplace(lu.geste, corps))
      return repondre(
        {
          type: 'PaymentChangedError',
          recharger: true,
          error:
            'Rien n’a été écrit : ce paiement a changé depuis que vous l’avez lu. Rechargez la page, puis relisez.',
        },
        400,
      );
    // Une écriture née d'un ordre s'annule, mais l'ordre reste à la banque : il faut le savoir avant, pour le dire après.
    if (lu.geste === 'annuler_paiement') {
      const ordres = corps.campagne ? await getOrdres(corps.campagne).catch(() => null) : null;
      corps.ordre = ordres?.find((o) => o.journal_entry === corps.ecriture)?.transfer_order;
      if (!ordres) corps.campagne = undefined; // on ne sait pas : le message le dira
    }
    if (lu.geste === 'annuler_note')
      corps.ordre = (await getOrdresVacataires()).find((o) => o.journal_entry === corps.ecriture)?.transfer_order;
    const rep = await faireGestePaiement(lu.geste, corps);
    // Déjà payé : le serveur rend une liste. Une seule écriture : c'est elle qu'on annulerait.
    const ecriture = rep.journal_entry ?? (rep.journal_entries?.length === 1 ? rep.journal_entries[0] : undefined);
    // L'annonce s'efface en trois secondes : ce qui décide de remettre des billets ou non reste en tête de la page.
    const suite = direSuite(lu.geste, rep, corps);
    return repondre({
      dit: suite ? undefined : direFaitPaiement(lu.geste, rep, corps),
      suite,
      ecriture,
      statut: rep.status,
    });
  } catch (e) {
    if (e instanceof RefusServeur && e.status < 500) {
      console.error('[api/paiement/geste]', lu.geste, e.message, e.type);
      return repondre(direRefusPaiement(e, lu.geste), e.status === 403 ? 403 : 400);
    }
    console.error('[api/paiement/geste]', lu.geste, e instanceof Error ? e.message : 'erreur inconnue');
    const debut = lu.geste === 'remettre_note' ? 'Ne remettez pas d’argent avant d’avoir vérifié. ' : '';
    return repondre({ error: debut + SANS_CONFIRMATION, recharger: true }, 502);
  }
};
