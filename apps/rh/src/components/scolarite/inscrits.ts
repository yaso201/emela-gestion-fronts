/* La liste du campus se compare sans quitter la page. Elle reste dans l'onglet : après « Facturer », la page se recharge, et compare de
   nouveau. Sans script, le formulaire part seul. */
import '../paiement/navigateur';

const GARDE = 'emela:inscrits';
const form = document.querySelector<HTMLFormElement>('#liste')!;
const lignes = form.querySelector<HTMLTextAreaElement>('[name="lignes"]')!;
const annee = form.querySelector<HTMLSelectElement>('[name="annee"]')!;
const du = form.querySelector<HTMLInputElement>('[name="du"]')!;
const bouton = form.querySelector<HTMLButtonElement>('button')!;

async function comparer(): Promise<void> {
  window.EmelaEnvoi.effacerRefus(bouton);
  bouton.disabled = true;
  const rep = await fetch(form.action, { method: 'POST', body: new FormData(form) }).catch(() => null);
  bouton.disabled = false;
  if (!rep) return window.EmelaEnvoi.afficherRefus(bouton, 'Pas de réponse du serveur. Réessayez.');
  if (rep.redirected || !rep.ok) return location.reload(); // la session est finie : la page le dit
  try {
    sessionStorage.setItem(GARDE, JSON.stringify([lignes.value, annee.value, du.value]));
  } catch {
    /* stockage refusé, ou liste trop longue : elle se recolle après un geste */
  }
  const page = new DOMParser().parseFromString(await rep.text(), 'text/html');
  document.querySelector('#resultat')!.replaceChildren(...page.querySelector('#resultat')!.childNodes);
}
form.addEventListener('submit', (e) => {
  e.preventDefault();
  void comparer();
});
form.querySelector<HTMLInputElement>('#fichier')!.addEventListener('change', async (e) => {
  const fichier = (e.target as HTMLInputElement).files?.[0];
  if (!fichier) return;
  // Un classeur Excel est une archive : il commence par « PK ».
  const texte = await fichier.text();
  if (texte.startsWith('PK') || texte.includes('\u0000'))
    return window.EmelaEnvoi.afficherRefus(
      bouton,
      'Ce fichier n’est pas un CSV. Dans Excel, copiez les deux colonnes, et collez-les ci-dessous.',
    );
  window.EmelaEnvoi.effacerRefus(bouton);
  lignes.value = texte.replace(/^\uFEFF/, '');
});

try {
  const [liste, an, jour] = JSON.parse(sessionStorage.getItem(GARDE) ?? '[]');
  if (liste && !lignes.value) {
    lignes.value = liste;
    annee.value = an;
    du.value = jour ?? '';
    void comparer();
  }
} catch {
  /* rien de gardé */
}
