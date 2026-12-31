# Déploiement — emela SIRH (front ESS + RH/MSS)

Deux apps Astro (`apps/self-service`, `apps/rh`) dans un monorepo pnpm, partageant
`@emela/design-system` et `@emela/shared`. Back : `benin_hr` (Frappe/ERPNext).

---

## 0. TL;DR

```bash
corepack enable && corepack prepare pnpm@9.12.0 --activate
pnpm install
pnpm check            # typecheck (doit être 0 erreur)
pnpm build            # build des 2 apps + packages
```

Puis : **(b)** basculer la source de
données `mock → frappe`. Voir ci-dessous.

---

## 1. Rendu : SSR (✅ ACTIF)

Les 2 apps sont en **SSR** (`output: 'server'`, adapter **`@astrojs/node`**, servis par **notre** serveur) : le code de
frontmatter (`const x = await getX()`) s'exécute **PAR REQUÊTE**, ce qui propage la session de
l'utilisateur au back → chaque salarié voit SES données (indispensable avec `frappeSource`).

| Mode                      | Effet                                     | Statut                                |
| ------------------------- | ----------------------------------------- | ------------------------------------- |
| **SSR + `frappeSource`**  | frontmatter par requête, session propagée | ✅ **configuré (prod)**               |
| Statique + `mockSource`   | données de démo figées au build           | démo (repasser `source = mockSource`) |
| Statique + `frappeSource` | ❌ fetch au build sans session → faux     | à ne pas faire                        |

> **`EMELA_ADRESSE`** (à la construction) : l'adresse publique de l'application, `https://…`. Sans elle, Astro ne croit ni
> `Host` ni `X-Forwarded-Proto`, et refuse ses propres formulaires. Par défaut : l'adresse du banc.
> **L'adresse de la personne** vient de `X-Forwarded-For` : nginx, devant l'application, la **remplace** toujours.

---

## 2. Source de données : `frappeSource` (✅ ACTIF)

La source active est **`frappeSource`** dans les deux `index.ts` (`mockSource` conservé pour
revenir à la démo : remettre `const source = mockSource`).

```ts
// packages/shared/src/{,rh/}data/index.ts
const source: DataSource = frappeSource; // ← actif (back benin_hr)
```

**Aucune page à modifier.** Les clients ciblent la surface back RÉELLE (méthodes
whitelistées `cockpit.*`/`analytics.*`/`declarations.*`/`get_team_pending`/`retirement_*`

- REST `/api/resource` scopé par les permissions back). Voir le tableau **BACK-GAP** du
  README principal pour les getters encore en repli vide (à combler côté back si l'écran les exige).

---

## 3. Environnement

Les deux se lisent **à la construction** :

- `PUBLIC_FRAPPE_URL` : où l'application joint Frappe, `http://127.0.0.1:<port>` sur le serveur.
- `EMELA_ADRESSE` : où une personne ouvre l'application, `https://…`.

---

## 4. Authentification & sécurité

- L'application garde la session dans un témoin fermé aux scripts (`HttpOnly`, `Secure`) et parle seule à Frappe. Le
  navigateur ne joint jamais Frappe : ni CORS, ni clé d'API.
- **Garde de routes par rôle** : le sélecteur de 6 rôles du back-office `rh` est une **commodité
  d'affichage**, **PAS une sécurité**. La sécurité réelle = les permissions `benin_hr` côté back
  (`permission_query_conditions` + `frappe.only_for`), déjà en place. Ne jamais s'y fier côté front.

---

## 5. Déploiement

**Un seul chemin : notre serveur** (DEC-347, DEC-378). Aucun salaire ne passe chez un tiers. Les scripts sont dans
`emela-gestion-back/scripts/serveur/` ; le mode d'emploi, au corpus, dans `gestion/G12-B1/LE-JOUR-DU-SERVEUR.md`.

- Chaque application est un service Node, sur `127.0.0.1` : `HOST=127.0.0.1 PORT=4322 node apps/rh/dist/server/entry.mjs`.
- nginx tient le https, l'adresse de la personne et les en-têtes de sécurité.
- `PUBLIC_FRAPPE_URL` désigne l'entrée **interne** de Frappe. Elle est écrite dans l'application à la construction, et
  le navigateur ne la voit pas : l'installateur le vérifie.

---

## 6. CI/CD

`.github/workflows/ci.yml` exécute `install → check → build → format:check` sur push/PR.
Garder `pnpm check` **bloquant** (0 erreur exigé).

---

## 7. Checklist de mise en production

- [x] `pnpm install && pnpm check && pnpm build` — vert (SSR).
- [x] **SSR** activé (`output: 'server'` + adapter Node sur les 2 apps).
- [x] Source = `frappeSource` (back benin_hr) dans les 2 `data/index.ts`.
- [x] `PUBLIC_FRAPPE_URL` et `EMELA_ADRESSE` : posées par l'installateur.
- [x] Auth : l'application garde le `sid` et parle seule au serveur ; aucun CORS.
- [ ] Brancher `hrLogout` + redirection de connexion.
- [ ] Combler les **BACK-GAP** côté `benin_hr` si les écrans concernés sont activés
      (colleagues, documents, évaluations, suivi déclarations, séparations, modèles).
- [ ] Vérifier les permissions par rôle **côté back** (le filtrage front n'est pas une sécurité).
