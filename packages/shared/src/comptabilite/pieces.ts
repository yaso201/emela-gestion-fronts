/* La pièce d'une dépense, ou d'une note de frais : le serveur la rend à qui en a le droit, et son contenu dit ce qu'elle est. */
import { exigerOk, RefusServeur } from '../erreurs';
import { authHeaders } from '../session';

const ROOT = (import.meta as any).env?.PUBLIC_FRAPPE_URL ?? '';
const TYPES: [string, number[]][] = [
  ['application/pdf', [0x25, 0x50, 0x44, 0x46]],
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
];

/** La pièce, prête à s'afficher. Une page déguisée en pièce ne s'ouvre pas. */
export async function ouvrirPiece(sorte: 'depense' | 'note', fiche: string, piece = ''): Promise<Response> {
  const [methode, params] =
    sorte === 'depense'
      ? ['university_finance.api.expense_desk.open_piece', { expense_name: fiche, piece }]
      : ['university_finance.api.expense_payment.open_claim_piece', { claim: fiche, piece }];
  const res = await fetch(`${ROOT}/api/method/${methode}?${new URLSearchParams(params)}`, { headers: authHeaders() });
  await exigerOk(res, methode);
  const octets = new Uint8Array(await res.arrayBuffer());
  const type = TYPES.find(([, debut]) => debut.every((o, i) => octets[i] === o))?.[0];
  if (!type) throw new RefusServeur(methode, 404, 'Cette pièce n’est ni un PDF ni une photo : ouvrez-la au bureau.');
  return new Response(octets, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
