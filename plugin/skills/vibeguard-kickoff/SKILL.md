---
name: vibeguard-kickoff
description: >-
  Use when starting a new project from an empty folder or a vague idea where
  PRD.md, ARCHITECTURE.md, README.md, or AGENTS.md are missing or incomplete.
  Guides a concise scoping interview and creates canonical project foundation
  files before writing application code.
---

# VibeGuard Kickoff — Frame Before Coding

Never jump straight into generating application code from a vague prompt. Establish clear rails first so the user stays in control from day one.

## Steps

1. **Inspect the workspace**: Check existing files (`PRD.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`, `docs/plan/`, `.git`, language manifests).
2. **Run a concise scoping interview** (3 to 6 short questions, or use `/grill-me` if available):
   - Core problem & target user
   - Minimum Viable Product (MVP) features (max 3–5)
   - Preferred stack / language / database (or propose the best option)
   - Deployment target & auth/data sensitivity needs
3. **Create canonical foundation documents** and ask the user to confirm them before coding:
   - **`PRD.md`**: Product framing only (problem, value proposition, guiding principles, user journey & scope, numbered requirements `REQ-01` with acceptance criteria, high-level architecture). Do **not** mix bugfix or maintenance backlogs into `PRD.md`.
   - **`docs/plan/<YYYYMMDD>-mvp/plan.md`**: Initial execution plan created from the MVP scope, with `- [ ]` checkboxes for progress tracking.
   - **`ARCHITECTURE.md`**: Guiding principles, tech stack, 2–3 level module layout, key data flows, and testing strategy.
   - **`README.md`**: Positioning statement, Why/How table, architecture summary, features, prerequisites & quick start, configuration table, and verification commands.
   - **`AGENTS.md`**: Project-specific agent rules, architectural boundaries, strict typing & error-handling rules, plus the `<!-- VIBEGUARD:START -->` / `<!-- VIBEGUARD:END -->` managed block.
4. **Ensure baseline hygiene**: Recommend initializing Git (`main`), `.gitignore` (protecting `.env*`), `.editorconfig`, and Lefthook + Gitleaks (or triggering VibeGuard's Setup Guard actions).
5. **Transition**: Once the user approves the foundation docs, create a feature branch if remote `origin` is configured (see `vibeguard-git-flow`), then start Milestone 1 using `/plan` and the `vibeguard-milestone` skill (refining `docs/plan/<YYYYMMDD>-mvp/plan.md` or creating a scoped `docs/plan/<YYYYMMDD>-<slug>/plan.md`).

---

## Canonical File Roles

| File                                  | Allowed Role                                                                                                                   | Never Put Here                                                                              |
| :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ |
| `PRD.md`                              | Product problem, value proposition, guiding principles, user journey, scope, `REQ-*` requirements, high-level architecture     | Bugfix/audit/PR-review backlogs, post-kickoff execution checklists when `docs/plan/` exists |
| `docs/plan/<YYYYMMDD>-<slug>/plan.md` | Scoped milestone goal, design decisions, `[NEW]`/`[MODIFY]`/`[DELETE]` changes, `- [ ]` execution checklist, verification plan | Product-wide vision statements or unrelated historical changelogs                           |
| `ARCHITECTURE.md`                     | Guiding principles, tech stack, module layout, key data flows, testing strategy                                                | Unverified or broken file/directory paths                                                   |
| `README.md`                           | Positioning, Why/How overview, architecture summary, features, installation, configuration, verification commands              | Internal agent prompts, broken local links                                                  |
| `AGENTS.md`                           | Agent collaboration rules, module boundaries, strict typing & error handling, `<!-- VIBEGUARD:START -->` managed block         | Product roadmap checklists, broken file references                                          |

---

## Canonical Templates

### 1. `PRD.md`

````markdown
# PRD — <Project Name>

**Type:** <Product type & surfaces (e.g. web app, API, CLI, IDE extension...)>
**Version:** 1.0
**Target:** <Target audience & user profiles>

---

## 1. Problem & Value Proposition

<Concrete user context and pain points (1, 2, 3...) motivating the project.>

**Value Proposition:**
<Concise summary of what the product delivers and why it is different.>

---

## 2. Guiding Principles

1. **<Principle 1>:** <Product or technical guiding rule.>
2. **<Principle 2>:** <Product or technical guiding rule.>

---

## 3. User Journey & Scope

### Target Journey

- **Step 1 — ...:** <Expected behavior>
- **Step 2 — ...:** <Expected behavior>

### Scope

- **In Scope:** <Core MVP capabilities>
- **Out of Scope:** <Explicitly deferred capabilities>

---

## 4. Requirements & Acceptance Criteria

- **`REQ-01` (<Title>):** <Functional or non-functional requirement.>
  _Acceptance Criteria:_ <Observable, verifiable condition.>
- **`REQ-02` (<Title>):** <Functional or non-functional requirement.>
  _Acceptance Criteria:_ <Observable, verifiable condition.>

---

## 5. High-Level Architecture

```text
src/
├── ...
```
````

### 2. `docs/plan/<YYYYMMDD>-mvp/plan.md`

```markdown
# Plan — <Title> (`YYYY-MM-DD`)

**Type:** `feat` | `fix` | `refactor` | `chore`
**References:** <`REQ-01` or issue/context if applicable>

---

## Goal Description

<Clear description of the problem, context, and expected outcome.>

## Design Decisions & Guardrails

- **<Decision / Risk 1>:** <Chosen approach and rationale.>
- **<Side Effect / Constraint>:** <Safeguard applied.>

---

## Proposed Changes

### <Component Name>

- **[NEW]** `<path/to/new-file>` — <File role>
- **[MODIFY]** `<path/to/existing-file>` — <Specific change>
- **[DELETE]** `<path/to/obsolete-file>` — <Why it is removed (or omit / write "Cleanup: None" if purely additive)>

#### Execution Checklist

- [ ] <Concrete verifiable step 1>
- [ ] <Concrete verifiable step 2>
- [ ] <Concrete verifiable step 3>

---

## Verification Plan

### Automated Tests

- `<typecheck / lint / test / build>`

### Manual Verification & Doc Sync

- [ ] <Manual verification scenario>
- [ ] Sync `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` if impacted
```

### 3. `ARCHITECTURE.md`

````markdown
# ARCHITECTURE — <Project Name>

## 1. Guiding Principles

- **Separation of Concerns:** <Explicit boundary between pure business logic, I/O, API, and UI.>
- **Orchestrate, Don't Reinvent:** <Standard tools and managed services used.>
- **Security & Performance:** <Non-negotiable constraints (auth, validation, latency, ignored paths).>

## 2. Tech Stack

- **Language:** <Strict TypeScript / Python 3.12 / Go / ...>
- **Runtime / Framework:** <Node.js / Next.js / FastAPI / ...>
- **Build / Bundlers:** <esbuild / Vite / Cargo / ...>
- **Database / Auth / External APIs:** <Supabase Postgres + RLS / Stripe / ...>
- **Testing & Quality:** <Vitest / Pytest, ESLint / Ruff, tsc / mypy>

## 3. Module Layout

```text
<root>/                    # Reflect the project's actual stack layout (e.g. app/, src/, cmd/, internal/)
├── <core-or-domain>/      # Business logic, domain models, validation
├── <api-or-adapters>/     # Routes, DB/auth/external API integrations
├── <ui-or-entrypoints>/   # UI components, CLI, or server entrypoints
└── <tests>/               # Unit, integration, and E2E test suites
```

## 4. Key Data Flows

### A. <Primary Flow Name>

1. <Step 1: entry point, validation, auth check>
2. <Step 2: core processing>
3. <Step 3: persistence / response / error handling>

## 5. Testing Strategy

- **Unit & Domain Tests:** <Location, runner, coverage expectations>
- **Integration / E2E / Fixtures:** <Positive & negative test cases, mock boundaries>
````

### 4. `README.md`

````markdown
<div align="center">

# <Project Name>

**<One-line positioning statement describing what the project does.>**

<Short paragraph explaining who it is for and the core value delivered.>

[Why <Project Name>](#why-<slug>) · [Architecture](#architecture) · [Features](#features) · [Installation](#installation) · [Configuration](#configuration) · [Verification](#verification)

</div>

---

## Why <Project Name>

<2-3 sentences explaining the problem solved and the approach taken.>

| Problem        | How <Project Name> solves it |
| :------------- | :--------------------------- |
| <Pain point 1> | <Concrete capability 1>      |
| <Pain point 2> | <Concrete capability 2>      |

---

## Architecture

<High-level overview of the main layers and how they interact (link to `ARCHITECTURE.md` for details).>

---

## Features

### <Feature Area 1>

- **<Capability 1A>:** <Clear explanation of behavior and user benefit>

---

## Installation

### Prerequisites

- <Runtime, package manager, required CLI tools>

### Quick Start

```bash
<install dependencies>
<run dev / build command>
```

---

## Configuration

| Variable / Setting | Required | Description                                       |
| :----------------- | :------- | :------------------------------------------------ |
| `<ENV_VAR_1>`      | Yes / No | <Purpose and example format (never real secrets)> |

---

## Verification

```bash
<typecheck command>
<lint command>
<test command>
<build command>
```
````

### 5. `AGENTS.md`

```markdown
# AGENTS.md — Project Rules (<Project Name>)

## 1. Mission & Posture

You are collaborating on **<Project Name>** (<short project description>).

- Act as a pragmatic engineer: challenge shaky decisions, highlight side effects, and propose the cleanest robust option.
- Prefer reliability, readability, and standard tooling over over-engineering.

## 2. Architecture & Boundaries

- **<Pure domain layer>:** <Where business logic lives and what it must never import.>
- **<I/O / UI / API layer>:** <Thin adapter layer and boundary validation rules.>

## 3. Technical Constraints & Quality

- **Strict Typing:** <Zero `any` / explicit typing at boundaries and function returns.>
- **Explicit Error Handling:** Zero silent fallbacks (never swallow errors in empty `catch {}` blocks or return fake values).
- **Mandatory Verification:** Always run project checks (`typecheck`, `lint`, `test`, `build`) after changes.

<!-- VIBEGUARD:START -->
<!-- Managed automatically by VibeGuard (stack & validation commands) -->
<!-- VIBEGUARD:END -->
```
