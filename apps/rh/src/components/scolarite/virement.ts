/* Répartir un paiement sur plusieurs étudiants : la somme des parts est celle du paiement, au franc près. Le serveur le revérifie. */
import '../paiement/navigateur';

const page = document.querySelector<HTMLFormElement>('[data-repartir]');
if (page) {
  const un = <E extends HTMLElement>(s: string): E => page.querySelector<E>(s)!;
  const champ = (nom: string) => un<HTMLInputElement>(`[name="${nom}"]`);
  const parts = [...page.querySelectorAll<HTMLInputElement>('[data-part]')];
  const nombre = (texte: string): number => {
    const net = texte.replace(/\s/g, '');
    return net === '' ? 0 : /^\d{1,9}$/.test(net) ? Number(net) : NaN;
  };
  const somme = (): number => parts.reduce((t, c) => t + nombre(c.value), 0);
  const { afficherRefus, effacerRefus, envoyer } = window.EmelaEnvoi;

  const dire = (): void => {
    const [recu, reparti] = [nombre(champ('montant').value), somme()];
    const ecart = recu - reparti;
    un('[data-total]').textContent =
      Number.isNaN(ecart) || !recu
        ? ''
        : ecart === 0
          ? `Réparti : ${window.fcfa(reparti)}, tout le paiement.`
          : ecart > 0
            ? `Réparti : ${window.fcfa(reparti)}. Il reste ${window.fcfa(ecart)} à placer.`
            : `Réparti : ${window.fcfa(reparti)}. C’est ${window.fcfa(-ecart)} de trop.`;
  };
  page.addEventListener('input', dire);
  page.addEventListener('submit', (e) => e.preventDefault());

  const proposer = un<HTMLButtonElement>('[data-proposer]');
  proposer.addEventListener('click', async () => {
    const recu = nombre(champ('montant').value);
    if (!recu) {
      afficherRefus(proposer, 'Écrivez d’abord le montant reçu, en francs entiers.');
      champ('montant').focus();
      return;
    }
    const rep = await envoyer(proposer, proposer.dataset.route!, {
      payeur: page.dataset.payeur,
      montant: String(recu),
    });
    if (!rep.ok) return;
    for (const c of parts) c.value = '';
    for (const l of rep.data.lignes as { frais: string; montant: number }[]) {
      const c = parts.find((x) => x.dataset.part === l.frais);
      if (c) c.value = l.montant ? String(l.montant) : '';
    }
    dire();
    if (rep.data.trop)
      afficherRefus(
        proposer,
        `Il a payé ${window.fcfa(rep.data.trop)} de plus que ce qu’il doit pour ses étudiants. Placez ce surplus sur l’un d’eux : il restera au payeur, en avoir.`,
      );
  });

  const relire = un<HTMLButtonElement>('[data-relire]');
  relire.addEventListener('click', () => {
    const manque = (['montant', 'reference', 'jour'] as const).find((nom) => !champ(nom).value.trim());
    if (manque) {
      afficherRefus(relire, `À remplir : ${champ(manque).labels![0].textContent!.trim().toLowerCase()}.`);
      return champ(manque).focus();
    }
    const [recu, reparti] = [nombre(champ('montant').value), somme()];
    if (Number.isNaN(recu) || Number.isNaN(reparti))
      return afficherRefus(relire, 'Écrivez chaque somme en francs entiers, en chiffres seulement.');
    if (recu !== reparti)
      return afficherRefus(
        relire,
        `Les parts font ${window.fcfa(reparti)}, le paiement ${window.fcfa(recu)}. Les deux doivent être égaux. Rien n’est enregistré.`,
      );
    effacerRefus(relire);
    const choisies = parts.filter((c) => nombre(c.value));
    const nom = (c: HTMLInputElement) => document.getElementById(c.getAttribute('aria-labelledby')!)!.textContent!;
    document.querySelector('[data-recap-parts]')!.replaceChildren(
      ...choisies.map((c) => {
        const li = document.createElement('li');
        const [qui, combien] = [document.createElement('span'), document.createElement('b')];
        qui.textContent = nom(c);
        combien.textContent = window.fcfa(nombre(c.value));
        li.append(qui, combien);
        return li;
      }),
    );
    const trop = choisies.filter((c) => nombre(c.value) > Number(c.dataset.reste));
    const ouvre = un<HTMLButtonElement>('[data-ouvre="enregistrer_virement"]');
    ouvre.dataset.valeurs = JSON.stringify({
      payeur: page.dataset.payeur,
      frais: page.dataset.payeur,
      montant: String(recu),
      mode: champ('mode').value,
      reference: champ('reference').value.trim(),
      jour: champ('jour').value,
      parts: Object.fromEntries(choisies.map((c) => [c.dataset.part, String(nombre(c.value))])),
    });
    ouvre.dataset.textes = JSON.stringify({
      trop: trop.length
        ? `C’est plus que ce qu’il doit pour ${trop.map(nom).join(', ')} : le surplus reste au payeur, en avoir, jamais à l’étudiant.`
        : '',
    });
    ouvre.dataset.sujet = `${window.fcfa(recu)}, n° ${champ('reference').value.trim()}`;
    ouvre.click();
  });
}
