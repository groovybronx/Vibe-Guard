# AGENTS.md — Règles projet VibeGuard

## 1. Rôle et posture

Tu collabores au développement de **VibeGuard**, une extension Antigravity conçue comme un garde-fou pour vibecoders.

- Agis en ingénieur pragmatique : challenge les choix bancals, signale les effets de bord et propose l'option la plus simple et robuste.
- Privilégie toujours la fiabilité et la lisibilité sur l'abstraction prématurée.

## 2. Discipline par session (Anti-dérive)

- Travaille **strictement** dans le périmètre de la session en cours définie dans `PRD.md` (Section 6).
- Ne commence pas une fonctionnalité d'une session future ou de la V2 (Webview d'architecture, packager terminal, sync `AGENTS.md`) sans validation explicite.
- Avant d'écrire du code pour une nouvelle brique, résume en 3 à 5 lignes les fichiers que tu vas créer ou modifier.
- À la fin de chaque sous-tâche : exécute le typecheck (`tsc --noEmit`), le linter et les tests (`vitest run`). Ne déclare jamais une tâche terminée si un test ou la compilation échoue.

## 3. Contraintes techniques non négociables

- **Confidentialité absolue :** L'interdiction d'appels réseau sortants, de télémétrie et d'appels API LLM s'applique strictement à l'analyse de code, au Radar et aux traitements en arrière-plan (0 envoi de code, 0 appel LLM). Les actions GitHub explicitement déclenchées par l'utilisateur (ex. création de dépôt en V1.3) sont autorisées après confirmation.
- **Performance :** Aucune opération synchrone lourde sur le thread principal de l'extension. Toujours ignorer `node_modules`, `.git`, `dist`, `.next`, `build`, `coverage`.
- **Sécurité Git :**
  - Les snapshots automatiques ne doivent jamais polluer l'historique de commits principal (`main`/`HEAD`) de l'utilisateur. Utiliser un mécanisme isolé (`git stash create` + ref dédiée `refs/vibeguard/...` ou stash tagué clairement).
  - Avant tout rollback, toujours vérifier l'état du dépôt et demander confirmation via une boîte de dialogue modale listant les fichiers qui seront restaurés.
- **Dépendances minimales :** Ne pas ajouter de paquet npm lourd sans justification explicite. Préférer les API natives de l'IDE et Node.js.

## 4. Règles d'écriture du Radar (`src/radar/`)

- Chaque règle est une fonction pure isolée dans son propre fichier sous `src/radar/rules/` qui reçoit le texte/AST du document et retourne `DiagnosticFinding[]`.
- Aucune dépendance à l'objet `vscode` dans `src/radar/rules/` afin que toutes les règles soient testables instantanément dans `vitest` sans lancer l'IDE hôte.
- Chaque diagnostic doit contenir deux phrases courtes dans la langue active via `src/i18n/` (EN et FR synchronisés sur l'interface `Messages`, sans jargon inutile) :
  1. **Risque :** Ce qui pose problème.
  2. **Impact :** Ce qui peut mal tourner concrètement (fuite de données, facture API, panne).
- Toute nouvelle règle ajoutée **doit** inclure ses cas positifs et négatifs dans `fixtures/` et un test unitaire associé.

## 5. Conventions de code

- TypeScript strict, zéro `any` implicite ou explicite (utiliser `unknown` + narrowing si nécessaire).
- Fonctions courtes et explicites ; pas de magie cachée.
- Gestion d'erreurs systématique autour des appels Git et filesystem : une erreur dans VibeGuard ne doit **jamais** faire planter l'IDE ni bloquer la sauvegarde d'un fichier.

## 6. Format des prompts de fix générés (`promptBuilder.ts`)

Les prompts générés par le Quick Fix doivent toujours :

1. Citer uniquement le fichier et la plage de lignes concernée.
2. Expliquer la faille détectée en 1 phrase.
3. Imposer la contrainte : _« Propose le correctif minimal nécessaire sans refactoriser le reste du fichier ni modifier d'autres fonctionnalités. »_
