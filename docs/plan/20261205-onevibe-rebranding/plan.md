# Milestone Plan — Rebranding Public vers OneVibe

> **Goal:** Préparer le rebranding public de **VibeGuard** vers **OneVibe** (_"Start and develop your project with solid rails"_) pour le Plugin Antigravity (`plugin/`), le dépôt et la documentation publique.

---

## Execution Checklist

### 1. Préparation & Vérification de disponibilité

- [ ] Vérifier la disponibilité du nom **OneVibe** sur le registre Antigravity / GitHub / npm.
- [ ] Définir la stratégie de compatibilité pour les identifiants techniques (nom du plugin, serveur MCP, skills `vibeguard-*` vs `onevibe-*`).

### 2. Mise à jour des Manifests & Configuration

- [ ] Mettre à jour `plugin/plugin.json` (`name`, `displayName`, `description`, `suggestedPrompts`, `assets/logo.svg`).
- [ ] Mettre à jour `plugin/mcp_config.json`, `package.json`, `release-please-config.json` et les workflows `.github/workflows/`.

### 3. Mise à jour Documentation & Règles

- [ ] Mettre à jour `README.md`, `PRD.md`, `ARCHITECTURE.md`, `AGENTS.md` et `plugin/rules/AGENTS.md`.
- [ ] Vérifier les tests, le build (`npm run typecheck && npm run lint && npm test && npm run build`) et valider en local avant publication.
