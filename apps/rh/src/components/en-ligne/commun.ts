/* Ce que partagent la page qui paie et celle qui suit. Rien n'est lu d'une réponse sans passer par `textContent`. */

export const par = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export const francs = (n: number): string => `${new Intl.NumberFormat('fr-FR').format(n)} F`;
export const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');

/** Un élément et son texte. */
export function poser<K extends keyof HTMLElementTagNameMap>(
  nom: K,
  texte = '',
  ...dedans: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(nom);
  e.textContent = texte;
  e.append(...dedans);
  return e;
}

/** Le lien et la clé de suivi restent dans cet onglet : fermé, il n'en garde rien. */
const memoire = (cle: string) => ({
  lire: (): string => {
    try {
      return sessionStorage.getItem(cle) ?? '';
    } catch {
      return '';
    }
  },
  garder: (valeur: string): void => {
    try {
      sessionStorage.setItem(cle, valeur);
    } catch {
      /* stockage refusé : il faudra rouvrir le lien */
    }
  },
});
export const LIEN = memoire('en-ligne:lien');
export const SUIVI = memoire('en-ligne:suivi');

export type Rendu<T> = { ok: true; data: T } | { ok: false; status: number; dit: string };
const COUPE = 'Pas de réponse. Vérifiez votre connexion, puis recommencez.';

export async function demander<T>(porte: string, corps: Record<string, unknown>): Promise<Rendu<T>> {
  try {
    const res = await fetch(`/api/en-ligne/${porte}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corps),
    });
    const data = await res.json();
    return res.ok ? { ok: true, data } : { ok: false, status: res.status, dit: data?.error || COUPE };
  } catch {
    return { ok: false, status: 0, dit: COUPE };
  }
}

/** Montre une seule partie de la page. */
export function montrer(id: string): void {
  document.querySelectorAll<HTMLElement>('[data-partie]').forEach((p) => (p.hidden = p.id !== id));
}
