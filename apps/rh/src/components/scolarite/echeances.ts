/* Les échéances d'une année, en lignes « part, date » ; le serveur les reçoit en une seule phrase, et la revérifie. */
import '../paiement/navigateur';

for (const geste of ['corriger_dates', 'poser_dates']) {
  const tiroir = document.getElementById(`t-${geste}`);
  if (!tiroir) continue;
  const lignes = [...tiroir.querySelectorAll<HTMLElement>('[data-echeance]')].map((l) => ({
    part: l.querySelector<HTMLInputElement>('[data-part]')!,
    jour: l.querySelector<HTMLInputElement>('[data-jour]')!,
  }));
  const dates = tiroir.querySelector<HTMLInputElement>('[name="dates"]')!;
  const dire = tiroir.querySelector<HTMLElement>('[data-somme-parts]')!;
  const ecrire = (): void => {
    const remplies = lignes.filter((l) => l.part.value.trim() || l.jour.value);
    const net = (l: (typeof lignes)[number]) => l.part.value.trim().replace(',', '.').replace(/\s|%/g, '');
    dates.value = remplies.map((l) => `${net(l)}@${l.jour.value}`).join('; ');
    const somme = remplies.reduce((t, l) => t + Number(net(l)), 0);
    dire.textContent = Number.isNaN(somme)
      ? 'Une part ne se lit pas.'
      : `Total : ${String(somme).replace('.', ',')} %.`;
  };
  tiroir.addEventListener('input', ecrire);
  let ouvert: { share: number; due_date: string }[] = [];
  document.addEventListener('click', (e) => {
    const bouton = (e.target as Element).closest<HTMLElement>(`[data-ouvre="${geste}"]`);
    if (bouton) ouvert = JSON.parse(bouton.dataset.echeances ?? '[]');
  }, true); // prettier-ignore
  tiroir.addEventListener('ouvert', () => {
    lignes.forEach((l, i) => {
      l.part.value = ouvert[i] ? String(ouvert[i].share).replace('.', ',') : '';
      l.jour.value = ouvert[i]?.due_date ?? '';
    });
    ecrire();
  });
}
