/* Choisir plusieurs frais, puis les refaire d'un seul geste. */
import '../paiement/navigateur';

const cases = [...document.querySelectorAll<HTMLInputElement>('[data-choisi]')];
const refaire = document.querySelector<HTMLButtonElement>('[data-refaire]');
const ouvre = document.querySelector<HTMLButtonElement>('[data-ouvre="refacturer"]');

document.querySelector('[data-tous]')?.addEventListener('click', () => cases.forEach((c) => (c.checked = true)));
refaire?.addEventListener('click', () => {
  const choisies = cases.filter((c) => c.checked);
  if (!choisies.length) return window.EmelaEnvoi.afficherRefus(refaire, 'Cochez d’abord les frais à refaire.');
  window.EmelaEnvoi.effacerRefus(refaire);
  ouvre!.dataset.valeurs = JSON.stringify({
    annee: ouvre!.dataset.annee,
    liste: choisies.map((c) => c.dataset.choisi),
    prix: Object.fromEntries(choisies.map((c) => [c.dataset.choisi, c.dataset.prix])),
  });
  ouvre!.dataset.traits = choisies.some((c) => c.dataset.acompte) ? 'acompte' : '';
  ouvre!.dataset.sujet = `${choisies.length} frais à refaire`;
  ouvre!.click();
});
