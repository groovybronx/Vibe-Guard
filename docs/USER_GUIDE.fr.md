# Guide Utilisateur — VibeGuard

> **Objectif :** Passer d'un dossier vide (ou d'une idée vague) à un projet propre, structuré, sécurisé et prêt pour la production avec votre agent IA — sans devoir maîtriser les commandes Git avancées ni la configuration DevOps.

---

## 1. Qu'est-ce que VibeGuard et comment ça fonctionne ?

VibeGuard est composé de **deux éléments complémentaires** qui travaillent ensemble :

1. **Le Plugin Antigravity (`plugin/`)** — _Le cerveau dans votre conversation IA_
   - Il guide l'agent IA automatiquement grâce à des **Hooks** (déclencheurs silencieux), des **Skills** (méthodes étape par étape) et des **Règles**.
   - Il fournit le **Cockpit MCP (`vibeguard_cockpit`)** directement dans Antigravity (`aux_pane` ou vue globale).
2. **L'Extension IDE (`.vsix`)** — _Les capteurs visuels dans votre éditeur_
   - Elle affiche en temps réel le **Blast Radius** (jauge d'impact des modifications) dans la barre de statut en bas de l'éditeur.
   - Elle surligne dans le code les pièges courants du vibecoding (**Radar**).
   - Elle propose la barre latérale VibeGuard (Cockpit + Radar).

> **Bon à savoir :** Le plugin n'exécute pas d'appels LLM coûteux en arrière-plan. Ses vérifications locales (Git, Blast Radius, Radar, détection de stack) sont déterministes et rapides.

---

## 2. Ce que le plugin fait tout seul (Hooks automatiques)

Dès que le plugin est actif dans Antigravity, trois garde-fous fonctionnent automatiquement sans action de votre part :

| Moment                                  | Hook           | Ce qu'il fait concrètement                                                                                                                                                                                                                                                                                                                                                                                                            |
| :-------------------------------------- | :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Ouverture de session**                | `SessionStart` | Analyse le dossier (dossier vide, docs manquantes, stack détectée, avancement du plan actif `docs/plan/*/plan.md` ou `PRD.md`) et donne le contexte exact à l'agent IA.                                                                                                                                                                                                                                                               |
| **Avant qu'un outil écrive ou exécute** | `PreToolUse`   | • Si vous n'avez pas encore de `PRD.md`, rappelle gentiment à l'agent de cadrer le projet avant de coder.<br>• Si vous éditez directement sur `main` avec un dépôt GitHub connecté, suggère de créer une branche.<br>• **Bloque** `git push --force` sur `main`/`master` et les commandes destructrices sur `.git`.<br>• Crée automatiquement un **Auto-Snapshot** Git isolé avant une vague de modifications (avec délai anti-spam). |
| **Fin de tâche de l'agent**             | `Stop`         | Rappelle de vérifier les tests / le lint et de garder `docs/plan/*/plan.md`, `PRD.md`, `ARCHITECTURE.md`, `README.md` et `AGENTS.md` synchronisés.                                                                                                                                                                                                                                                                                    |

---

## 3. Les 4 Skills intégrés (Comment piloter l'agent)

Les **Skills** sont des modes opératoires que l'agent active selon votre besoin (vous pouvez aussi les mentionner directement dans le chat) :

1. **`vibeguard-kickoff`** _(Démarrage de projet)_
   - **Quand :** Vous partez d'un dossier vide ou d'une idée floue.
   - **Ce qu'il fait :** Pose 3 à 6 questions courtes pour clarifier votre besoin, puis génère le cadrage produit (`PRD.md` avec exigences `REQ-*`), `ARCHITECTURE.md`, `README.md`, `AGENTS.md` et le premier plan d'exécution (`docs/plan/<YYYYMMDD>-mvp/plan.md`) avant la première ligne de code.
2. **`vibeguard-milestone`** _(Construction par étapes)_
   - **Quand :** Vous voulez développer une fonctionnalité, corriger un bug ou avancer sur l'étape suivante.
   - **Ce qu'il fait :** Impose de passer par `/plan` pour créer ou mettre à jour `docs/plan/<YYYYMMDD>-<slug>/plan.md` et obtenir votre validation avant de modifier le code, puis vérifie les tests/lint et coche les cases `- [x]` dans le plan actif (sans polluer `PRD.md`).
3. **`vibeguard-git-flow`** _(Branches, Commits & PR)_
   - **Quand :** Vous créez une branche, faites un commit ou ouvrez une Pull Request.
   - **Ce qu'il fait :** Aide à nommer la branche (`feat/`, `fix/`, `refactor/`, `docs/`, `chore/`), formate les messages en **Conventional Commits** (compatibles `release-please`), et guide le Squash & Merge.
4. **`vibeguard-security-review`** _(Revue sécurité avant PR / Prod)_
   - **Quand :** Avant de publier ou quand vous touchez à l'authentification, aux routes API, à la base de données, aux paiements ou aux webhooks.
   - **Ce qu'il fait :** Audit ciblé sur les angles morts classiques (RLS Supabase oubliée, faille IDOR sur les routes, validation des entrées, signatures de webhooks Stripe, secrets côté client).

---

## 4. Utiliser le Cockpit VibeGuard

Vous pouvez ouvrir le Cockpit de deux façons :

- **Via le chat Antigravity :** demandez simplement _"Ouvre le Cockpit VibeGuard"_ (ou cliquez sur le prompt suggéré au démarrage).
- **Via l'IDE :** cliquez sur l'icône **VibeGuard** dans la barre d'activité à gauche.

### Les 4 sections du Cockpit

#### A. Boussole Plan & Santé documentaire

- Affiche votre phase actuelle (`empty-folder`, `needs-kickoff`, `needs-setup`, `in-progress`, `ready-for-release`).
- Suit automatiquement la progression (`[x] / [ ]`) de votre plan actif dans `docs/plan/<YYYYMMDD>-<slug>/plan.md` (avec repli sur `PRD.md` pour les anciens projets) ainsi que l'état de vos 4 fichiers clés (`PRD.md` pour le cadrage produit, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`).

#### B. Setup Guard (Configuration Pro en 1 clic)

Le Setup Guard est organisé en **cartes accordéon** qui détectent automatiquement votre langage (**Node.js/TS, Python, Go, Rust, PHP, Dart/Flutter, .NET, Java/Kotlin**) et n'affichent que ce qu'il manque :

1. **Git & `.env`** : initialise `git init -b main` et protège `.env*` dans `.gitignore`.
2. **Qualité & Éditeur** : crée `.gitignore` adapté à votre stack, `.editorconfig`, `.vscode/settings.json` (`formatOnSave`) et `.vscode/extensions.json`.
3. **Hooks & Secrets (Lefthook + Gitleaks)** : installe `lefthook.yml` pour scanner les secrets avant chaque commit (`gitleaks protect --staged`), lancer le linter/formatter et vérifier le format du message de commit. _Si un outil manque, le commit reste non-bloqué avec un message d'aide._
4. **CI & Release** : génère le workflow GitHub Actions (`.github/workflows/ci.yml`) adapté à votre stack et configure `release-please` (`CHANGELOG.md` + releases automatiques).
5. **Debug F5 & Sécurité GitHub** _(Extension IDE)_ :
   - Crée `.vscode/launch.json` pour débugger avec `F5`.
   - Crée/configure le dépôt GitHub (Public ou Privé) et active via API : **Secret Scanning + Push Protection**, **Dependabot** (`.github/dependabot.yml`), **CodeQL** et les **Rulesets** de protection sur `main`.

#### C. Filet de sécurité Git (Snapshots & Rollback)

- **Snapshots isolés :** Chaque snapshot (manuel ou automatique) est stocké dans `refs/vibeguard/snapshots/*`. **Votre historique `main` reste 100 % propre** (aucun commit parasite).
- **Créer un snapshot :** Cliquez sur **Snapshot** dans le Cockpit (ou commande `VibeGuard: Create Snapshot`) avant un gros prompt risqué.
- **Revenir en arrière (Rollback) :** Cliquez sur **Rollback** pour restaurer un snapshot précédent. Avant d'écraser vos fichiers, VibeGuard crée automatiquement un `pre-rollback-backup` et affiche la liste des fichiers impactés pour confirmation.

#### D. Radar & Blast Radius (Extension IDE)

- **Barre de statut (en bas) — Blast Radius :** Surveille en direct le nombre de fichiers modifiés, lignes supprimées et fichiers sensibles touchés (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`). Passe en **Warning** puis **Critical** si l'agent modifie trop de choses d'un coup.
- **Radar temps réel (dans l'éditeur) :** Complète Gitleaks et votre linter sur deux pièges typiques du vibecoding :
  - **Exposition de secrets côté client** : variables sensibles préfixées par `NEXT_PUBLIC_*` ou `VITE_*` (envoyées dans le navigateur).
  - **Boucles de coûts `useEffect`** : appels `fetch` ou SDK IA (OpenAI, Anthropic, etc.) dans un `useEffect` sans tableau de dépendances valide ou qui modifie sa propre dépendance (risque de boucle infinie et de facture surprise).

---

## 5. Parcours type : de zéro à la mise en ligne

1. **Étape 0 — Dossier vide :** Ouvrez votre dossier et cliquez sur **Initialiser Git** dans le Cockpit.
2. **Étape 1 — Idée → Cadrage & Plan :** Décrivez votre idée à l'agent. Laissez `vibeguard-kickoff` vous poser ses questions et générer `PRD.md` (cadrage & `REQ-*`), `ARCHITECTURE.md`, `README.md`, `AGENTS.md` et le premier `docs/plan/<YYYYMMDD>-mvp/plan.md`.
3. **Étape 2 — Outils Pro :** Ouvrez les cartes **Setup Guard** dans le Cockpit et cliquez sur **Installer** pour configurer `.gitignore`, `.editorconfig`, Lefthook/Gitleaks, CI et `release-please`.
4. **Étape 3 — Construire sereinement :** Demandez un `/plan` avant chaque fonctionnalité ou correctif (enregistré dans `docs/plan/<YYYYMMDD>-<slug>/plan.md`). Faites un **Snapshot** avant les grosses refontes, gardez un œil sur le **Blast Radius**, et utilisez `vibeguard-git-flow` pour vos branches.
5. **Étape 4 — Publier proprement :** Lancez `vibeguard-security-review` avant votre Pull Request ou mise en production, puis configurez la sécurité GitHub depuis le Cockpit.

---

## 6. Confidentialité & Limites à connaître

- **100 % local par défaut :** Le Radar, le Blast Radius et les Snapshots s'exécutent localement sans envoyer votre code ni vos fichiers `.env*` à l'extérieur.
- **Actions réseau explicites uniquement :** Les appels vers GitHub (templates `.gitignore`, création de dépôt, configuration Secret Scanning / Dependabot / CodeQL) ne se déclenchent que lorsque vous cliquez sur l'action correspondante.
- **Rôle complémentaire :** VibeGuard ne remplace pas vos tests applicatifs ni une revue humaine sur des flux critiques (paiement, données médicales/bancaires) — il vous donne des rails solides et un parachute pour travailler sereinement.
