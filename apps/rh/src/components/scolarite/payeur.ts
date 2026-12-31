/* La fiche d'un payeur : le tiroir commun remplit les champs écrits, pas les choix. */
import '../paiement/navigateur';

document.getElementById('t-corriger_payeur')?.addEventListener('ouvert', (e) => {
  const genre = document.querySelector<HTMLElement>('[data-ouvre="corriger_payeur"]')?.dataset.genre;
  (e.currentTarget as HTMLElement)
    .querySelectorAll<HTMLInputElement>('[name="genre"]')
    .forEach((c) => (c.checked = c.value === genre));
});
