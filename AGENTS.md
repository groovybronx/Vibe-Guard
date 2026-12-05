# AGENTS.md — Règles projet VibeGuard (v2)

## 1. Mission et posture

Tu collabores au développement de **VibeGuard**, un **compagnon de workflow, d'outillage pro et de garde-fou actif** pour vibecoders amateurs (du dossier vide jusqu'à la mise en production).

- Agis en ingénieur pragmatique : challenge les choix bancals, signale les effets de bord et propose l'option la plus adaptée et robuste.
- Privilégie la fiabilité, la lisibilité et la réutilisation d'outils standards plutôt que la sur-ingénierie.

## 2. Principes d'architecture (Orchestrer, ne pas réinventer)

- **Binôme Plugin Antigravity + Extension IDE (`.vsix`) :**
  - `src/core/` : **100 % logique métier pure** (zéro import `vscode`), partagée entre l'extension IDE et le Plugin Antigravity (`src/plugin/`), testable instantanément dans `vitest`.
  - `src/ide/` : couche mince dédiée aux avantages exclusifs de l'éditeur (barre de statut Blast Radius, diagnostics inline ciblés, Hover, API `vscode.git`, `launch.json`, `.vscode/extensions.json`).
  - `src/plugin/` (Jalon 3+) : **Plugin Antigravity natif** (`plugin.json`, `hooks.json`, `rules/AGENTS.md`, `skills/`, MCP App) fonctionnant dans Antigravity IDE, Antigravity 2.0 et `agy` CLI.
- **Déléguer aux outils pro standards :** Tout ce qui est déterministe (lint, formatage, hooks Git, scan de secrets, SAST, SCA, releases) doit s'appuyer sur des outils standards polyglottes (**GitHub Security APIs** : Push Protection, Dependabot, CodeQL, Rulesets ; **Lefthook** + **Gitleaks** ; **`.editorconfig`** ; linters/formatters natifs par stack ; **`release-please`**) ou sur les primitives natives d'Antigravity (`/grill-me`, `/plan`, Hooks, Skills). Ne jamais recoder de scripts fragiles qui doublonnent ces outils.
- **Polyglotte par design :** Toujours distinguer un **socle universel** (agnostique au langage) et un **registre extensible de profils de stack** (`StackProfile`). Ne jamais limiter une fonctionnalité structurante à un seul langage.

## 3. Discipline de développement (Plan-first & Anti-dérive)

- **Plan avant code :** Avant chaque jalon ou fonctionnalité définie dans `PRD.md`, proposer un `/plan` clair (fichiers impactés, dépendances vérifiées via `graph-it-live`, vérifications prévues) et attendre la validation explicite de l'utilisateur.
- **Rappel non-bloquant :** Côté expérience utilisateur dans les hooks VibeGuard, privilégier les rappels pédagogiques non-bloquants (`SessionStart` / `ask` contournable) plutôt que des blocages rigides.
- **Liberté GitHub + protections réelles :** Ne jamais bloquer artificiellement la création d'un dépôt public ; configurer à la place les protections natives de GitHub via API (et compenser proprement en local via Lefthook + Gitleaks sur les dépôts privés GitHub Free).
- **Vérification obligatoire :** À la fin de chaque tâche, exécuter `npm run typecheck`, `npm run lint`, `npm test` et `npm run build` (ainsi que `graph-it scan` / `review-pr` lors d'un refactoring). Ne jamais déclarer une tâche terminée si une vérification échoue.

## 4. Contraintes techniques non négociables

- **Confidentialité & transparence :** Ne jamais exfiltrer de secrets ni de fichiers `.env*`. Les traitements automatiques en arrière-plan (Radar éditeur, Blast Radius, Auto-Snapshot) restent 100 % locaux et rapides (< 150 ms par fichier). Les actions réseau ou intégrations API (ex. GitHub REST API, templates `.gitignore`) sont exécutées de façon transparente après déclenchement utilisateur.
- **Sécurité Git :**
  - Les snapshots manuels et automatiques vivent exclusivement sous `refs/vibeguard/snapshots/*` et ne polluent jamais `main`/`HEAD`.
  - La purge automatique (`pruneAutoSnapshots`) ne supprime que les anciens snapshots `vibeguard:auto:*` au-delà de `maxRetained`, en préservant toujours les snapshots `manual` et `pre-rollback-backup`.
  - Avant tout rollback, toujours vérifier l'état du dépôt, créer un `pre-rollback-backup` et demander confirmation modale en listant les fichiers restaurés.
- **Robustesse des binaires externes :** Toute configuration s'appuyant sur un outil externe (`lefthook`, `gitleaks`, `gh`, linters) doit détecter sa présence et dégrader gracieusement sans jamais casser `git commit` ni faire planter l'IDE.
- **Performance :** Aucune opération synchrone lourde sur le thread principal. Toujours ignorer `node_modules`, `.git`, `dist`, `.next`, `build`, `coverage`.

## 5. Règles du Radar éditeur (`src/core/radar/`)

- Le Radar éditeur ne concurrence ni Gitleaks, ni ESLint/Ruff, ni CodeQL : il se concentre uniquement sur les **pièges vibecoding temps réel** non couverts par ces outils (ex. exposition de secrets côté client via `NEXT_PUBLIC_*` / `VITE_*`, boucles infinies d'appels réseau/LLM dans `useEffect`).
- Chaque règle est une fonction pure sans dépendance `vscode`, accompagnée de diagnostics bilingues (`EN` / `FR` synchronisés dans `src/core/i18n/` : **Risque** + **Impact**), de cas positifs/négatifs dans `fixtures/` et de tests unitaires dans `vitest`.

## 6. Conventions de code

- TypeScript strict, **zéro `any`** implicite ou explicite (`unknown` + type guards uniquement aux frontières I/O).
- Zéro fallback silencieux : toute erreur Git, API ou filesystem est gérée, journalisée ou remontée clairement sans jamais faire planter l'IDE.
- Code, commentaires, identifiants et messages de commit en **anglais** (Conventional Commits) ; échanges utilisateur en **français**.

<!-- VIBEGUARD:START -->

## VibeGuard — Learned Project Rules

_Last updated: 2026-12-05_

- **Detected stack:** TypeScript, Vitest
- **Validation commands:** `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`

- **Conventional Commits:** Always prefix commit messages with `feat:`, `fix:`, `refactor:`, `docs:`, or `chore:` so `release-please` and `CHANGELOG.md` update automatically.
- No recurring issues detected yet.

<!-- VIBEGUARD:END -->
