# Security

Please report security problems privately through GitHub's "Report a vulnerability" (Security tab) rather than a public issue.

Tether's relay is built to know as little as possible: it forwards opaque messages between the members of a short-lived room, keeps no logs and stores no user content (`observability` is off in `relay/wrangler.toml`). A room code is the only credential by design, and rooms are ephemeral. See `SECURITY-AUDIT.md` for the latest audit and what is accepted on purpose.
