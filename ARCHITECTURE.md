# ARCHITECTURE — VibeGuard (Extension Antigravity)

## 1. Principes directeurs

- **100 % local, 0 appel LLM :** Toute analyse (Git, sécurité, coûts) s'exécute en local. Aucun code source ni secret ne quitte la machine.
- **Zéro friction sur l'IDE :** Toutes les opérations d'analyse sont asynchrones, déclenchées à la sauvegarde ou via debounce (300 ms). Budget d'exécution cible : moins de 150 ms par fichier.
- **Séparation stricte des responsabilités :** Les modules `git/` et `radar/` ne doivent jamais dépendre directement des composants UI (`ui/`). Ils exposent des données typées et des événements consommés par l'interface.
- **Sécurité Git non destructive :** Ne jamais exécuter de commande destructive (`git reset --hard`, `git clean -fd`) sans créer un snapshot de secours préalable et obtenir une confirmation explicite de l'utilisateur.

## 2. Stack technique

- **Runtime :** Extension VS Code / Antigravity API (TypeScript strict).
- **Bundler :** `esbuild` (build rapide et bundle `.vsix` léger).
- **Analyse statique :**
  - Regex compilées pour la détection de secrets et motifs simples.
  - Parser AST léger (`@babel/parser`) pour les règles structurelles (`useEffect`, routes API, gestion d'erreurs).
- **Tests :** `vitest` sur les modules métier (`git/`, `radar/`) avec jeux d'essai dans `fixtures/`.
- **Qualité :** ESLint + Prettier, strict mode TypeScript (`noImplicitAny`, `strictNullChecks`).

## 3. Découpage modulaire (`src/`)

```text
src/
├── extension.ts                 # Enregistrement des commandes, listeners et cycle de vie (activate/deactivate)
├── types.ts                     # Interfaces partagées (DiagnosticFinding, BlastRadiusReport, SnapshotMeta)
├── config.ts                    # Lecture typée des réglages utilisateur (langue, seuils, chemins sensibles, exclusions)
├── i18n/
│   ├── index.ts                 # Résolution de locale (auto/en/fr) et helper de traduction t()
│   ├── en.ts                    # Dictionnaire anglais typé (interface Messages)
│   ├── fr.ts                    # Dictionnaire français typé (parité stricte avec en.ts)
│   └── i18n.test.ts             # Tests unitaires sur la parité des clés et resolveLocale()
├── git/
│   ├── gitClient.ts             # Wrapper minimaliste asynchrone autour du CLI Git (execFile + initRepository)
│   ├── snapshotManager.ts       # Création, listage et restauration de snapshots isolés (refs/vibeguard/snapshots/)
│   ├── blastRadius.ts           # Calcul du diff courant (fichiers, lignes +/-) et détection de zones sensibles
│   └── blastRadius.test.ts      # Tests unitaires Vitest sur exclusions, globs sensibles et seuils
├── radar/
│   ├── analyzer.ts              # Orchestrateur d'analyse (filtrage extensions/exclusions, isolation des règles)
│   ├── rules/
│   │   ├── index.ts             # Registre des règles actives
│   │   ├── secrets.ts           # Clés API en dur, préfixes publics (NEXT_PUBLIC_, VITE_)
│   │   ├── costLoops.ts         # Appels réseau / SDK IA dans useEffect sans dépendances sûres
│   │   └── security.ts          # Routes mutatives sans auth, CORS permissif, logs sensibles
│   ├── promptBuilder.ts         # Générateur de prompts de correction chirurgicaux
│   └── radar.test.ts            # Tests unitaires Vitest sur les 6 fixtures + promptBuilder
├── setup/
│   ├── envGuard.ts              # Protection .env / .env.* en 1 clic dans .gitignore
│   ├── debugConfig.ts           # Détection de stack (5 stacks) et génération de .vscode/launch.json
│   └── setup.test.ts            # Tests unitaires Vitest sur envGuard et debugConfig
├── debug/
│   ├── debugPackager.ts         # Moteur pur : nettoyage ANSI, masquage secrets, troncature et prompt structuré
│   ├── debugPackager.test.ts    # Tests unitaires Vitest sur debugPackager (EN/FR, secrets, troncature)
│   └── terminalMonitor.ts       # Capture locale en mémoire des commandes terminal en échec (Shell Integration)
├── architecture/
│   ├── architectureScanner.ts   # Scanner pur haute capacité (3000 fichiers, modules, exports, cycles Tarjan, Focus)
│   ├── architectureScanner.test.ts # Tests unitaires Vitest sur le scanner, les cycles et le sous-graphe Focus
│   ├── graphLayout.ts           # Moteur de placement 2D pur (Sugiyama top-down & Focus left-to-right)
│   └── graphLayout.test.ts      # Tests unitaires Vitest sur le placement 2D et la gestion des cycles
├── agents/
│   ├── ruleTracker.ts           # Suivi pur des erreurs récurrentes (Radar, terminal, cycles) et dérivation de règles
│   ├── ruleTracker.test.ts      # Tests unitaires Vitest sur les seuils, la déduplication et EN/FR
│   ├── agentsSync.ts            # Générateur et fusion non-destructive de AGENTS.md (VIBEGUARD:START/END)
│   └── agentsSync.test.ts       # Tests unitaires Vitest sur la création, mise à jour et préservation manuelle
├── release/
│   ├── releaseGuard.ts          # Détection pure de profil (node/python/simple) et génération release-please + CHANGELOG.md
│   └── releaseGuard.test.ts     # Tests unitaires Vitest sur releaseGuard
└── ui/
    ├── architectureWebview.ts   # Webview interactive 3 vues (Modules, Focus, File) avec Pan & Zoom et CSP stricte
    ├── dashboardModel.ts        # Modèle pur du Tableau de bord (Blast Radius, Setup Guard, état terminal)
    ├── dashboardModel.test.ts   # Tests unitaires Vitest sur dashboardModel
    ├── dashboardViewProvider.ts # WebviewView compacte Tableau de bord & Actions (CSP stricte, thème IDE)
    ├── radarViewProvider.ts     # TreeView dédiée des alertes Radar groupées par fichier + badge
    ├── preflightViewProvider.ts # TreeView dédiée de la checklist Pre-flight avec progression X/Y
    ├── statusBar.ts             # Indicateur Blast Radius (vert/jaune/rouge) + accès rapide Snapshot/Rollback
    ├── diagnostics.ts           # Conversion des DiagnosticFinding en DiagnosticCollection native + hover pédagogique
    ├── codeActions.ts           # Quick Fix "VibeGuard: Copier le prompt de correction"
    ├── preflight.ts             # Logique pure de la checklist Pre-flight (auto + manuelle)
    └── preflight.test.ts        # Tests unitaires Vitest sur la checklist Pre-flight
```

## 4. Flux de données

### A. Flux Filet Git & Blast Radius

0. Au démarrage, `gitClient.ts` vérifie la présence d'un dépôt Git et expose `initRepository()`, appelé par `statusBar.ts` (ou le Cockpit) si le projet n'est pas encore versionné.
1. `FileSystemWatcher` / événements Git détectent une modification dans le workspace.
2. `blastRadius.ts` calcule le diff courant (excluant `node_modules`, `.git`, `dist`, `.next`, lockfiles) et vérifie la correspondance avec les patterns sensibles (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, schémas DB).
3. `statusBar.ts` met à jour la couleur/badge (Vert -> Jaune > 5 fichiers ou 250 lignes supprimées -> Rouge > 10 fichiers ou 500 lignes supprimées).
4. Si un fichier sensible est touché, une notification non bloquante propose d'inspecter le diff ou de déclencher `snapshotManager.rollback()`.

### B. Flux Radar Sécurité & Coûts

1. Événement `onDidSaveTextDocument` (et `onDidOpenTextDocument`) filtré par extensions supportées (`.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.env*`).
2. `analyzer.ts` exécute les règles enregistrées dans `radar/rules/` et produit un tableau de `DiagnosticFinding` (`ruleId`, `severity`, `range`, `riskSummary`, `impactSummary`, `fixContext`).
3. `ui/diagnostics.ts` publie les diagnostics dans l'éditeur.
4. Sur déclenchement du Quick Fix (`ui/codeActions.ts`), `promptBuilder.ts` assemble un prompt structuré (fichier, ligne, extrait minimal, règle enfreinte, consigne de modification minimale) et le copie dans le presse-papiers.

## 5. Stratégie de test (`fixtures/`)

Chaque règle du Radar doit posséder au moins :

- 1 cas positif franc (doit déclencher l'alerte à la bonne ligne).
- 1 cas limite / faux positif classique (ne doit **pas** déclencher l'alerte, ex. exemple dans un commentaire ou variable d'environnement vide).

```text
fixtures/
├── secrets.bad.ts               # Clés API exposées + NEXT_PUBLIC_SECRET
├── secrets.safe.ts              # process.env côté serveur, placeholders vides
├── costLoops.bad.tsx            # fetch dans useEffect sans tableau de dépendances
├── costLoops.safe.tsx           # fetch dans useEffect avec tableau de dépendances propre
├── security.bad.ts              # Route POST/DELETE sans auth + CORS * avec credentials
└── security.safe.ts             # Route protégée + CORS restreint
```
