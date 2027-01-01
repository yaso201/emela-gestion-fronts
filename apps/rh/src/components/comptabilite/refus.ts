/** La case « j'ai vérifié » ne vaut que pour le refus que l'on vient de lire : il repart avec elle, et un refus de plus la décoche. */
export function garderLeRefus(tiroir: HTMLElement | null, type: string): void {
  tiroir?.addEventListener('repondu', (e) => {
    const rendu = (e as CustomEvent).detail?.data;
    if (rendu?.type !== type) return;
    tiroir.querySelector<HTMLInputElement>('[name="vues"]')!.value = rendu.error ?? '';
    tiroir.querySelector<HTMLInputElement>('[name="confirme"]')!.checked = false;
  });
}
