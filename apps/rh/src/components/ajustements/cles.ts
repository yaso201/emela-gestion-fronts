/* La clé d'un geste d'argent, dans le navigateur. Elle naît à l'ouverture du tiroir, et ne change qu'après une réponse :
   le même envoi, deux fois, fait un seul geste. Elle reste dans l'onglet, avec ce qui était écrit, si la réponse se perd. Pas le motif : un poste se partage. */
import '../paiement/navigateur';

type Champ = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Attente = { cle: string; champs: Record<string, string> };
const neuve = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((n) => n.toString(16).padStart(2, '0')).join('');

document.querySelectorAll<HTMLInputElement>('.rh-drawer input[name="cle"]').forEach((champ) => {
  const tiroir = champ.closest<HTMLElement>('.rh-drawer')!;
  const envoi = tiroir.querySelector<HTMLButtonElement>('[data-envoyer]')!;
  const avis = tiroir.querySelector<HTMLElement>('[data-attente]')!;
  const libres = (): Champ[] =>
    [...tiroir.querySelectorAll<Champ>('[name]')].filter((c) => c !== champ && c.type !== 'hidden');
  /** Un geste sur une chose : une autre remise, ou un autre frais, a sa propre clé. */
  const ou = (): string => {
    const v = JSON.parse(tiroir.dataset.valeurs ?? '{}');
    return `emela:ajustement:${champ.dataset.compte ?? ''}:${tiroir.id}:${v.avoir ?? ''}:${v.frais ?? ''}`;
  };
  const lire = (): Attente | null => {
    try {
      return JSON.parse(sessionStorage.getItem(ou()) ?? 'null');
    } catch {
      return null;
    }
  };
  const garder = (attente: Attente | null): void => {
    try {
      if (attente) sessionStorage.setItem(ou(), JSON.stringify(attente));
      else sessionStorage.removeItem(ou());
    } catch {
      /* stockage refusé : la clé tient encore tant que la page est ouverte */
    }
  };
  const repartir = (): void => {
    garder(null);
    champ.value = neuve();
    avis.hidden = true;
  };

  tiroir.addEventListener('ouvert', () => {
    const attente = lire();
    champ.value = attente?.cle ?? neuve();
    avis.hidden = !attente;
    if (attente)
      for (const c of libres()) {
        if (c instanceof HTMLInputElement && c.type === 'radio') c.checked = attente.champs[c.name] === c.value;
        else if (c.name in attente.champs) c.value = attente.champs[c.name];
      }
  });
  avis.querySelector('[data-oublier]')!.addEventListener('click', () => {
    repartir();
    for (const c of libres())
      if (c instanceof HTMLInputElement && c.type === 'radio') c.checked = false;
      else if (!('readOnly' in c && c.readOnly)) c.value = '';
    libres()[0]?.focus();
  });
  // Après l'écouteur commun : le bouton n'est « en cours » que si l'envoi est vraiment parti.
  document.addEventListener('click', (e) => {
    if ((e.target as Element).closest('[data-envoyer]') !== envoi || envoi.dataset.envoi !== 'en-cours') return;
    const champs: Record<string, string> = {};
    for (const c of libres())
      if (c.name !== 'motif' && (!(c instanceof HTMLInputElement && c.type === 'radio') || c.checked))
        champs[c.name] = c.value;
    garder({ cle: champ.value, champs });
  });
  envoi.addEventListener('repondu', (e) => {
    const { ok, data } = (e as CustomEvent).detail;
    if (ok || (data.error && !data.incertain)) repartir();
  });
});
