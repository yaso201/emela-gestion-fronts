/* « Autre dépense » demande sa nature ; tout autre objet la cache, et elle ne part pas. */
import '../paiement/navigateur';

const objet = document.querySelector<HTMLSelectElement>('#t-saisir_depense [name="objet"]');
const nature = document.querySelector<HTMLElement>('#t-saisir_depense [data-autre]');
if (objet && nature) {
  const montrer = () => {
    nature.hidden = objet.value !== 'autre';
    nature.querySelector('select')!.disabled = nature.hidden;
  };
  objet.addEventListener('change', montrer);
  document.getElementById('t-saisir_depense')!.addEventListener('ouvert', montrer);
}
// Une autre somme, un autre numéro, un autre jour : ce n'est plus la même ressemblance, elle se redemande.
for (const nom of ['montant', 'numero', 'jour'])
  document.querySelector<HTMLElement>(`#t-saisir_depense [name="${nom}"]`)?.setAttribute('data-redemande', '');
// Venu de l'accueil pour saisir : le tiroir s'ouvre, une fois.
if (new URLSearchParams(location.search).has('saisir')) {
  history.replaceState(null, '', location.pathname);
  window.addEventListener('load', () => document.querySelector<HTMLButtonElement>('[data-saisir]')?.click(), {
    once: true,
  });
}
