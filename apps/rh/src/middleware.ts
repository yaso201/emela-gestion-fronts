import { estRefus, VOIENT_LES_MONTANTS } from '@emela/shared/rh-data';
import { defineMiddleware } from 'astro:middleware';
import type { APIContext, MiddlewareNext } from 'astro';
import { avecAdresse, avecSession, frappeProfile } from '@emela/shared/session';

// Routes publiques (avant authentification).
const PUBLIC = [
  '/connexion',
  '/mot-de-passe',
  '/api/login',
  '/api/logout',
  '/api/mot-de-passe',
  // Payer en ligne : le payeur n'a pas de compte, son lien parle pour lui. Éteint, ces portes disent « introuvable ».
  '/payer',
  '/payer/retour',
  '/api/en-ligne/lien',
  '/api/en-ligne/payer',
  '/api/en-ligne/suivi',
  '/api/en-ligne/recu',
  '/api/en-ligne/avis',
];
const isAsset = (p: string) => p.startsWith('/_astro/') || /\.[a-z0-9]+$/i.test(p);

const SCOLARITE = ['finance', 'dir'];
// La comptabilité : la finance y travaille, la direction y lit tout (DEC-386). Ni la RH ni la paie n'y entrent.
const COMPTABILITE = ['finance', 'dir'];
// Le métier « Caisse » : trouver un étudiant, encaisser, donner le reçu, compter son tiroir. Rien d'autre.
const GUICHET = [...SCOLARITE, 'caisse'];
const CLOTURE = ['paie', 'finance', 'dir'];
const DECLARATIONS = ['paie', 'gest_rh', 'finance', 'dir', 'admin'];

// Gate par page : profils autorisés à charger chaque route (miroir du nav RhLayout).
// Empêche l'URL-hacking ET les 500 du back ; les /api/* restent gardées par le back.
// `'*'` = toute personne avec accès RH (is_rh). Toute page NON listée est refusée
// (default-deny) : l'ajout d'une page sans entrée ici ne crée pas de faille.
const ROUTE_PROFILES: Record<string, string[]> = {
  '/': ['*'], // index → redirige vers /cockpit (qui est gardé)
  '/cockpit': ['manager', 'gest_rh', 'dir', 'admin'],
  '/personnel': ['gest_rh', 'manager', 'dir', 'admin'],
  '/fiche': ['gest_rh', 'manager', 'dir', 'admin'],
  '/demandes': ['manager', 'gest_rh', 'dir', 'admin'],
  '/contrats': ['gest_rh', 'paie', 'dir', 'admin'],
  '/recrutement': ['manager', 'gest_rh', 'dir', 'admin'],
  // Les départs : la RH demande, la direction décide, la paie solde.
  '/separations': ['gest_rh', 'paie', 'dir', 'admin'],
  // Maternité, maladie, accident : la RH demande, la direction décide, la paie suit ce que la CNSS doit.
  '/absences': ['gest_rh', 'paie', 'dir', 'admin'],
  // La gestionnaire RH ne lit aucun salaire : le serveur la refuse, et la page le dit.
  '/augmentations': ['gest_rh', 'paie', 'dir', 'admin'],
  '/evaluations': ['gest_rh', 'dir', 'admin'],
  '/paie': ['paie', 'finance', 'dir', 'admin'],
  '/paie/controle': ['paie', 'finance', 'dir'],
  // Le responsable RH demande un rappel ; le reste de la paie lui est fermé.
  '/paie/rappels': ['paie', 'gest_rh', 'dir', 'admin'],
  // Mêmes personnes : le responsable RH saisit une retenue. Le serveur tranche sur le rôle exact.
  '/paie/retenues': ['paie', 'gest_rh', 'dir', 'admin'],
  // La comptabilité n'y lit que des totaux ; les trois autres pages portent des noms et des comptes.
  '/paiement': ['paie', 'finance', 'dir'],
  '/paiement/cheques': VOIENT_LES_MONTANTS,
  '/paiement/carnet': VOIENT_LES_MONTANTS,
  '/paiement/acomptes': VOIENT_LES_MONTANTS,
  // Les vacataires sont une dépense, pas de la paie : la comptabilité les lit en entier.
  '/paiement/vacataires': ['paie', 'finance', 'dir'],
  '/vacataires': ['gest_rh', 'dir', 'admin'],
  '/vacataires/heures': ['gest_rh', 'paie', 'finance', 'dir', 'admin'],
  '/vacataires/campus': ['gest_rh', 'paie', 'finance', 'dir', 'admin'],
  '/vacataires/etat': ['gest_rh', 'paie', 'finance', 'dir', 'admin'],
  '/vacataires/saisie': ['gest_rh', 'admin'],
  '/vacataires/notes': ['gest_rh', 'paie', 'finance', 'dir', 'admin'],
  '/vacataires/comptes': ['gest_rh', 'paie', 'dir'],
  '/vacataires/reglages': ['gest_rh', 'dir', 'admin'],
  '/vacataires/registre': ['paie', 'finance', 'dir'],
  // La scolarité : la finance y tient la caisse, la direction y lit tout. L'administrateur technique n'y a rien à faire.
  '/scolarite': GUICHET,
  '/scolarite/etudiant': GUICHET,
  '/scolarite/caisse': GUICHET,
  '/scolarite/a-traiter': SCOLARITE,
  '/scolarite/retards': SCOLARITE,
  '/scolarite/grille': SCOLARITE,
  '/scolarite/mauvais-prix': SCOLARITE,
  '/scolarite/banque': SCOLARITE,
  '/scolarite/inscrits': SCOLARITE,
  '/scolarite/reprise': SCOLARITE,
  // Réduire, arrêter, rendre : la finance demande, la direction approuve, et chacun lit tout.
  '/scolarite/ajuster': SCOLARITE,
  '/scolarite/arrets': SCOLARITE,
  '/scolarite/a-approuver': SCOLARITE,
  '/scolarite/rembourser': SCOLARITE,
  '/scolarite/avoirs': SCOLARITE,
  '/scolarite/candidats': SCOLARITE,
  '/scolarite/payeurs': SCOLARITE,
  '/scolarite/payeur': SCOLARITE,
  '/scolarite/virement': SCOLARITE,
  '/scolarite/changer': SCOLARITE,
  '/scolarite/tiers': SCOLARITE,
  '/scolarite/relances': SCOLARITE,
  '/scolarite/grille-suivante': SCOLARITE,
  '/scolarite/en-ligne': SCOLARITE,
  '/comptabilite': COMPTABILITE,
  '/comptabilite/depenses': COMPTABILITE,
  '/comptabilite/mois': COMPTABILITE,
  '/comptabilite/banque': COMPTABILITE,
  '/comptabilite/etats': COMPTABILITE,
  '/comptabilite/compte': COMPTABILITE,
  '/comptabilite/plan': COMPTABILITE,
  '/comptabilite/echeances': COMPTABILITE,
  '/scolarite/creances': SCOLARITE,
  // Primes : miroir des DocPerm de `Prime Assignment` ; le serveur tranche.
  '/primes': ['paie', 'gest_rh', 'dir', 'admin'],
  // `paie` : `Payment Manager` valide pour la finance, et porte ce profil (DEC-381).
  '/validation': ['manager', 'paie', 'finance', 'dir', 'admin'],
  // La finance y paie la CNSS et les impôts ; le serveur ne lui rend aucun état nominatif.
  '/declarations': DECLARATIONS,
  // La fin de l'exercice, et le relevé de chacun : la finance n'y lit que des totaux, le serveur tranche.
  '/cloture': CLOTURE,
  // Factures externes (DEC-38) : sans `paie` — Payroll User n'a pas de DocPerm
  // read sur Facture Externe (la page serait vide) ; l'enforcement reste back.
  '/factures-externes': ['gest_rh', 'dir', 'admin'],
  // Bénéficiaires externes (P6-02) : gest_rh/admin en écriture, dir en lecture
  // (rolebar readonly in-page). Miroir DocPerm : HR User r/w/c, Director r.
  '/beneficiaires-externes': ['gest_rh', 'dir', 'admin'],
  // Retraite (Lot 3.6) : HR-administré, lecture seule. Miroir de only_for
  // (HR User / Payroll User / Director / System Manager).
  '/retraite': ['gest_rh', 'paie', 'dir', 'admin'],
  // Courriers (délivrance d'attestations, DEC-26 attestations). Approbateurs =
  // HR_APPROVER_ROLES (HR User / Payroll User / Director / System Manager).
  '/courriers': ['gest_rh', 'paie', 'dir', 'admin'],
  '/modeles': ['gest_rh', 'paie', 'dir', 'admin', 'gestion_sm'],
  // Les ressources humaines embauchent, la direction approuve ; ouvrir un compte reste à l'administrateur.
  '/onboarding': ['gest_rh', 'dir', 'admin', 'gestion_sm'],
  // Le campus et l'admission : la finance rejoue une inscription, les RH un badge ; l'administrateur voit si la liaison tient.
  '/liaisons': ['finance', 'gest_rh', 'dir', 'admin'],
  // Nos filières et nos services : la responsable RH les tient, la direction les lit.
  '/services': ['gest_rh', 'dir', 'admin'],
  // Un classeur entier de personnes et de salaires : l'administrateur seul, comme au serveur.
  '/reprise': ['admin'],
  '/reprise/fiche': ['admin'],
  // La direction y accorde les réglages de la fin d'exercice ; la finance y lit, et demande, la comptabilité des versements. Les taux restent à
  // l'administration : le serveur les refuse aux autres.
  '/parametres': ['admin', 'gestion_sm', 'dir', 'finance'],
  '/audit-acces': ['admin', 'dir'],
  // La direction y marque « à retirer » ; elle ne retire rien.
  '/comptes': ['admin', 'gestion_sm', 'dir'],
};

// Défense en profondeur pour les routes API d'ÉCRITURE sensibles : le back gate
// déjà le rôle (403), mais on refuse aussi en amont au middleware pour ne pas
// dépendre uniquement du back. Miroir du gate de page correspondant.
const API_PROFILES: Record<string, string[]> = {
  '/api/parametres': ['admin', 'gestion_sm', 'dir'],
  // Recrutement : gate grossier au middleware ; le back fait le four-eyes fin
  // (Directeur valide ≠ demandeur, RH crée ≠ validateur).
  '/api/recrutement/demande': ['manager', 'gest_rh', 'dir', 'admin'],
  '/api/recrutement/validation': ['dir', 'admin'],
  '/api/onboarding': ['gest_rh', 'dir', 'admin', 'gestion_sm'],
  // Contrats : écriture REST gardée finement par les DocPerm back (HR User).
  '/api/contrats/creer': ['gest_rh', 'admin'],
  '/api/contrats/suspendre': ['gest_rh', 'admin'],
  '/api/contrats/suspensions': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/contrats/piece': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/reprise/geste': ['admin'],
  '/api/reprise/etat': ['admin'],
  '/api/reprise/document': ['admin'],
  '/api/liaisons/geste': ['finance', 'gest_rh', 'admin'], // le serveur tranche selon ce qui se rejoue
  // La RH propose, la direction approuve, la RH ou la paie applique : le serveur tranche geste par geste.
  '/api/contrats/avenant': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/separations/avant': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/separations/geste': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/separations/piece': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/absences/geste': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/absences/piece': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/augmentations/geste': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/augmentations/piece': ['gest_rh', 'paie', 'dir', 'admin'],
  '/api/audit-acces/revue': ['admin', 'dir'],
  '/api/comptes/chercher': ['admin', 'gestion_sm', 'dir'],
  '/api/comptes/geste': ['admin', 'gestion_sm', 'dir'],
  '/api/comptes/direction': ['admin'], // une fois, à l'installation
  '/api/services/geste': ['gest_rh', 'admin'],
  // Factures externes : le back gate finement (only_for + SoD contrôleur).
  '/api/factures/decision': ['gest_rh', 'dir', 'admin'],
  '/api/factures/transmission': ['gest_rh', 'dir', 'admin'],
  // Bénéficiaires externes : écriture REST gardée finement par les DocPerm back.
  '/api/beneficiaires/save': ['gest_rh', 'admin'],
  '/api/beneficiaires/archive': ['gest_rh', 'admin'],
  // Vacataires : le serveur tranche geste par geste, sur le rôle et sur qui a déjà signé.
  '/api/vacataires/personne': ['gest_rh', 'admin'],
  '/api/vacataires/heures': ['gest_rh', 'admin'],
  '/api/vacataires/geste': ['gest_rh', 'paie', 'finance', 'admin'],
  '/api/vacataires/piece': ['gest_rh', 'paie', 'finance', 'dir', 'admin'],
  '/api/vacataires/document': ['paie', 'finance', 'dir'],
  // La direction dit perdu l'argent qui manque à la banque, au-dessus du seuil : le serveur tranche geste par geste.
  '/api/scolarite/geste': GUICHET,
  // La direction rouvre un mois et accorde l'allumage ; l'administration le demande. Le reste, le serveur le leur refuse.
  '/api/comptabilite/geste': [...COMPTABILITE, 'admin', 'gestion_sm'],
  '/api/comptabilite/piece': COMPTABILITE,
  '/api/comptabilite/releve': ['finance'],
  '/api/comptabilite/classeur': COMPTABILITE,
  '/api/comptabilite/ecritures': COMPTABILITE,
  '/api/scolarite/tiroir': SCOLARITE,
  '/api/scolarite/recu': GUICHET,
  '/api/scolarite/document': SCOLARITE,
  '/api/scolarite/repartition': SCOLARITE,
  '/api/en-ligne/geste': SCOLARITE,
  '/api/en-ligne/copier': ['finance'],
  '/api/scolarite/creances/geste': ['finance'],
  '/api/scolarite/ajustements/geste': SCOLARITE, // le serveur tranche, geste par geste, sur qui a déjà signé
  // Les états, et ce qui se paie aux organismes : le serveur tranche, geste par geste.
  '/api/declarations/generate': DECLARATIONS,
  '/api/declarations/download': DECLARATIONS,
  '/api/declarations/geste': DECLARATIONS,
  '/api/cloture/geste': CLOTURE,
  '/api/cloture/releve': VOIENT_LES_MONTANTS,
  '/api/declarations/fichier': DECLARATIONS,
  // Les montants de chacun : à la paie et à la direction, jamais à la comptabilité.
  '/api/paie/geste': ['*'], // le serveur tranche, geste par geste, et le dit en clair
  '/api/paie/ecarts': ['*'],
  '/api/paie/rappel': ['paie', 'gest_rh', 'dir', 'admin'],
  '/api/paie/retenue': ['paie', 'gest_rh', 'dir', 'admin'],
  '/api/paie/piece': ['paie', 'gest_rh', 'dir', 'admin'],
  '/api/paie/personnes': ['paie', 'gest_rh', 'dir', 'admin'],
  '/api/paie/bulletins': VOIENT_LES_MONTANTS,
  '/api/paie/bulletin-pdf': VOIENT_LES_MONTANTS,
  '/api/paiement/geste': VOIENT_LES_MONTANTS,
  '/api/paiement/document': VOIENT_LES_MONTANTS,
  '/api/primes/affecter': ['paie', 'gest_rh', 'admin'],
  '/api/primes/terminer': ['paie', 'gest_rh', 'admin'],
  '/api/primes/retirer': ['paie', 'gest_rh', 'admin'],
  '/api/retraite/status': ['gest_rh', 'paie', 'dir', 'admin'],
  // Courriers RH (M2b) : cycle DEC-30 — le back gate chaque transition (rôle réel).
  '/api/courriers/lettres': ['gest_rh', 'dir', 'admin'],
};

/** Là, une route oubliée dans la table est refusée, au lieu de compter sur le serveur seul. */
const API_FERMEES = [
  '/api/paie/',
  '/api/paiement/',
  '/api/primes/',
  '/api/contrats/',
  '/api/reprise/',
  '/api/separations/',
  '/api/absences/',
  '/api/augmentations/',
  '/api/vacataires/',
  '/api/factures/',
  '/api/scolarite/',
  '/api/en-ligne/',
  '/api/comptabilite/',
  '/api/declarations/',
  '/api/cloture/',
  '/api/beneficiaires/',
  '/api/comptes/',
  '/api/audit-acces/',
  '/api/liaisons/',
  '/api/services/',
];

export const onRequest = defineMiddleware(async (context, next) => {
  const reponse = await avecAdresse(context, () => garder(context, next));
  // Ni page ni réponse au cache : « Précédent », après la déconnexion, ne remontre rien.
  reponse.headers.set('Cache-Control', 'no-store');
  return reponse;
});

const garder = async (context: APIContext, next: MiddlewareNext): Promise<Response> => {
  const sid = context.cookies.get('sid')?.value;
  // La route reconnue par l'application, et non l'adresse écrite : une barre finale, une barre double ou une lettre
  // encodée mènent à la même page, et ne doivent pas sauter la garde.
  const path = context.routePattern;
  const isPublic = PUBLIC.includes(path) || (path === '/404' && isAsset(context.url.pathname));

  if (isPublic) return avecSession({ sid }, () => next());

  // Pas de session → connexion.
  if (!sid) return context.redirect('/connexion');

  // Profil = vrais rôles back ; sert aussi de validation (null = sid invalide).
  const prof = await frappeProfile(sid);
  if (!prof) {
    context.cookies.delete('sid', { path: '/' });
    return context.redirect('/connexion');
  }

  // Gate d'accès à l'app RH. Pages : gate complet par profil. Routes API : le back
  // reste l'autorité (403), mais les écritures sensibles déclarées dans API_PROFILES
  // sont aussi refusées ici (défense en profondeur).
  const isApi = path.startsWith('/api/');
  if (isApi) {
    const apiAllowed = API_PROFILES[path];
    const admis = !apiAllowed
      ? !API_FERMEES.some((p) => path.startsWith(p))
      : prof.is_rh && (apiAllowed[0] === '*' || apiAllowed.some((p) => prof.profiles.includes(p)));
    if (!admis) {
      return new Response(JSON.stringify({ error: 'Non autorisé.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  } else if (path !== '/acces-refuse') {
    if (!prof.is_rh) return context.redirect('/acces-refuse');
    const allowed = ROUTE_PROFILES[path];
    // default-deny : page non déclarée OU aucun profil autorisé → refus.
    if (!allowed || (allowed[0] !== '*' && !allowed.some((p) => prof.profiles.includes(p)))) {
      return context.redirect('/acces-refuse');
    }
  }

  // Session + profils scopés à la requête (le layout filtre le nav avec).
  return avecSession({ sid, profiles: prof.profiles, roles: prof.roles, fullName: prof.fullName }, async () => {
    try {
      return await next();
    } catch (e) {
      // Un profil de l'écran couvre plusieurs rôles : le menu montre une page que le serveur ferme. On le dit, une fois.
      if (isApi || !estRefus(e)) throw e;
      return context.redirect('/acces-refuse?page=1');
    }
  });
};
