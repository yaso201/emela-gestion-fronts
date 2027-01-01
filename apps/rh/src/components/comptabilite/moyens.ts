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
  const montrer = () => {
    const trait = TRAITS[choix.find((c) => c.checked)?.value ?? ''] ?? '';
    const sorte = JSON.parse(tiroir.dataset.valeurs ?? '{}').sorte ?? '';
    // Des billets rapportés n'ont pas de référence.
    montrerTraits(tiroir, [trait, sorte, trait === 'revenu' && sorte !== 'especes' ? 'revenu-banque' : '']);
  };
  tiroir.addEventListener('ouvert', montrer);
  choix.forEach((c) => c.addEventListener('change', montrer));
});
