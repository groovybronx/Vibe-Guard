# PRD — VibeGuard v2

**Type :** Binôme **Plugin Antigravity** (IDE · App 2.0 · CLI) + **Extension IDE** (`.vsix`)  
**Version :** 2.0 (refonte post-v0.10.0)  
**Cible :** Vibecoders amateurs, créateurs _solo-builders_ et profils produit/design qui construisent leurs projets avec des agents IA et souhaitent adopter sans effort le workflow d'un développeur pro — du dossier vide jusqu'à la livraison.

---

## 1. Problème et proposition de valeur

Lorsqu'un vibecoder amateur démarre dans un dossier vide avec une idée vague, quatre obstacles l'empêchent d'aller au bout :

1. **Démarrage sans cadrage :** un prompt flou pousse l'agent à générer du code avant d'avoir posé un `PRD.md`, une `ARCHITECTURE.md` et un plan validé.
2. **Absence d'outillage pro :** pas de `.gitignore` adapté à la stack, pas de `.editorconfig`, pas de linter/formatter, pas de hooks Git (`pre-commit`, `commit-msg`), pas de protections GitHub ni de CI.
3. **Perte de fil en cours de projet :** `PRD.md`, `README.md`, `CHANGELOG.md` et `AGENTS.md` dérivent ; l'utilisateur ne sait plus quelle étape est terminée ni quoi faire ensuite.
4. **Fuites de secrets & régressions destructrices :** un secret hardcodé n'importe où dans le repo, un `force push`, ou une vague de modifications IA incontrôlée sans point de retour sain.

**Proposition de valeur :**  
Agir comme un **chef d'orchestre de projet** qui structure le démarrage, configure automatiquement les **vrais outils standards de l'industrie** (GitHub Security APIs, Lefthook, Gitleaks, linters natifs, `release-please`) et s'intègre **nativement dans la boucle Antigravity** (Hooks, Skills, `/plan`, MCP App) — tout en offrant un **filet Git invisible** (Auto-Snapshot isolé, Blast Radius, Rollback 1 clic).

---

## 2. Principes directeurs

1. **Orchestrer, ne pas réinventer :** tout ce qui est déterministe passe par des outils standards polyglottes ou des API natives (GitHub, Antigravity, `vscode.git`, Lefthook, Gitleaks), jamais par des scripts maison limités ni des appels LLM superflus.
2. **Polyglotte par construction :** un socle universel (agnostique au langage) + un registre extensible de profils de stack (`StackProfile`).
3. **Plan-first & non-bloquant :** chaque étape du `PRD.md` passe par un `/plan` validé avant exécution ; les garde-fous de cadrage utilisent des rappels non-bloquants (`SessionStart` / `ask`) afin de ne jamais frustrer l'utilisateur.
4. **Liberté + protections réelles :** l'utilisateur peut créer des dépôts GitHub publics ou privés librement ; VibeGuard active les protections natives de GitHub et complète localement avec Lefthook + Gitleaks.

---

## 3. Parcours utilisateur cible (Étapes 0 → 4)

- **Étape 0 — Dossier vide (Socle instantané) :** `git init -b main`, `.editorconfig`, `.gitignore` de base, `AGENTS.md` de démarrage.
- **Étape 1 — Idée vague → Cadrage :** Skill `vibeguard-kickoff` (interview type `/grill-me`) pour produire `PRD.md` (jalons `[ ]`), `ARCHITECTURE.md` et `README.md` avant le premier fichier applicatif.
- **Étape 2 — Stack détectée → Indispensables Pro :** `.gitignore` enrichi via API GitHub, `.vscode/settings.json` (`formatOnSave`) + `.vscode/extensions.json`, linter/formatter natif de la stack, **Lefthook** (`gitleaks protect --staged`, lint/format stagé, Conventional Commits `commit-msg`), config F5 `launch.json`, CI GitHub Actions et `release-please`.
- **Étape 3 — Construction itérative (Plan-first) :** `/plan` avant chaque jalon du `PRD.md`, filet **Auto-Snapshot + Blast Radius + Rollback 1 clic**, Radar éditeur ciblé (`NEXT_PUBLIC_`/`VITE_` & boucles de coûts `useEffect`), boussole d'avancement `PRD.md` et rappel `Stop` (tests/lint/docs).
- **Étape 4 — Publication GitHub sécurisée & Livraison :** création/configuration repo (Public ou Privé) avec activation API de **Secret Scanning + Push Protection**, **Dependabot Alerts & Security Updates** + `.github/dependabot.yml`, **CodeQL Default Setup**, **Repository Rulesets** (`main` protégé) et **Checklist Pre-flight**.

---

## 4. Architecture technique

```text
src/
├── core/       # Logique métier 100 % pure (0 import vscode) — partagée IDE + Plugin
├── ide/        # Extension IDE mince (.vsix) : StatusBar, Diagnostics, Hover, Cockpit IDE
└── plugin/     # Plugin Antigravity natif : plugin.json, hooks.json, rules/, skills/, MCP App
```

- **Réutilisation maximale :**
  - Secrets hardcodés → **Gitleaks** (local `pre-commit`) + **GitHub Secret Scanning & Push Protection** (serveur).
  - SAST / Lint / Qualité → **Linters natifs par stack** + **GitHub CodeQL Default Setup** + **Dependabot**.
  - Quick Fix / Debug → **Antigravity Diagnostic Auto-Fix** et **Hooks/Skills natifs**.
  - Radar éditeur VibeGuard → strictement focalisé sur les pièges vibecoding temps réel non couverts par les linters (`clientEnvExposure`, `costLoops`).

---

## 5. Plan de livraison v2 (Jalons)

### Jalon 1 — Nettoyage, Refactoring & Socle Core/IDE

- [x] Fiabilisation Radar (debounce par URI, scan workspace complet, nettoyage fichiers supprimés) et alerte Blast Radius `critical`.
- [x] Auto-Snapshot isolé (`refs/vibeguard/snapshots/*`) avec cooldown, verrou anti-concurrence et purge automatique (`pruneAutoSnapshots`) + tests unitaires.
- [x] Suppression des modules obsolètes/redondants (carte d'architecture custom, debug packager presse-papiers, `copyFixPrompt`, règles AST/secrets redondantes, blocage artificiel push public) et des clés i18n mortes.
- [x] Séparation stricte `src/core/` (0 dépendance `vscode`) et `src/ide/`.
- [x] Refonte documentaire `AGENTS.md` et `PRD.md` v2.

### Jalon 2 — Socle Polyglotte, Lefthook/Gitleaks & Configurateur GitHub Natif

- [x] Créer le registre extensible `StackProfile` (Node/TS, Python, Go, Rust, PHP, Dart/Flutter, .NET, Java/Kotlin, Generic).
- [x] Générer `.gitignore` multi-stack via l'API officielle GitHub `GET /gitignore/templates/{name}` (+ garantie `.env*`).
- [x] Ajouter le setup 1 clic `.editorconfig`, `.vscode/settings.json` (`formatOnSave`), `.vscode/extensions.json` et linters/formatters natifs.
- [x] Ajouter le générateur **Lefthook** (`lefthook.yml`) intégrant **Gitleaks** (`pre-commit`), lint/format sur fichiers stagés et validation `commit-msg` Conventional Commits — avec détection des binaires et installation guidée sans jamais casser `git commit`.
- [x] Transformer la création/configuration GitHub pour activer automatiquement via REST API : **Secret Scanning + Push Protection**, **Dependabot Alerts & Security Updates** (+ `.github/dependabot.yml`), **CodeQL Default Setup** et **Repository Rulesets** (avec gestion transparente des limites GitHub Free sur dépôts privés).
- [x] Rendre le générateur de workflow CI (`githubWorkflow.ts`) et `releaseGuard.ts` polyglottes via `StackProfile`.

### Jalon 3 — Plugin Antigravity Natif (Cadrage, Plan-first & Boussole Docs)

- [x] Créer le bundle **Plugin Antigravity** (`plugin/plugin.json`, `plugin/rules/AGENTS.md`, `plugin/hooks.json`, `plugin/skills/`, `plugin/dist/hook-runner.cjs`).
- [x] Créer les Skills progressifs : `vibeguard-kickoff` (cadrage idée vague → `PRD.md` + `ARCHITECTURE.md` + `README.md`) et `vibeguard-milestone` (`/plan` obligatoire avant chaque jalon du PRD).
- [x] Implémenter les Hooks de cycle de vie :
  - `SessionStart` : diagnostic rapide de l'état du projet (dossier vide, docs manquantes, outils non configurés).
  - `PreToolUse` : rappel non-bloquant si `PRD.md` absent avant écriture de code, protection `git push --force` sur `main`, et Auto-Snapshot avant vagues d'éditions.
  - `Stop` : vérification de fin de tour (tests/lint exécutés, `PRD.md` et `README.md` synchronisés, avec garde `continuationActive`).
- [x] Ajouter le moteur déterministe de **Santé documentaire & Boussole `PRD.md`** (parsing des jalons `[x]`/`[ ]`, détection des docs vides ou en dérive).

### Jalon 4 — Cockpit Unifié MCP App (IDE + Antigravity 2.0)

- [x] Exposer les commandes et l'état de `src/core/` via un serveur MCP local (`plugin/mcp_config.json` + `plugin/dist/mcp-server.cjs`) et une **MCP App** (`ui://vibeguard/cockpit.html`, entrypoints `aux_pane` et `global`).
- [x] Unifier le parcours progressif Étapes 0 → 4 dans la MCP App (dialogue direct avec la conversation Antigravity via `sendMessage`, sans copier-coller).
- [x] Conserver l'extension `.vsix` dédiée aux avantages éditeur natifs (`StatusBar`, `Diagnostics`, `Hover`, `vscode.git`, `launch.json`) en parallèle de la MCP App pendant la validation terrain (Option A).
