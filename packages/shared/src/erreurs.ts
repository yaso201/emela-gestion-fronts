/* ============================================================
   @emela/shared — Les refus du serveur, dits en français clair.
   ------------------------------------------------------------
   Frappe explique ses refus (`_server_messages`), mais en anglais ou mot à mot,
   avec du HTML et des adresses du bureau. Ici : on lit la raison, on la
   nettoie, on traduit les refus connus. Une raison qu'on ne sait pas dire
   en français n'est PAS montrée brute : la page dit sa phrase de repli.
   ============================================================ */

/** Refus du serveur : le code HTTP, la raison si elle est montrable, et le nom du refus (`exc_type`). */
export class RefusServeur extends Error {
  readonly status: number;
  readonly raison: string;
  readonly type: string;
  constructor(appel: string, status: number, raison: string, type = '') {
    super(`benin_hr ${appel} → ${status}`);
    this.name = 'RefusServeur';
    this.status = status;
    this.raison = raison;
    this.type = type;
  }
}

/** Refus connus de Frappe / HRMS → notre phrase. `$1` reprend un groupe. Un site en français reçoit leur traduction, mot
 *  à mot et pleine de termes du bureau : chaque motif lit les deux langues (`tests/statique/refus-du-cadre.test.mjs`). */
const TRADUCTIONS: [RegExp, string][] = [
  // Congés
  [
    /has already applied for|a déjà postulé pour/i,
    'Vous avez déjà une demande de congé sur tout ou partie de ces dates.',
  ],
  [
    /insufficient leave balance|not enough leave balance|solde (de sortie|du congé est) insuffisant|pas assez de solde de congés/i,
    'Votre solde ne couvre pas cette demande.',
  ],
  [
    /application period cannot be outside leave allocation|hors de la période d.allocation de congé/i,
    'Aucun droit à congé n’est ouvert pour ces dates.',
  ],
  [
    /cannot be across two (non-consecutive )?(leave )?allocation|(être sur|dépasser) deux (périodes d.)?allocations/i,
    'La demande est à cheval sur deux périodes de droits : faites deux demandes.',
  ],
  [
    /leave applications? are holidays|applying for leave are holidays|vous demandez un congé sont des jour/i,
    'Ces jours sont déjà chômés : aucun congé à poser.',
  ],
  [
    /to date cannot be before from date|date de fin ne peut (pas )?être antérieure à la date de début/i,
    'La date de fin est avant la date de début.',
  ],
  [
    /(?:cannot be longer than|ne peu(?:t|vent)(?: pas)? être plus longs? que) (\d+)/i,
    'Ce type de congé est limité à $1 jours d’affilée.',
  ],
  [
    /backdated leave application|demandes? de congé (antidatée|rétrodatée)/i,
    'Un congé déjà passé ne se demande pas ici : adressez-vous aux RH.',
  ],
  [
    /salary already processed for period|salaire déjà traité pour la période/i,
    'La paie de cette période est déjà faite : adressez-vous aux RH.',
  ],
  [
    /holiday list|liste (de|des) (vacances|fêtes|jours fériés|jours non travaillés)/i,
    'Le calendrier des congés n’est pas encore relié à l’université : le logiciel le relie cette nuit. Demain, si rien n’a changé, prévenez l’administrateur.',
  ],
  [/self-approval for leaves/i, 'Vous ne pouvez pas valider votre propre congé.'],
  // Mot de passe
  [/incorrect password/i, 'Le mot de passe actuel est inexact.'],
  [/password size exceeded/i, 'Le nouveau mot de passe est trop long.'],
  [
    /easy to guess|commonly used password|very common password|top-\d+ common|better add a few more|repeated words|recent years|associated with you|uncommon words|harder to guess|common phrases|do(es)?n't help very much|keyboard pattern|facile à deviner|faciles à deviner|difficiles à deviner|mot de passe (très )?commun|mot de passe couramment|évite[zr] les (dates et les )?années|quelques lettres ou un autre mot|mots et les caractères répétés|phrases courantes|n.aident pas beaucoup|ne contribue pas beaucoup|(modèles|motif) de clavier/i,
    'Le nouveau mot de passe est trop facile à deviner : allongez-le, évitez les mots courants, les suites et les dates.',
  ],
  // Droits
  [
    /do not have (enough )?permission|not permitted|not allowed to access|does not have (doctype )?access|insufficient permission|accès au type de document via|n.a pas accès à ce document|^autorisation insuffisante pour|^(non autorisé|pas permis)|pas autorisé à accéder à cet(te page| enregistrement)|suffisamment d.autorisations/i,
    'Votre compte n’a pas le droit de faire cela.',
  ],
  // Saisie
  [/could not find|^impossible de trouver/i, 'Une des valeurs saisies n’existe pas.'],
  [
    /mandatory|value missing|valeur (absente|manquante) pour|^champs? obligatoires?( requis)? |^(renseignements )?obligatoires?( manquants)? :/i,
    'Il manque une information obligatoire.',
  ],
];

/** Messages d'accompagnement de Frappe, sans rapport avec le refus. */
const BRUIT = /^(please set default template|shared document with|email sent to)/i;

const FRANCAIS =
  /[àâçéèêîôùûœ]|\b[ldn]['’]\p{L}|\b(le|la|les|un|une|des|du|est|doit|ne|pas|vous|votre|être|avec|pour|dans)\b/iu;

/** Ôte le balisage, les adresses et les renvois de spécification (« (D10 §17.1) »). */
function nettoyer(message: string): string {
  return message
    .replace(/<br\s*\/?>|<\/li>|<\/p>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&apos;/g, '’')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*\((?=[^)]*(?:§|\bDEC-|\bT\d\d\b))[^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Refus de la paie et du paiement qui nomment tout ce qui est en cause : leur message passe entier. */
const REFUS_LONGS = new Set([
  'CycleIncompleteError',
  'TransmissionRefusedError',
  'ReversalRefusedError',
  'PaymentRefusedError',
  'PaymentChangedError',
  'PaymentOnStatementError',
  'ArrearsRefusedError',
  'ChequeRefusedError',
  'PerhapsOnStatementError',
  'AlreadyOursError',
]);

/** Message brut du serveur → phrase montrable, ou '' s'il n'y en a pas. */
export function direEnFrancais(brut: string, entier = false): string {
  const message = nettoyer(brut);
  if (!message || BRUIT.test(message)) return '';
  // « …, rien n'est enregistré. Cause : <une phrase de Frappe> » : ce que nous disons reste, la cause se traduit si elle peut.
  const composee = /^(.*rien n['’]est enregistré\.) Cause : (.*)$/i.exec(message);
  if (composee) return `${composee[1]} Cause : ${direEnFrancais(composee[2], entier) || 'à voir avec la comptabilité'}`;
  for (const [motif, phrase] of TRADUCTIONS) {
    const trouve = motif.exec(message);
    if (trouve) return phrase.replace('$1', trouve[1] ?? '');
  }
  return FRANCAIS.test(message) && (entier || message.length <= 400) ? message : '';
}

/** Raison d'un refus Frappe, lue dans le corps de la réponse. */
export function lireRaison(corps: any): string {
  const bruts: string[] = [];
  try {
    for (const m of JSON.parse(corps?._server_messages ?? '[]')) {
      const lu = typeof m === 'string' ? JSON.parse(m) : m;
      bruts.push(String(lu?.message ?? ''));
    }
  } catch {
    /* corps sans message exploitable */
  }
  if (typeof corps?.message === 'string') bruts.push(corps.message);
  if (typeof corps?.exception === 'string') bruts.push(corps.exception.replace(/^[\w.]+(Error|Exception):?\s*/, ''));
  // Le même refus peut être dit deux fois (message, puis exception).
  const entier = REFUS_LONGS.has(corps?.exc_type);
  return [...new Set(bruts.map((b) => direEnFrancais(b, entier)).filter(Boolean))].slice(0, 2).join(' ');
}

/** Lève un `RefusServeur` si la réponse n'est pas bonne ; la rend sinon. */
export async function exigerOk(res: Response, appel: string): Promise<Response> {
  if (res.ok) return res;
  const corps = await res.json().catch(() => ({}));
  throw new RefusServeur(appel, res.status, lireRaison(corps), String(corps?.exc_type ?? ''));
}

const json = (data: unknown, status: number): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Réponse JSON d'une route `/api/*` du front. */
export const repondre = (data: unknown, status = 200): Response => json(data, status);

export const FICHE_CHANGEE =
  'Cette fiche a changé depuis que vous l’avez lue. Rien n’a été enregistré : rechargez la page, puis refaites votre correction.';

/** Une erreur → `{ error }`, avec la raison du serveur, sinon la phrase de repli.
 *  Le journal du front ne reçoit que l'appel et le code : jamais le corps envoyé. */
export function repondreRefus(e: unknown, route: string, repli: string): Response {
  console.error(`[${route}]`, e instanceof Error ? e.message : 'erreur inconnue');
  if (!(e instanceof RefusServeur)) return json({ error: `${repli} Le serveur ne répond pas.` }, 502);
  const droit = e.status === 403 ? 'Votre compte n’a pas le droit de faire cela.' : '';
  // 401 est réservé au front (session expirée) ; un 5xx du serveur reste une panne.
  const status = e.status >= 500 ? 502 : e.status === 403 ? 403 : 400;
  if (e.type === 'TimestampMismatchError') return json({ error: FICHE_CHANGEE, recharger: true }, status);
  return json({ error: e.raison || droit || repli }, status);
}
