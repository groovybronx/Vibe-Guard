---
name: vibeguard-security-review
description: >-
  Use before opening a Pull Request or deploying to production, especially when
  changes touch auth, API routes, database/RLS, webhooks, payments, or client
  environment variables. Performs a structured security audit with severities,
  file+line evidence, exploit scenarios, and exact fixes.
---

# VibeGuard Security Review — Pre-PR & Production Audit

Perform a **rigorous, evidence-backed security review** targeting the blind spots most often missed by linters and SAST tools in BaaS, full-stack, and AI-assisted codebases.

## Rules of Engagement

- **No hand-waving:** Every reported finding MUST cite the exact `file:line`, describe a concrete **exploit scenario**, and provide an **exact code-level fix**.
- **No false-positive noise:** Only report issues you actually verified in the inspected files. If an area is clean, mark it `PASS` with a brief note of what was checked.
- **Triage by severity:**
  - `CRITICAL`: Exploitable without auth or leads to full account takeover, RLS bypass, secret leak, or arbitrary financial/data mutation. Must block merge/deploy.
  - `HIGH`: Broken authorization (IDOR), missing webhook signature verification, SSRF, or unvalidated destructive input. Must fix before merge.
  - `MEDIUM`: Missing rate limit on expensive/LLM endpoints, overly verbose error/log payloads, weak CORS/cookie flags. Fix before production.
  - `INFO`: Hardening opportunities or defense-in-depth improvements.

---

## Audit Checklist (5 Domains)

### 1. AuthN / AuthZ & IDOR

- Verify every mutative route (`POST`, `PUT`, `PATCH`, `DELETE`), Server Action, GraphQL resolver, or RPC checks **authentication** first (never trust client-supplied `userId`, `orgId`, or `role`).
- Verify **ownership / tenant authorization** (IDOR check): does the query/mutation filter by `session.user.id` or verify membership before reading/modifying the target record?
- Check admin/elevated endpoints for explicit role/permission guards.

### 2. BaaS & Database Security

- **Supabase / Postgres RLS:** Verify Row-Level Security is enabled on all user-facing tables, and policies cover `SELECT`, `INSERT`, `UPDATE`, and `DELETE` without `USING (true)` on sensitive data.
- **Privileged keys:** Confirm `SUPABASE_SERVICE_ROLE_KEY`, Firebase Admin credentials, or DB root URLs are **never** imported in client bundles, `NEXT_PUBLIC_*` / `VITE_*` variables, or edge/browser code.
- **Query safety:** Confirm all SQL/ORM queries are parameterized (no string interpolation in raw SQL).

### 3. Input Validation & Boundary Safety

- Confirm all external inputs (request body, query params, path params, uploaded filenames, webhook payloads) are validated at the boundary using a schema validator (Zod, Valibot, Pydantic, etc.).
- **Mass assignment:** Ensure validated fields are explicitly picked before passing to `.insert()` / `.update()` / ORM `.create()`.
- **SSRF & Path Traversal:** Check `fetch(userUrl)` for URL scheme/host allowlists (blocking `169.254.169.254`, `127.0.0.1`, private CIDRs), and check file operations for `path.resolve` + prefix containment.

### 4. Webhooks & Payments

- **Signature verification:** Verify Stripe/payment/OAuth webhooks validate the cryptographic signature against the **raw request body** before parsing JSON or trusting events.
- **Idempotency & replay protection:** Check that webhook handlers deduplicate processed `event.id` values.
- **Server-side authority:** Ensure prices, quantities, credits, and subscription entitlements are computed/verified server-side, never trusted from client payloads.

### 5. Client Exposure, Logs & Cost Controls

- Scan for secrets or private keys exposed via `NEXT_PUBLIC_*`, `VITE_*`, `EXPO_PUBLIC_*`, or committed `.env*` files.
- Check `console.log` / structured logs / error responses to ensure tokens, passwords, PII, and stack traces are not leaked.
- Verify public or LLM-backed endpoints have **rate limiting** and **token/budget caps** to prevent abuse or runaway bills.

---

## Report Output Format

````markdown
## Security Review Summary

- **Scope reviewed:** <files / PR / branch>
- **Verdict:** `BLOCKED (CRITICAL/HIGH found)` | `PASS WITH WARNINGS` | `PASS`

### Checked & Passed

- <Domain>: PASS (<brief note of what was verified>)

### Findings

#### [<SEVERITY>] <Short Title>

- **Location:** `<path/to/file>:<line>`
- **Exploit Scenario:** <How an attacker or unauthenticated user could abuse this.>
- **Fix:**
  ```<lang>
  // Exact remediation code
  ```
````

If the verdict is `BLOCKED`, fix all `CRITICAL` and `HIGH` findings and re-verify before opening or merging the PR via `vibeguard-git-flow`.
