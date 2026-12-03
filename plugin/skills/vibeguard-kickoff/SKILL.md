---
name: vibeguard-kickoff
description: >-
  Use when starting a new project from an empty folder or a vague idea where
  PRD.md, ARCHITECTURE.md, or README.md are missing or incomplete. Guides a
  concise scoping interview and creates structured project foundation files
  before writing application code.
---

# VibeGuard Kickoff — Frame Before Coding

Never jump straight into generating application code from a vague prompt. Establish clear rails first so the user stays in control from day one.

## Steps

1. **Inspect the workspace**: Check existing files (`PRD.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`, `.git`, language manifests).
2. **Run a concise scoping interview** (3 to 6 short questions, or use `/grill-me` if available):
   - Core problem & target user
   - Minimum Viable Product (MVP) features (max 3–5)
   - Preferred stack / language / database (or propose the simplest standard option)
   - Deployment target & auth needs
3. **Create structured foundation documents** and ask the user to confirm them before coding:
   - **`PRD.md`**: Problem statement, MVP scope, and numbered milestones with `- [ ]` checkboxes so progress is trackable.
   - **`ARCHITECTURE.md`**: Chosen stack, folder structure, key data flows, and external services.
   - **`README.md`**: Project summary, prerequisites, setup, and run/test commands.
4. **Ensure baseline hygiene**: Recommend initializing Git, `.gitignore` (protecting `.env*`), `.editorconfig`, and Lefthook + Gitleaks (or triggering VibeGuard's Setup Guard actions).
5. **Transition**: Once the user approves `PRD.md` and `ARCHITECTURE.md`, use the `vibeguard-milestone` skill with `/plan` to start Milestone 1.
