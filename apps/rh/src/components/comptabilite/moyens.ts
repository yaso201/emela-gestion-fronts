/* Comment l'argent part, ou ce qu'il est devenu : la réponse montre les champs qu'elle demande, et eux seuls. */
import { montrerTraits } from '../paiement/navigateur';

const TRAITS: Record<string, string> = {
  virement: 'banque',
  cheque: 'banque',
  prelevement: 'banque',
  especes: 'especes',
  revenu: 'revenu',
};

document.querySelectorAll<HTMLElement>('.rh-drawer').forEach((tiroir) => {
  const choix = [...tiroir.querySelectorAll<HTMLInputElement>('input[name="moyen"], input[name="devenu"]')];
  if (!choix.length) return;
  // `sorte` : ce que l'on défait était en espèces, et l'argent rentre dans un tiroir.
  const montrer = () =>
    montrerTraits(tiroir, [
      TRAITS[choix.find((c) => c.checked)?.value ?? ''] ?? '',
      JSON.parse(tiroir.dataset.valeurs ?? '{}').sorte ?? '',
    ]);
  tiroir.addEventListener('ouvert', montrer);
  choix.forEach((c) => c.addEventListener('change', montrer));
});
