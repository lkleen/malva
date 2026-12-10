---
name: adr
description: Architecture Decision Record conventions — when a decision needs an ADR, ADRs as living documents edited in place (no supersede chains), the MADR-lite template, the docs/adr/README.md index and the conversational decision log in docs/architecture-decisions.md. Use whenever an architecturally significant decision is proposed, discussed or recorded, and when creating or changing a file under docs/adr/.
---

# Architecture Decision Records

- Use this skill whenever proposing, discussing or recording an architecturally significant
  decision: picking a database, an infrastructure or deployment tool, a hosting provider or cloud
  service, changing the auth model, adopting a new framework or library, or any other choice that
  is hard to reverse later.
- Use this skill when creating or changing ADRs under `docs/adr/`.
- ADRs live in the project's `docs/adr/` unless the project's `CLAUDE.md` names another location;
  the decision log lives next to it as `docs/architecture-decisions.md`.

---

## When to Write an ADR

- **Every architecturally significant decision must be captured as an ADR** in `docs/adr/`.
- An architecturally significant decision is any choice that is hard to reverse later, affects
  several packages or services, or commits the project to a specific vendor, framework, protocol or
  long-lived pattern.
- Trivial choices (naming, local refactors, dependency version bumps) do **not** need an ADR.
- An ADR records **why** the architecture is what it is. **How** a change is carried out belongs in
  an implementation plan (`plan-mode` skill); a plan that makes such a decision links to its ADR.

## ADRs Are Living Documents

ADRs describe **the current architecture**, not the history of how it got there. When a decision
changes:

- **Edit the existing ADR in place.** Update Context, Decision Drivers, Considered Options, Decision
  and Consequences to reflect the new reality.
- **Fold the previous decision into Decision Drivers as a rejected or historical alternative** when
  the prior choice is informative ("we previously did X; switched because Y"). Otherwise just
  rewrite.
- **Renumber and reindex when consolidating.** ADR numbers are contiguous; deleted ADRs are not
  kept as gaps unless cross-references would break.
- Conversational rationale, false starts and superseded sub-decisions belong in
  `docs/architecture-decisions.md`, not in the ADR.

Do not create superseding ADR chains ("ADRs are immutable; supersede by creating a new ADR"). That
pattern produces a long chain that obscures the current architecture — edit in place instead.

## Template

File name: `docs/adr/NNNN-kebab-case-title.md`, numbered from `0001`. MADR-lite, with these
required sections:

```markdown
# NNNN. Title

## Status

Accepted | Proposed | Deprecated

## Context

The forces at play and why this decision is needed now.

## Decision Drivers

1. Prioritised criteria, most important first — including prior choices folded in as historical
   drivers when relevant.

## Considered Options

- Option A — what was on the table, including options previously chosen and walked back from.
- Option B

## Decision

The chosen option and a one-sentence rationale.

## Consequences

- **Positive:** …
- **Negative:** …
- **Neutral:** …

## Related

Links to other ADRs, plans, architecture docs and external references.
```

## Index Maintenance

Update the index table in `docs/adr/README.md` (number, title, status) whenever an ADR is added,
changed materially or removed. Create `docs/adr/` and its `README.md` on first use if they don't
exist yet.

## Conversational Decision Log

While a decision is still under discussion, track it in `docs/architecture-decisions.md`. Promote
it to an ADR the moment it is accepted. Create the file on first use if it doesn't exist yet.

## Pre-Check

Before making or proposing a decision that would warrant an ADR, check `docs/adr/` first — the
decision may already be recorded.
