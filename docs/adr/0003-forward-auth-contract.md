# 0003. Authentication through a forward-auth proxy with a shared secret

## Status

Accepted

## Context

Malva holds personal banking data and is self-hosted, usually on a home server next to other
services that already sit behind an identity provider (Authentik, Keycloak, …). Building its own
login, password storage and sessions would add a security-critical component that duplicates
what those providers already do well.

The requirement is that Malva is **not reachable without the identity provider, even under
misconfiguration** — for example when a Compose file accidentally publishes the app's port.

## Decision Drivers

1. No access without the identity provider, even if the network setup is wrong.
2. No login, password storage, session or token handling in Malva itself.
3. Works with any forward-auth proxy, not one specific provider.
4. Development and production run the same check; nothing can be switched off.
5. Previously an early draft trusted a plain identity header in a dev mode, without a secret;
   rejected because that mode would be silently exploitable if its port were ever exposed.

## Considered Options

- **Own login in Malva** — a security-critical component to build and maintain; duplicates the
  identity provider.
- **OIDC client inside Malva** — ties Malva to OIDC and still needs session handling in the app.
- **Trust an identity header from the proxy** — simple, but anyone who reaches the app's port
  directly can set the header.
- **Identity header plus a pre-shared secret, checked on every request, behind network
  isolation** — two independent layers; works with any forward-auth proxy.

## Decision

Malva **consumes the identity asserted by an upstream forward-auth proxy** and protects itself
with two independent, always-on layers, because either layer alone still keeps it closed when the
other is misconfigured:

1. **Network isolation.** No Compose file publishes the app's port; only the fronting proxy
   service publishes one, and the app sits on an internal Docker network.
2. **Shared secret, checked unconditionally.** Every request needs the identity header
   (`AUTH_HEADER_USER`) and a header carrying `INTERNAL_PROXY_SECRET`, compared in constant time;
   missing or wrong → `401`. A signed-in user without a role gets `403` on everything except their
   own status, About and the access request (see [ADR 0007](0007-roles-and-shared-database.md)).

No environment flag (`APP_ENV` or any other) may add a bypass. Local development and the release
launcher get their convenience from outside the app: they act as the proxy and inject a generated
secret and a fixed identity. TLS termination is the proxy's job.

## Consequences

- **Positive:** Malva has no credentials or sessions of its own to protect; any forward-auth proxy
  fits; a single misconfiguration does not open the app.
- **Negative:** Malva cannot run without a proxy in front; operators must set up the proxy and the
  shared secret, and a proxy bug (e.g. leaking the secret in a response header) is a real risk,
  as the first Compose demo showed.
- **Neutral:** the only identity is the username the proxy asserts; nothing from the identity
  provider is stored. Roles are kept in Malva's own app database, not in the identity provider.

## Related

- [0007. Roles and one shared finance database](0007-roles-and-shared-database.md)
- `docs/architecture.md#authentication`, `docs/architecture.md#multi-user`
- `docker-compose.example.yml`, `docker/auth/Caddyfile`
- `docs/plans/20261030-multi-user-done.md`
