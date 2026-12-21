# 0004. Read-only bank sync, rebuilt on CAMT

## Status

Accepted

## Context

Malva had a bank sync over FinTS that fetched MT940 statements and balances (`lib-fints`). It
imitated Hibiscus: its duplicate checksums and its tables, so the desktop Hibiscus could keep
working on the same rows. It never ran against a real bank, because a FinTS client needs a
product registration from the Deutsche Kreditwirtschaft, which Malva has not applied for.

When Malva moved to its own schema (ADR 0002), the reason to imitate Hibiscus went away. On
2026-12-05 the sync, the bank connections and the user key that encrypted the PINs were removed.
The sync will come back later, built on CAMT statements against Malva's own schema.

Separately from any transport, the sync's scope is a firm rule: it handles a user's banking
credentials, so it must never be able to move money.

The FinTS product registration with the Deutsche Kreditwirtschaft was applied for on 2026-12-10
and granted on 2026-12-14, for the product name "Malva". Its terms: the number goes only into
HKVVB, may be used only in Malva and must not be in the public source; official, unmodified builds
may contain it if it is not openly visible; whoever builds from source needs their own
registration. Banks adopt a new number over days to weeks.

## Decision Drivers

1. The sync can never send an order to the bank.
2. It fits Malva's own schema, not Hibiscus's checksums and tables.
3. Structured statement data (CAMT) rather than the line-based MT940 that the former sync parsed.
4. Useful before the product registration arrives.
5. Bookings already stored, including those imported from Hibiscus (which carry no bank
   reference), are never stored twice.
6. Previously FinTS with MT940, imitating Hibiscus; removed because it was built for Hibiscus
   compatibility, which no longer applies.

## Considered Options

- **Keep the FinTS/MT940 sync and adapt it to the new schema** — keeps code that was designed
  around Hibiscus compatibility.
- **Remove the sync now and rebuild it on CAMT** — Malva ships without a sync for a while.
- **No bank sync; import only** — leaves fetching statements to other tools.
- **Transport: CAMT file upload only** — works without a registration, but every statement is
  fetched by hand.
- **Transport: FinTS with CAMT (HKCAZ) only** — automatic, but nothing works until the
  registration arrives.
- **Duplicates: only insert bookings after the newest stored one** — simple, but late bookings
  inside the window are lost.

## Decision

The bank sync is **removed for now and rebuilt on CAMT**, and it is **read-only**: it fetches
statements and balances and nothing else, because a sync that can only read cannot move money.

- Never add anything that sends an order to the bank: transfers, standing orders, direct debits,
  scheduled orders. Payments belong to a separate fork.
- The former implementation stays in the git history.
- **Two transports, one core.** First, camt.052/053 files exported from online banking are
  uploaded (`/api/import/camt`). Second, once the product registration arrives, a FinTS sync
  fetches camt.052 (HKCAZ) and balances (HKSAL) with `lib-fints`, using Malva's own product ID
  (never another product's). Both produce the same statement model and go through the same merge.
- **The product ID is a build secret, never in git.** Official builds (the GHCR image built on a
  push to `main` or a version tag, and the release archives) embed it from the repository secret
  `FINTS_PRODUCT_ID`, passed as a BuildKit secret and stored XOR-obfuscated in
  `dist/fints/product-id.embedded.json`. Self-built deployments set `FINTS_PRODUCT_ID` to their own
  registration's number, registered under another product name. Neither means no FinTS sync;
  Malva never falls back to another product's ID. Obfuscation, not encryption: the app must read
  the number, so whoever has the build can recover it; "not openly visible" is what the terms ask.
- **Duplicates:** a booking matches a stored one by the bank's reference (`AcctSvcrRef`, stored
  as `transactions.bank_reference`) when both have one, otherwise by booking date, amount and
  counterparty account, counted as a multiset so identical bookings on one day are kept. Pending
  bookings are replaced by each new report.
- XML is parsed with `fast-xml-parser` (MIT), the parser `lib-fints` uses itself.

## Consequences

- **Positive:** the sync is designed for Malva's schema from the start; the read-only rule keeps
  the worst case of a compromise to disclosure, not loss of money.
- **Negative:** until the product registration arrives, statements are uploaded by hand. The
  fingerprint ignores the purpose, so two different bookings with the same date, amount and
  counterparty account are told apart only by their count. A user's comment or category on a
  pending booking is lost when the next report replaces it.
- **Negative:** every official installation sends the same product ID; if the DK withdrew it,
  all of them would lose the FinTS sync at once, until a release with a new number.
- **Neutral:** the encrypted credential handling (`CREDENTIALS_KEY`) now covers only users'
  database passwords.

## Related

- `docs/architecture.md#bank-sync`
- `docs/plans/20261210-camt-bank-sync-done.md`
- `docs/plans/20261219-bank-connections-implementing.md`
- `docs/plans/20261029-bank-sync-done.md` (the former FinTS sync)
- `docs/plans/20261205-own-postgres-database-done.md`
- [0002. Own PostgreSQL schema, embedded PGlite on one machine](0002-own-postgresql-schema-and-pglite.md)
