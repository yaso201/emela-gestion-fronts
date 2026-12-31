/* Joindre un fichier au geste : il part avec lui, en une fois. */

const lire = (fichier: File): Promise<string> =>
  new Promise((fait, rate) => {
    const lecteur = new FileReader();
    lecteur.onload = () => fait(String(lecteur.result).split(',')[1] ?? '');
    lecteur.onerror = () => rate(lecteur.error);
    lecteur.readAsDataURL(fichier);
  });

/** Le fichier choisi, prêt à partir ; `undefined` s'il n'y en a pas ; `null` après avoir dit pourquoi il ne part pas. */
export async function lireFichier(bouton: HTMLElement, champ: HTMLInputElement) {
  const fichier = champ.files?.[0];
  if (!fichier || champ.disabled) return undefined;
  if (fichier.size > 5 * 1024 * 1024) {
    window.EmelaEnvoi.afficherRefus(bouton, 'La pièce jointe dépasse 5 Mo.');
    champ.focus();
    return null;
  }
  try {
    return { nom: fichier.name, contenu: await lire(fichier) };
  } catch {
    window.EmelaEnvoi.afficherRefus(bouton, 'La pièce jointe est illisible. Choisissez-la de nouveau.');
    champ.focus();
    return null;
  }
}
