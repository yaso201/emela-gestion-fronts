/* Les codes que la paie du serveur peut rendre ont-ils tous leur texte à l'écran, et l'écran n'en garde-t-il
   aucun de mort ? Se joue à la main, avec un dépôt du serveur à côté :
       node tests/statique/codes-serveur.mjs ../emela-gestion-back
   À l'écran, un code inconnu s'affiche quand même avec la raison du serveur ; ici, il rougit. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const back = process.argv[2];
if (!back) {
  console.error('Usage : node tests/statique/codes-serveur.mjs <chemin du dépôt emela-gestion-back>');
  process.exit(2);
}
const lire = (chemin) => readFileSync(join(back, 'apps/benin_hr/benin_hr', chemin), 'utf8');
const cycle = lire('api/payroll_cycle.py');
const paiement = lire('api/payroll_payment.py');
const suivi = lire('hr_localization/doctype/rappel_paie/rappel_paie.py');
const propositions = lire('api/rappels.py');
const ecran = ['paie-textes.ts', 'rappels-textes.ts']
  .map((f) => readFileSync(new URL(`../../packages/shared/src/rh/${f}`, import.meta.url), 'utf8'))
  .join('\n');

/** Les clés d'un dictionnaire écrit en début de ligne, jusqu'à son accolade fermante. */
function cles(source, debut, cle) {
  const depart = source.indexOf(`\n${debut} = {\n`);
  if (depart < 0) throw new Error(`« ${debut} » introuvable : la source a changé de forme.`);
  const bloc = source.slice(depart, source.indexOf('\n}', depart));
  const trouvees = [...bloc.matchAll(cle)].map((m) => m[1]);
  if (!trouvees.length) throw new Error(`« ${debut} » est vide : la source a changé de forme.`);
  return trouvees;
}
const serveur = (source, nom) => cles(source, nom, /^ {4}"([A-Z_]+)":/gm);
const table = (nom) => cles(ecran, `export const ${nom}: ${TYPES[nom] ?? 'Table'}`, /^ {2}([A-Z_]+): \{/gm);

// Les raisons d'un acompte reporté sont écrites dans le corps d'une fonction, pas dans un dictionnaire.
const acomptes = cycle.slice(cycle.indexOf('def _acomptes_report('));
const code = /code=\(([\s\S]*?)\),/.exec(acomptes);
if (!code) throw new Error('Les raisons des acomptes sont introuvables : la source a changé de forme.');

// Un calcul refusé porte un code à lui, écrit là où le bulletin se calcule.
const calcul = [...cycle.matchAll(/^ +return "([A-Z_]+)", CALCULATION_REASON/gm)].map((m) => m[1]);
if (!calcul.length) throw new Error('Le code du calcul refusé est introuvable : la source a changé de forme.');

const TYPES = {
  RAPPELS: 'Record<string, Texte & { aTraiter?: boolean }>',
  PROPOSITIONS: 'Record<string, { texte?: string; formulaire: boolean }>',
};
const COUPLES = {
  RAPPELS: serveur(suivi, 'REPORT'),
  PROPOSITIONS: serveur(propositions, 'PROPOSALS'),
  LAISSES: [...new Set([...serveur(cycle, 'SKIP_REASONS'), ...calcul])],
  ALERTES: serveur(cycle, 'WARNINGS'),
  ACOMPTES: [...code[1].matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]),
  CHANGEMENTS: serveur(cycle, 'PAY_CHANGES'),
  ECARTS: serveur(cycle, 'GAPS'),
  CONTROLE: ['GAPS', 'PENDING', 'TO_CHECK'].flatMap((nom) => serveur(paiement, nom)),
};
let defauts = 0;
for (const [nom, codes] of Object.entries(COUPLES)) {
  const textes = table(nom);
  for (const c of codes.filter((c) => !textes.includes(c))) {
    defauts++;
    console.log(`${nom} : « ${c} », rendu par le serveur, n'a pas de texte à l'écran.`);
  }
  for (const c of textes.filter((c) => !codes.includes(c))) {
    defauts++;
    console.log(`${nom} : « ${c} » a un texte, mais le serveur ne le rend plus.`);
  }
  console.log(`${nom} : ${codes.length} codes comparés.`);
}
process.exit(defauts ? 1 : 0);
