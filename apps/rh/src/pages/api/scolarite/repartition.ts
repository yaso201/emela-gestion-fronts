import type { APIRoute } from 'astro';
import { RefusServeur, repondre } from '@emela/shared/rh-data';
import { proposerRepartition } from '@emela/shared/scolarite';

export const prerender = false;

/** Comment un paiement se répartit, proposé par le serveur. Rien ne s'écrit. */
export const POST: APIRoute = async ({ request, cookies }) => {
  if (!cookies.get('sid')?.value) return repondre({ error: 'Non authentifié.' }, 401);
  const lu = await request.json().catch(() => null);
  const [payeur, montant] = [String(lu?.payeur ?? '').trim(), String(lu?.montant ?? '').trim()];
  if (!payeur || !/^\d{1,9}$/.test(montant))
    return repondre({ error: 'Écrivez le montant en francs entiers, en chiffres seulement.' }, 400);
  try {
    const r = await proposerRepartition(payeur, montant);
    return repondre({ lignes: r.lines.map((l) => ({ frais: l.fee_name, montant: l.amount })), trop: r.too_much });
  } catch (e) {
    const refus = e instanceof RefusServeur && e.status < 500 ? e : null;
    console.error('[api/scolarite/repartition]', refus ? `${refus.status} ${refus.type}` : 'sans réponse');
    if (refus?.status === 403) return repondre({ error: 'Ce geste revient à la finance.' }, 403);
    if (refus?.raison) return repondre({ error: refus.raison }, 400);
    return repondre({ error: 'Le serveur ne répond pas. Réessayez dans un instant.' }, 502);
  }
};
