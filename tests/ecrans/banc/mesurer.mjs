/* Ouvre chaque page, sous chaque métier, et dit sa durée et les requêtes qu'elle coûte au serveur.

   Après `charge.py`, le serveur de Frappe lancé par `serveur_compteur.py` (qui écrit une ligne par demande) et les écrans servis :
     node tests/ecrans/banc/mesurer.mjs <comptes.json> <mesure.jsonl> <sortie.json> [compte,compte…]
   Une page se mesure à la seconde visite : la première paie des caches qu'un serveur en service a déjà. Il ne fait que lire. */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const [, , comptesJson, journal, sortie, seuls] = process.argv;
const RH = process.env.EMELA_RH_URL ?? 'http://127.0.0.1:4322';
const ESS = process.env.EMELA_ESS_URL ?? 'http://127.0.0.1:4321';
const secrets = JSON.parse(readFileSync(comptesJson, 'utf8'));
const METIERS = (seuls ?? 'caissiere,compta,chefcompta,finance,direction,gestpaie,rh,drh,filiere,admin').split(',');
const depart = [
  '/',
  '/absences',
  '/audit-acces',
  '/augmentations',
  '/beneficiaires-externes',
  '/cloture',
  '/cockpit',
  '/comptabilite',
  '/comptabilite/banque',
  '/comptabilite/compte',
  '/comptabilite/depenses',
  '/comptabilite/echeances',
  '/comptabilite/etats',
  '/comptabilite/mois',
  '/comptabilite/plan',
  '/comptes',
  '/contrats',
  '/courriers',
  '/declarations',
  '/demandes',
  '/evaluations',
  '/factures-externes',
  '/fiche',
  '/liaisons',
  '/modeles',
  '/onboarding',
  '/paie',
  '/paie/controle',
  '/paie/rappels',
  '/paie/retenues',
  '/paiement',
  '/paiement/acomptes',
  '/paiement/carnet',
  '/paiement/cheques',
  '/paiement/vacataires',
  '/parametres',
  '/personnel',
  '/primes',
  '/recrutement',
  '/reprise',
  '/retraite',
  '/scolarite',
  '/scolarite/a-approuver',
  '/scolarite/a-traiter',
  '/scolarite/arrets',
  '/scolarite/avoirs',
  '/scolarite/banque',
  '/scolarite/caisse',
  '/scolarite/candidats',
  '/scolarite/creances',
  '/scolarite/en-ligne',
  '/scolarite/grille-suivante',
  '/scolarite/grille',
  '/scolarite/inscrits',
  '/scolarite/mauvais-prix',
  '/scolarite/payeurs',
  '/scolarite/relances',
  '/scolarite/reprise',
  '/scolarite/retards',
  '/scolarite/tiers',
  '/scolarite/virement',
  '/separations',
  '/services',
  '/vacataires',
  '/vacataires/campus',
  '/vacataires/comptes',
  '/vacataires/heures',
  '/vacataires/notes',
  '/vacataires/registre',
  '/vacataires/reglages',
  '/vacataires/saisie',
  '/validation',
]; // fmt: skip

const demandes = (depuis) =>
  readFileSync(journal)
    .subarray(depuis)
    .toString()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((d) => d.chemin.startsWith('/api'));

const navigateur = await chromium.launch();
const rendu = [];
async function visiter(application, compte, chemins) {
  const contexte = await navigateur.newContext({ locale: 'fr-FR', timezoneId: 'Africa/Porto-Novo' });
  const page = await contexte.newPage();
  await page.goto(`${application}/connexion`);
  await page.locator('#usr').fill(`rf-g-${compte}@exemple.test`);
  await page.locator('#pwd').fill(secrets[compte]);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/connexion'));
  const vus = new Map();
  const attente = [...chemins];
  while (attente.length) {
    const chemin = attente.shift();
    const url = new URL(chemin, application);
    const sorte = `${url.pathname}?${[...url.searchParams.keys()].sort().join('&')}`;
    if ((vus.get(sorte) ?? 0) >= 1 || vus.size > 160) continue;
    vus.set(sorte, 1);
    let mesure;
    for (const _ of [1, 2]) {
      const depuis = statSync(journal).size;
      const debut = performance.now();
      const reponse = await page
        .goto(url.href, { timeout: 180_000 })
        .catch((e) => ({ status: () => String(e).slice(0, 80), headers: () => ({}) }));
      const s = (performance.now() - debut) / 1000;
      if (new URL(page.url()).pathname === '/acces-refuse') break;
      await page.waitForTimeout(60);
      const d = demandes(depuis);
      mesure = {
        compte,
        page: url.pathname + url.search,
        sorte,
        statut: reponse?.status(),
        s: +s.toFixed(2),
        demandes: d.length,
        requetes: d.reduce((n, x) => n + x.n, 0),
        detail: d.sort((a, b) => b.s - a.s).slice(0, 6),
      }; // fmt: skip
    }
    if (!mesure) continue;
    rendu.push(mesure);
    writeFileSync(sortie, JSON.stringify(rendu));
    const liens = await page.locator('a[href^="/"]').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
    for (const lien of liens)
      if (!/^\/(api|connexion|deconnexion|acces-refuse)/.test(lien)) attente.push(lien.split('#')[0]);
  }
  await contexte.close();
}
const dire = (compte) => (e) => console.log(`${compte} n'a pas été visité : ${String(e).split('\n')[0]}`);
for (const compte of METIERS) await visiter(RH, compte, depart).catch(dire(compte));
if (!seuls)
  for (const compte of ['salarie', 'vacataire', 'responsable']) await visiter(ESS, compte, ['/']).catch(dire(compte));
await navigateur.close();

rendu.sort((a, b) => b.s - a.s);
for (const r of rendu.slice(0, 40))
  console.log(
    r.s.toFixed(2).padStart(7),
    String(r.requetes).padStart(6),
    String(r.demandes).padStart(3),
    r.compte.padEnd(11),
    r.page,
  );
console.log(`${rendu.length} pages ; ${rendu.filter((r) => r.s > 2).length} au-dessus de deux secondes`);
