/** Le serveur a répondu non : ce n'est pas une panne, recharger n'y change rien. */
export const estRefus = (e: unknown): boolean => (e as { status?: number } | null)?.status === 403;

/** Dans la reprise d'erreur d'une page : un refus traverse, et `middleware.ts` le dit pour toutes ; une panne reste à la page. */
export const laisserLeRefus = (e: unknown): void => {
  if (estRefus(e)) throw e;
};
