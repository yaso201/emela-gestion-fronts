/* Un clic, l'écriture du jour. Le serveur refuse, ou dit ce qu'il a écrit. */
import { faire } from '../../paiement/navigateur';

const bouton = document.querySelector<HTMLButtonElement>('[data-ecrire]');
bouton?.addEventListener('click', () => void faire(bouton, {}));
