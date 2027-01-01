/* La page de la finance : choisir les paiements d'un virement, et redemander au prestataire. */
import { faire, montrerTraits } from '../paiement/navigateur';

document.querySelectorAll<HTMLElement>('[data-a-verser]').forEach((bloc) => {
  const cases = [...bloc.querySelectorAll<HTMLInputElement>('[data-porte]')];
  const pointer = bloc.querySelector<HTMLButtonElement>('[data-pointer]');
  const ouvre = bloc.querySelector<HTMLButtonElement>('[data-ouvre="pointer"]');
  bloc
    .querySelector('[data-tous]')
    ?.addEventListener('click', () => cases.forEach((c) => (c.checked = !('douteux' in c.dataset))));
  pointer?.addEventListener('click', () => {
    const choisis = cases.filter((c) => c.checked);
    if (!choisis.length)
      return window.EmelaEnvoi.afficherRefus(pointer, 'Cochez d’abord les paiements de ce virement.');
    window.EmelaEnvoi.effacerRefus(pointer);
    const somme = choisis.reduce((total, c) => total + Number(c.dataset.somme), 0);
    ouvre!.dataset.valeurs = JSON.stringify({ paiements: choisis.map((c) => c.dataset.porte) });
    ouvre!.dataset.sujet = `${choisis.length} paiement${choisis.length > 1 ? 's' : ''} : nous attendons ${window.fcfa(somme)}`;
    ouvre!.click();
  });
});

// Une ligne du relevé porte déjà son montant et son jour : on ne les retape pas.
const ligne = document.querySelector<HTMLSelectElement>('#t-pointer [name="ligne"]');
ligne?.addEventListener('change', () => {
  const connue = ligne.selectedOptions[0]?.dataset.reference;
  montrerTraits(
    document.getElementById('t-pointer')!,
    !ligne.value ? ['taper', 'sans-reference'] : connue ? [] : ['sans-reference'],
  );
});

document.addEventListener('click', (e) => {
  const bouton = (e.target as Element).closest<HTMLButtonElement>('[data-redemander]');
  if (bouton) void faire(bouton, { geste: 'redemander', paiement: bouton.dataset.redemander });
});
