# ADR 0022 — Open the site to anyone who signs up, instead of waiting for CDSCO's permission

- **Status:** Accepted; its access rule superseded by [ADR 0024](0024-data-open-to-anyone.md)
  (2026-12-08: the data is open to anyone again; a confirmed email now gates only the watchlist)
- **Date:** 2026-12-05
- **Decided by:** Harith (project owner), Phase 12 step 10
- **Affects:** CLAUDE.md §7 (amended below), plan §4.1 (the batch checker was meant to need no
  account), plan §10 (the public endpoints and the guest-token endpoint), ADR 0021 (the shared
  password), ADR 0020 (the website's session), Phase 6's Superset public role

---

## Context

CLAUDE.md §7 said CDSCO data may not appear on the live site until CDSCO's permission is recorded
in `docs/permissions.md`. That email had not been sent, so ADR 0021 put the whole website behind
one shared password, to be removed once permission arrived.

Harith wants anyone on the internet to be able to use the site now, by signing up with an email
address and choosing their own password, rather than waiting weeks for a reply.

**Found while planning this, and recorded because it changes the starting point:** the shared
password only ever locked the website's pages. Two other public addresses served the same data
to anyone, with no password, since they went live on 2026-11-27:

- the Spring API on Render answered `GET /api/v1/alerts/latest` (330 findings) to an anonymous
  request, by design - plan §4.1 made the data endpoints public;
- Superset on Render listed all four dashboards to an anonymous request, through the Public role
  Phase 6 built for anonymous viewing.

So §7 has not actually held since deployment. Steps 3-5 of Phase 12 checked that the website was
locked and did not check the services behind it.

## Decision

**Every read of the CDSCO data needs an account whose email address has been confirmed** - on all
three addresses, not only the website:

1. **API:** the data endpoints (`batches`, `drugs`, `manufacturers`, `alerts`, the risk score) and
   the guest-token endpoint require a token carrying the `verified` scope. A token gets that scope
   only when its owner's email is confirmed; an unconfirmed account can log in but reads nothing
   (403). Registering, logging in, refreshing, confirming an email, health and the API's own
   documentation stay open.
2. **Superset:** anonymous access removed. Dashboards appear only embedded in the website, through
   a guest token that only a confirmed account can obtain.
3. **Website:** "please log in" replaces the shared password.

**Confirmed, not merely registered,** because anyone can register with an address they do not own;
a token for an unconfirmed address says nothing about who is reading.

**CLAUDE.md §7 is amended** from "not published on the live site until permission is recorded" to
"shown only to signed-in users with a confirmed email; the permission request is still open".

## Consequences

- **This does not change the copyright position much, and is not presented as if it did.** Anyone
  can sign up, so the data is still available to the public; a login wall is not a licence.
  Harith accepts that risk. The draft email in `docs/permissions.md` stays ready, and sending it is
  still the way to settle the question.
- **The batch checker is no longer zero-friction.** Plan §4.1 wanted it to work for "somebody who
  will never register". Now a person must sign up and confirm an email before checking a batch,
  and some will leave at that point. Accepted.
- **Confirming an email takes effect at the next refresh or login**, because the flag lives inside
  the 15-minute access token (no database lookup per request). The website refreshes the session
  after confirmation so a reader does not have to log out and back in.
- **The rate limit stays per IP** in front of the data endpoints, as before.
- The API stops being a public API. Its documentation stays public and now marks each data
  endpoint as needing a token.

## How the website does it (step 4)

- **`frontend/src/proxy.ts` is the gate** in front of every page: a stranger goes to `/login?next=…`
  (and back to the same page afterwards), an unconfirmed account to `/confirm-email`, a confirmed
  reader through. It also renews the session there, because a page render cannot set cookies in
  Next.js 16 - and it renews when the token does not say `verified` yet, which is how a
  confirmation takes effect without logging out and in.
- **Each page checks again** (`requireReader()` in `session.ts`), as Next.js's docs advise: a
  proxy matcher change can silently drop a page from it.
- **Refresh tokens are single-use, and a reused one logs the account out everywhere**
  (AuthService.refresh's theft response). So the proxy stays out of every request where its new
  cookies might not reach the browser: link prefetches (parallel), form actions (they manage the
  session themselves), and the page Next.js fetches internally after an action redirects (Next.js
  drops that fetch's `Set-Cookie`). The last one was found by an e2e test, not by reading: an
  unconfirmed account was logged out between two pages. The e2e stub now punishes reuse exactly as
  the real backend does, so this class of bug fails the suite.
- The batch-check form stays on the home page for everyone; a stranger who submits it logs in and
  lands on the result.

## Alternatives rejected

| Option | Why not |
|---|---|
| Keep the shared password until CDSCO replies | Harith wants the site usable by anyone now |
| Open with no login at all | Furthest from §7; Harith chose an account wall |
| Gate only the website's pages | That is the state found above: the data stayed open on the API and Superset |
| Require login but not a confirmed email | An invented address passes; the wall would stop browsers, not anyone scripting it |
