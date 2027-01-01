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
// Chaque refus montre une dépense de plus qui ressemble : la case ne vaut que pour celles que l'on a vues.
const saisie = document.getElementById('t-saisir_depense');
const vues = saisie?.querySelector<HTMLInputElement>('[name="vues"]');
if (saisie && vues) {
  const recompter = () => (vues.value = '0');
  saisie.addEventListener('ouvert', recompter);
  saisie.addEventListener('repondu', (e) => {
    if ((e as CustomEvent).detail?.data?.type !== 'LookAlikeError') return;
    vues.value = String(Number(vues.value) + 1);
    saisie.querySelector<HTMLInputElement>('[name="confirme"]')!.checked = false;
  });
  saisie.addEventListener('input', (e) => {
    if ('redemande' in (e.target as HTMLElement).dataset) recompter();
  });
}
// « Jamais parti », et le relevé montre des sorties qui lui ressemblent : la case ne vaut que pour celles que l'on vient de lire.
const defaire = document.getElementById('t-defaire_paiement');
defaire?.addEventListener('repondu', (e) => {
  const rendu = (e as CustomEvent).detail?.data;
  if (rendu?.type !== 'PerhapsOnStatementError') return;
  defaire.querySelector<HTMLInputElement>('[name="vues"]')!.value = rendu.error ?? '';
  defaire.querySelector<HTMLInputElement>('[name="confirme"]')!.checked = false;
});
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
// Arrivée par une recherche : la page se recharge après un geste sans demander « renvoyer le formulaire ? ».
if (document.querySelector('[data-cherche]')) history.replaceState(null, '', location.href);
