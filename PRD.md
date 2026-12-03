# PRD — VibeGuard (nom de code)

**Type :** Extension / Plugin pour l'IDE Antigravity
**Version :** 1.3 (v0.4.0)
**Cible :** Vibecoders, créateurs _solo-builders_, profils produit/design et développeurs juniors qui construisent des applications principalement via des agents IA.

---

## 1. Problème et proposition de valeur

Les agents IA permettent de générer des fonctionnalités complètes en quelques minutes, mais créent trois risques majeurs pour un utilisateur sans solide bagage système :

1. **Perte de contrôle du code :** Un prompt mal interprété peut modifier ou supprimer des fichiers critiques sans filet de sécurité.
2. **Failles silencieuses et surcoûts :** Clés API exposées côté client, routes non protégées ou boucles d'appels API infinies passent inaperçues tant que l'interface « fonctionne ».
3. **Effet boîte noire :** L'utilisateur ne comprend pas _pourquoi_ une erreur survient et entre dans des boucles de correction stériles avec l'IA.

**Proposition de valeur :** Agir comme un **garde-fou actif et pédagogique** directement dans Antigravity. Le plugin sécurise automatiquement l'historique Git, détecte localement les erreurs critiques en temps réel et traduit chaque alerte en explication claire + prompt de correction prêt à l'emploi.

---

## 2. Objectifs et indicateurs de succès (MVP)

| Objectif                                             | Indicateur clé (KPI)                                                     | Cible V1                                                  |
| :--------------------------------------------------- | :----------------------------------------------------------------------- | :-------------------------------------------------------- |
| **Éliminer les régressions destructrices**           | Taux d'utilisation du Rollback en 1 clic après une alerte _Blast Radius_ | > 30 % des alertes critiques résolues sans perte de code  |
| **Prévenir les failles évidentes avant déploiement** | Nombre d'alertes sécurité/coûts corrigées avant un `git push`            | ≥ 80 % des alertes _Critiques_ résolues                   |
| **Zéro friction / zéro coût caché**                  | Latence d'analyse à la sauvegarde + coût en tokens IA                    | < 150 ms par fichier, **0 appel LLM** requis pour le scan |

---

## 3. Périmètre fonctionnel — V1 (MVP)

### Module 1 : Filet de sécurité Git & « Blast Radius »

Protège le projet contre les modifications excessives ou non désirées des agents IA.

- [x] **F1.0 — Initialisation Git en 1 clic :** Si le workspace n'est pas encore un dépôt Git, affiche un bouton dédié dans la barre de statut et le Cockpit. En un clic : génère un `.gitignore` sécurisé (excluant `.env*`, `node_modules/`, `dist/`, `.next/`, `.DS_Store`, `__pycache__/`) s'il est absent, exécute `git init -b main`, puis crée un premier commit propre afin d'activer immédiatement les snapshots et le calcul du _Blast Radius_.
- [x] **F1.1 — Auto-Snapshot :** Création automatique d'un point de sauvegarde (stash nommé ou commit sur branche fantôme `refs/vibeguard/`) avant une vague de modifications ou manuellement via un bouton dans la barre de statut.
- [x] **F1.2 — Détection de zones sensibles :** Surveillance en temps réel des fichiers critiques configurables (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, règles RLS/Supabase, schémas Prisma/Drizzle). Une notification visuelle s'affiche dès qu'un fichier sensible est altéré.
- [x] **F1.3 — Jauge « Blast Radius » :** Calcul en continu du volume du diff courant (fichiers modifiés, lignes ajoutées/supprimées). Passage au jaune au-delà de 5 fichiers ou 250 lignes supprimées ; passage au rouge au-delà de 10 fichiers ou 500 lignes.
- [x] **F1.4 — Rollback en 1 clic :** Bouton accessible dans la barre de statut et le panneau latéral pour restaurer immédiatement le dernier snapshot sain, avec aperçu préalable des fichiers impactés.

### Module 2 : Radar Sécurité & Coûts (Analyse statique locale)

Détecte les anti-patterns classiques du vibecoding à chaque sauvegarde, sans envoyer le code à un serveur externe.

- [x] **F2.1 — Règles de détection V1 (MVP) :**
  - _Secrets exposés :_ Clés API (OpenAI, Stripe, Anthropic, AWS, clés privées) codées en dur ou préfixées côté client (`NEXT_PUBLIC_`, `VITE_`).
  - _Boucles de coûts :_ Appels `fetch` / SDK IA placés dans un `useEffect` sans tableau de dépendances ou avec une dépendance mutée dans la boucle.
  - _Sécurité backend basique :_ Routes API (`POST`, `PUT`, `DELETE`) sans middleware ou vérification de session détectée, CORS ouvert (`*`) avec `credentials: true`.
  - _Hygiène prod :_ `console.log` contenant des objets sensibles (`token`, `password`, `req.headers`), absence de bloc `try/catch` autour d'appels réseau critiques.
- [x] **F2.2 — Diagnostics pédagogiques :** Soulignement natif dans l'éditeur (rouge = critique, jaune = avertissement). Au survol (_hover_), affichage d'une carte concise : **Risque** (1 phrase) + **Impact concret** (1 phrase).
- [x] **F2.3 — Bouton « Générer le prompt de fix » :** Action rapide (_Quick Fix_ / ampoule) qui copie dans le presse-papiers (ou injecte dans le chat agent d'Antigravity) un prompt chirurgical incluant le fichier, la ligne, la règle enfreinte et la contrainte de ne pas toucher au reste du fichier.

### Module 3 : Panneau latéral « Cockpit » & Checklist Pre-flight

Point d'entrée unique dans la barre latérale d'Antigravity.

- [x] **F3.1 — Vue État du projet :** Résumé en un coup d'œil : statut du dernier snapshot, score _Blast Radius_, compteur d'alertes critiques/avertissements.
- [x] **F3.2 — Checklist _Pre-flight_ interactive :** Liste de contrôle avant mise en production (variables d'environnement séparées, limites de dépenses API configurées, tests sur état vide, sauvegarde DB active) combinant vérifications automatiques (ex. `.env` présent dans `.gitignore`) et cases à cocher manuelles.

---

## 4. Hors périmètre V1 (Feuille de route V1.x & V2)

- [x] **Internationalisation (EN / FR) _(Livré en V1.1)_ :** Réglage `vibeguard.language` (`auto`, `en`, `fr`) avec dictionnaires locaux (`src/i18n/`) pour traduire les diagnostics Radar, le Cockpit, les notifications et les prompts de correction, complété par `package.nls.json` / `package.nls.fr.json`.
- [x] **V1.2 — Setup Guard _(Livré en V1.2)_ :** (boutons contextuels qui disparaissent une fois configurés) :
  - [x] Bouton **« Protéger `.env` dans `.gitignore` »** en 1 clic (affiché uniquement si `.env*` n'est pas encore ignoré).
  - [x] Générateur **`.vscode/launch.json`** en 1 clic par stack (Next.js, Vite, Node.js, Python, Extension VS Code/Antigravity) accompagné d'un mini-guide intégré (poser un breakpoint, inspecter les variables, avancer pas à pas).
- [x] **V1.3 — GitHub Guard _(Livré en V1.3)_ :**
  - [x] **Init Repo GitHub en 1 clic (Privé / Public) :**
    - _Déclenchement contextuel (Setup Guard) :_ N'apparaît dans le Cockpit que si `.git` existe et qu'aucun `remote origin` n'est configuré.
    - _Garde-fou avant push Public :_ Si l'utilisateur choisit un dépôt public, exécute d'abord les contrôles _Pre-flight_ (`.env` dans `.gitignore` + 0 secret critique détecté par le Radar) et bloque le premier `git push` avec une alerte claire en cas de risque.
    - _Implémentation :_ Via GitHub CLI (`gh repo create`) si disponible et authentifié, ou via l'API d'authentification GitHub intégrée à l'IDE.
  - [x] Générateur de workflow CI GitHub Actions adapté aux scripts détectés dans `package.json`.
- [x] **V2 — Packager de debug chirurgical :** Capture automatique des erreurs terminal + dernier diff Git pour générer un prompt de débogage structuré (_Hypothèse → Cause → Correctif minimal_).
- [x] **V2 — Carte d'architecture vivante (Webview) :** Graphe interactif distinguant visuellement Frontend, Backend, Base de données et API externes.
- [x] **V2.2 — Refonte ergonomique de l'interface (Cockpit modulaire) :**
  - Remplacer le TreeView unique surchargé par une barre latérale structurée en groupes fonctionnels distincts :
    1. **Tableau de bord & Actions (`WebviewView` compacte) :** jauge visuelle _Blast Radius_, boutons explicites séparés par groupe (_Filet Git_ : Snapshot / Rollback ; _Outils_ : Carte d'architecture / Debug chirurgical) et bandeau _Setup Guard_ contextuel (affiché uniquement lorsqu'une configuration manque).
    2. **Alertes Radar (vue dédiée repliable) :** liste groupée par fichier avec compteur dans l'en-tête et accès direct à la ligne + Quick Fix.
    3. **Checklist Pre-flight (vue dédiée, repliée par défaut) :** progression visible dans le titre (ex. `3/7`) pour ne plus encombrer la barre latérale pendant le développement.
  - Supprimer les icônes cryptiques en double dans la barre d'en-tête au profit de libellés clairs et d'une hiérarchie visuelle nette (états vs actions).
- [x] **V2 — Synchronisation `AGENTS.md` :** Génération et mise à jour automatique des règles de projet pour l'agent IA à partir des erreurs récurrentes rencontrées par l'utilisateur.
- [x] **V2.4 — Release & Changelog Guard (`release-please` + Conventional Commits) :**
  - Action contextuelle en 1 clic dans le _Setup Guard_ (affichée uniquement lorsqu'un dépôt GitHub est connecté et que `release-please` n'est pas encore configuré) pour générer `.github/workflows/release-please.yml`, `release-please-config.json`, `.release-please-manifest.json` et un `CHANGELOG.md` initial (format _Keep a Changelog_).
  - Injection automatique d'une règle **Conventional Commits** dans le bloc géré d'`AGENTS.md` pour que l'agent IA du projet applique la convention sans friction.
  - Contrôle automatique dans la _Pre-flight Checklist_ et mini-guide pédagogique en 3 étapes après génération.

---

## 5. Architecture technique et contraintes

- **Langage :** TypeScript (compatible API d'extension VS Code / Antigravity).
- **Analyseur statique :** Combinaison de règles Regex rapides (secrets) + parser AST léger (`@babel/parser`) exécuté de manière asynchrone sur le document actif à la sauvegarde.
- **Confidentialité :** Traitement **100 % local**. Aucun code source ni secret détecté ne quitte la machine de l'utilisateur.
- **Performance :** Debounce de 300 ms sur les événements de modification de fichiers ; exclusion automatique de `node_modules`, `.git`, `dist`, `.next`.

---

## 6. Plan de livraison V1 — Mode Agentique (4 sessions / ~2 à 3 jours)

_Chaque session se termine par un jalon testable dans l'Extension Development Host d'Antigravity avant de passer à la suivante, afin d'éviter toute dérive de l'agent._

### [x] Session 1 — Cadrage & Socle technique (~1 à 2 h)

- **Objectif :** Poser les rails pour l'agent et obtenir une extension qui compile et s'active proprement.
- **Livrables :** `PRD.md`, `ARCHITECTURE.md`, `AGENTS.md`, `package.json`, `tsconfig.json`, ESLint/Prettier, `src/types.ts`, `src/config.ts`, `src/extension.ts` + intégration de `assets/icon.png`.
- **Validation :** L'extension se lance dans la fenêtre de debug sans erreur et affiche une icône/entrée dans la barre de statut.

### [x] Session 2 — Module 1 : Filet Git & Blast Radius (~2 à 3 h)

- **Objectif :** Rendre le filet de sécurité fonctionnel de bout en bout.
- **Livrables :** `snapshotManager.ts` (snapshot auto/manuel + rollback 1 clic), `blastRadius.ts` (comptage diff + détection des chemins sensibles `.env`, `auth`, `migrations`), et indicateur temps réel dans `statusBar.ts`.
- **Validation :** Modifier 6 fichiers + un `.env` dans un repo de test → l'alerte visuelle se déclenche et le bouton Rollback restaure proprement l'état précédent.

### [x] Session 3 — Module 2 : Moteur Radar & Quick Fix (~2 à 3 h)

- **Objectif :** Implémenter l'analyse statique locale et la génération de prompts de correction.
- **Livrables :** `analyzer.ts` (déclenché à la sauvegarde avec debounce 300 ms), les règles V1 (`secrets.ts`, `costLoops.ts`, `security.ts`), diagnostics éditeur avec infobulles pédagogiques, et `codeActions.ts` + `promptBuilder.ts` pour copier le prompt de fix en 1 clic.
- **Validation :** Les fichiers pièges dans `fixtures/` déclenchent les diagnostics attendus avec action rapide fonctionnelle et 0 faux positif sur les fichiers `.safe.*`.

### [x] Session 4 — Cockpit, Calibrage & Packaging `.vsix` (~2 à 3 h)

- **Objectif :** Finaliser l'interface latérale, éliminer les faux positifs et packager la V1.
- **Livrables :** `cockpitProvider.ts` (TreeView latérale : statut snapshot, alertes groupées, checklist _Pre-flight_ mi-auto / mi-manuelle), passe de test sur 2 ou 3 vrais projets existants pour affiner les regex/AST, puis build `.vsix` (et workflow GitHub Actions optionnel pour les releases).
- **Validation :** Installation du `.vsix` dans l'Antigravity principal et utilisation réelle sur un projet en cours sans ralentissement ni faux positifs bloquants.
