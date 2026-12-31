/* Choisir plusieurs caisses du même mode, puis les porter sur un seul bordereau. */
import '../paiement/navigateur';

// « J'ai relu » vaut pour le montant tapé : un autre montant redemande.
document.querySelector<HTMLElement>('#t-voir_remise [name="montant"]')?.setAttribute('data-redemande', '');

document.querySelectorAll<HTMLElement>('[data-a-porter]').forEach((bloc) => {
  const cases = [...bloc.querySelectorAll<HTMLInputElement>('[data-porte]')];
  const porter = bloc.querySelector<HTMLButtonElement>('[data-porter]');
  const ouvre = bloc.querySelector<HTMLButtonElement>('[data-ouvre="porter"]');
  bloc.querySelector('[data-tous]')?.addEventListener('click', () => cases.forEach((c) => (c.checked = true)));
  porter?.addEventListener('click', () => {
    const choisies = cases.filter((c) => c.checked);
    if (!choisies.length) return window.EmelaEnvoi.afficherRefus(porter, 'Cochez d’abord les caisses que vous portez.');
    window.EmelaEnvoi.effacerRefus(porter);
    const somme = choisies.reduce((total, c) => total + Number(c.dataset.somme), 0);
    ouvre!.dataset.valeurs = JSON.stringify({ liste: choisies.map((c) => c.dataset.porte) });
    ouvre!.dataset.sujet = `${ouvre!.dataset.mode} : ${window.fcfa(somme)}, ${choisies.length} caisse${choisies.length > 1 ? 's' : ''}`;
    ouvre!.click();
  });
});
