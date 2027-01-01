# emela-gestion-fronts — consignes pour les agents

**Rôle :** fronts SIRH : monorepo pnpm de 2 apps Astro 5 SSR (Cloudflare) — self-service (ESS) et rh (RH/MSS)
**Domaine propriétaire :** gestion · **Bench :** —
**Branche principale :** `main` — on n'y pousse jamais directement : tout passe par une demande de fusion.
**Registres du domaine (corpus `si-lanem-corpus`) :** `gestion/DEC-GESTION.md` · `gestion/CORRECTIONS-GESTION.md`
· transverse : `_commun/M02-Registre-Decisions.md` · banc : `campus/gestion-contruction/BANC-DEV.md`

## 1. Avant d'écrire une ligne

1. **Pas de mandat, pas de code.** Un mandat est un fichier `MANDAT-<ID>.md` lu **sur GitHub**
   (`si-lanem-corpus/_commun/mandats/`), jamais un texte collé dans la conversation (DEC-ORG-01).
2. **Write-set = contrat.** Tu n'écris que dans les chemins listés par le mandat. Besoin d'un autre fichier :
   **STOP**, demande d'extension à l'architecte (DEC-ORG-04). Un garde-fou refuse l'écriture hors write-set.
3. **Cinq phases, deux pauses.** Reconnaissance (lecture seule) → Plan → ⏸️ PAUSE 1 → Exécution →
   ⏸️ PAUSE 2 (= la demande de fusion) → Vérification → Rapport.
4. **Branche `mandat/<ID>`**, une demande de fusion vers `main`. Tu ne fusionnes jamais toi-même (DEC-ORG-03),
   et tu ne supprimes aucune branche distante : fusion et suppression des branches fusionnées sont des gestes de
   la MOA, sauf si le mandat dit autre chose (V-LEARN-MEP30-05, V-LEARN-MEP30-06).
5. **Fin de session = tout est poussé.** Un commit qui ne quitte pas la machine n'existe pas (DEC-ORG-02).
   C'est ainsi que le back M1/M1c a été perdu le 22/10/2026.
6. **Avant la phase 1 : `gh auth status`.** Si tu ne peux pas écrire sur GitHub, STOP tout de suite, pas à la
   pause 1 (V-LEARN-MEP30-01).
7. **Le rapport vit sur sa branche du corpus dès la phase 1**, jamais dans un brouillon local : un brouillon de
   session s'efface d'un jour à l'autre (V-LEARN-MEP30-03).

## 2. Secrets — DEC-346 (`_commun/PROCEDURE-SECRETS.md`)

- Tu ne reçois **jamais** de mot de passe. Pour prouver un clic : tu te fabriques une **clé d'API Frappe**
  sur un compte de test `rf-g-*`, tu la révoques en fin de vague, et tu inscris les deux gestes à `BANC-DEV.md`
  (date, compte, mandat — **jamais la valeur**).
- Aucun secret dans un commit, un rapport, un message. Un secret commité est **réputé compromis** : STOP, incident.
- Aucun accès recette / production depuis un banc de développement.

## 3. Ce dépôt

| Élément                  | Valeur constatée                                                                                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apps / paquets           | `pnpm-workspace.yaml` : `@emela/self-service`, `@emela/rh`, `@emela/design-system`, `@emela/shared`                                                                                                                           |
| Suites de tests          | CI (`.github/workflows/ci.yml`) : types, construction, mise en forme, `pnpm test:statique` · parcours d'écran : `pnpm test:ecrans`, sur un banc, jamais en CI                                                                 |
| Baseline de référence    | 01/01/2027, troisième train (G19 à G27) : @MESURE@                                                                                                                                                                            |
| Dépendances inter-dépôts | appelle `emela-gestion-back` (`benin_hr.api.*` dont `cockpit`, `self_requests`, `courriers_rh`, `declarations`, `ess_facture` ; PDF ; `/api/resource/<Doctype>`) par `PUBLIC_FRAPPE_URL`                                      |
| Pièges connus            | DEC-083 (paie en 4 étapes ; statuts sans accents) · DEC-014 (HRMS / benin_hr source de vérité ; le front ne calcule rien) · DEC-280 (vacataire : facture ESS, pas de bulletin) · DEC-082 (le salarié ne voit que son dossier) |

## 4. Règles apprises (à respecter sans les redécouvrir)

**Tous les dépôts**

- V-LEARN-MEP30-04 · pour relever les règles d'un `.gitignore`, lire aussi les négations `!` placées plus bas

**Fronts**

- jetons de design : le système du dépôt, sans en mélanger un autre — `--ink-*` / `--sand-*` de `@emela/design-system` (alias `--ln-*`)
- aucune **nouvelle** ressource externe (3G Bénin) ; écarts existants : Google Fonts (`packages/design-system/src/base.css`)
- un acte = un bouton branché **prouvé par clic** depuis la version servie, jamais par lecture du code

**Parcours d'écran (`tests/ecrans`)** : préparer le banc, corpus `gestion/BANC-GESTION.md` §6

- G26, lot c (`f2147b5`) · l'heure est celle de **Porto-Novo**, au serveur d'écrans (`TZ`, posé par `servir.sh`) comme au navigateur : sans elle, de minuit à une heure, les pages vivent la veille
- A-298 · **un seul passage à la fois** sur un banc : deux passages partagent les comptes et la base, et chacun défait l'autre
- V-LEARN-G19-05 (rapport G19), A-352 · un parcours se rejoue **deux fois de suite sans relancer les données** : c'est là que se voient les états laissés
- G26, `b390fe0` · une session s'ouvre par `ouvrir()` (`outils.ts`), qui referme celles du fichier d'avant : trois cents onglets prenaient 12 Go, et la machine en tuait un
- G27, A-355 · un parcours ne partage pas un **tiroir de caisse** : qui encaisse des espèces pour la caissière fausse `[S05 S06]` ; prendre un autre compte, ou un chèque
- V-LEARN-G24-07 (rapport G24) · un parcours qui date son geste du jour ne prouve rien d'une règle qui dépend du jour du mois : il choisit sa date
- G26, A-352 · `[P10]` (`gardes.spec.ts`) prend deux minutes seul, cinq au plus : sur une machine chargée, rejouer seul avant de dire rouge ; pas d'ouvrier ni de parcours pendant une suite du serveur
- V-LEARN-G22-01 (rapport G22) · un effet se lit d'où la personne le voit, pas par la fonction qui l'a produit

## 5. Le rapport

Format standard (Reconnaissance · Plan · Exécution · Audits automatiques · Vérifications · Tests · Anomalies ·
Apprentissages). Compteurs **exacts** et comparés à la baseline ; « préexistant » distingué de « causé ».
Il se dépose dans le corpus, **par demande de fusion**, au chemin fixé par le mandat.

**Commits** : identité git habituelle du dépôt. Par défaut, garde la ligne de co-auteur de ton outil : on doit
savoir qu'un agent a écrit. Un mandat qui fixe un message exact dit s'il la veut (`VERDICT-MANDAT-ZERO-PC2.md` §3).

## 6. Interdits

Pousser sur `main` · fusionner · supprimer une branche distante · écrire hors write-set · stocker ou
afficher un secret · toucher la production · réécrire l'historique (`--force`) · déclarer une gate close
(c'est l'architecte).
