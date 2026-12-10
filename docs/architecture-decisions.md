# Architecture decisions under discussion

Decisions that are not settled yet. Once one is accepted it moves into an ADR in
[adr/](adr/README.md).

## CAMT bank sync: how statements are fetched

Part of [ADR 0004](adr/0004-read-only-bank-sync-on-camt.md); settled: read-only, CAMT. Open:

- the transport: FinTS with CAMT statements (which needs a Deutsche Kreditwirtschaft product
  registration), another bank interface, or uploading CAMT files exported from online banking;
- whether a product registration is applied for, and under which name;
- how duplicates are detected against already stored transactions.
