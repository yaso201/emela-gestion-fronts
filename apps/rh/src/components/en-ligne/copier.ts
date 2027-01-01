/* Copier un lien de paiement. Le serveur en fait un neuf à chaque fois : il n'en garde que l'empreinte. */
const jour = (iso: string): string => iso.slice(0, 10).split('-').reverse().join('/');

/** Le navigateur refuse parfois la copie : le lien se montre alors, prêt à être pris à la main. */
function montrer(bouton: HTMLElement, url: string, jusqu: string): void {
  bouton.parentElement?.querySelector('[data-lien-fait]')?.remove();
  const boite = document.createElement('div');
  boite.className = 'em-field';
  boite.dataset.lienFait = '';
  const nom = document.createElement('label');
  nom.className = 'em-field-label';
  nom.textContent = `Lien de paiement, bon jusqu’au ${jour(jusqu)} : copiez-le`;
  const champ = document.createElement('input');
  champ.className = 'em-input';
  champ.readOnly = true;
  champ.value = url;
  champ.id = nom.htmlFor = `lien-${crypto.randomUUID()}`;
  boite.append(nom, champ);
  bouton.after(boite);
  champ.select();
}

document.addEventListener('click', async (e) => {
  const bouton = (e.target as Element).closest<HTMLButtonElement>('[data-copier-lien]');
  if (!bouton) return;
  const rep = await window.EmelaEnvoi.envoyer(bouton, '/api/en-ligne/copier', JSON.parse(bouton.dataset.copierLien!));
  if (!rep.ok) return;
  try {
    await navigator.clipboard.writeText(rep.data.url);
    window.rhToast?.(`Lien copié. Il sert jusqu’au ${jour(rep.data.jusqu)}.`, true);
  } catch {
    montrer(bouton, rep.data.url, rep.data.jusqu);
  }
});
