# ADR 0024 — The data is open to anyone again; only the watchlist needs an account

- **Status:** Accepted
- **Date:** 2026-12-08
- **Decided by:** Harith (project owner)
- **Supersedes:** ADR 0022's access rule (the confirmed-email wall in front of the data). ADR 0022's
  account system, email confirmation and Superset changes stay.
- **Affects:** CLAUDE.md §7 (amended below), ADR 0023 §5 (the prices follow the same rule),
  plan §4.1 (the batch checker works for someone who never registers, as first planned)

---

## Context

ADR 0022 put every read of the CDSCO data behind an account with a confirmed email, because
CDSCO's permission to republish had not been asked for. On 2026-12-08 Harith sent both permission
requests (CDSCO and PMBI; `docs/permissions.md`).

Harith then reported that **CDSCO and PMBI had already given permission to Harith's professor**,
and decided that this covers the site. Harith asked for the login wall to come down and takes
responsibility for that decision.

**What the repo can and cannot show.** There is no written copy of that permission here: no
email, no letter, no date, no name. It is recorded as Harith's report. The two requests sent on
2026-12-08 are still open, and a written reply is still the way to settle the question for good.
It is assumed to cover **both** sources (CDSCO alerts and the Jan Aushadhi price list); if it
turns out to cover only one, the other goes back behind the account wall.

## Decision

**The CDSCO and Jan Aushadhi data is open to anyone, with no account, on the website and the
API.** Only the watchlist needs an account, and only with a confirmed email.

1. **API** (`SecurityConfig`): `GET` on `batches`, `drugs`, `manufacturers` (risk score
   included), `alerts` and `prices`, and the dashboard list and guest-token endpoints, are
   `permitAll()` again. The watchlist and anything not listed still need a token (default-closed).
   The API docs no longer mark those endpoints as needing one.
2. **Website** (`access.ts`, `proxy.ts`): the data pages and the two browser-called routes are
   public. Exact paths, plus one pattern per page that carries an id (`/drugs/<id>`,
   `/manufacturers/<id>`), so a page added under them later stays closed until opened on purpose.
   The watchlist still sends a stranger to log in, and an unconfirmed account to confirm first.
   The home page shows the latest alerts to everyone.
3. **Data calls send no token.** Spring's bearer-token filter rejects an expired token with 401
   *even on an open endpoint*, so a reader whose 15-minute token ran out mid-visit would have seen
   "unavailable". Not sending one avoids that; the e2e stub backend rejects an expired token the
   same way, so a change back would fail the tests.
4. **Superset is unchanged.** Its Public role stays empty: its own UI and API give a stranger
   nothing. The dashboards reach visitors only as embeds of the allowlisted ones, through guest
   tokens the API mints (now for anyone, rate-limited).

## Consequences

- **The batch checker is zero-friction again**, as plan §4.1 wanted: no sign-up before checking a
  batch.
- **The legal position rests on the open requests, not on a document in the repo** (see the
  amendment below). If CDSCO or PMBI replies with a refusal or with conditions, the wall comes
  back by reverting this ADR's code change (commit `f0eb0ed`) and the docs. Everything else - attribution, source links, disclaimers,
  neutral wording (CLAUDE.md §6) - was never tied to the wall and is unchanged.
- **The only protection on the data endpoints is the rate limit** (60 per minute per caller).
  See the second amendment: it now counts each website visitor separately.
- **Accounts stay** for the watchlist and its emails. Confirmation still matters there: an alert
  email must only ever go to an address its owner has proved.

## Alternatives rejected

| Option | Why not |
|---|---|
| Keep the wall until a written reply arrives | The wall was never a licence (ADR 0022: anyone could sign up), so it bought little legal protection for real friction. Harith decided to open the data and takes responsibility for it |
| Open the website only, keep the API behind a token | The website's server calls the API for every visitor anyway; two rules for the same data invites the mismatch ADR 0022 found |
| Re-open Superset's Public role | Flask-AppBuilder gives every user what Public has (ADR 0022); the embeds already show the dashboards to anyone |

---

## Amendment (2026-12-08): no written copy can be obtained

Harith cannot get a written copy of the permission reported above. So it is recorded as **verbal
and unverified**, and it is not what this decision stands on. What it stands on:

- **The login wall was never a licence.** ADR 0022 said so itself: anyone could sign up, so the
  data was public either way. Removing the wall changes the friction, not the legal position.
- **Good faith, on the record.** Formal permission requests went to CDSCO and PMBI on 2026-12-08
  (`docs/permissions.md`). The site is free and non-commercial; every finding credits CDSCO, shows
  its batch number and alert month, and links to the original document; the data is not altered;
  the wording is neutral (CLAUDE.md §6).
- **A ready response to a reply:**
  - **Yes:** save the reply outside the repo, record its date and gist in the tracker. Settled.
  - **Refusal or conditions:** revert `f0eb0ed` (the wall returns), reply politely, comply.
  - **No reply:** send one short, polite follow-up to the same address.

This is a practical judgement for a free student project, not legal advice.

---

## Amendment 2 (2026-12-09): the rate limit counts each website visitor

**Measured first.** The API's `X-RateLimit-Remaining` header showed that it tells callers apart by
their real address: 5 website page loads between two calls from the Mac lowered the Mac's budget
by 1, not 6. So Render's proxy does not merge everyone into one caller (the guess above was
wrong). But the website is one caller: every page is fetched by its server on Vercel, so all
website visitors shared Vercel's 60 per minute - about 20-60 page views per minute for everyone
together.

**Decision.** The website sends each visitor's address (`X-DrugWatch-Visitor-IP`, read from
Vercel's `x-real-ip`, which Vercel sets and a visitor cannot) together with a shared secret
(`X-DrugWatch-Website-Key` = `WEBSITE_PROXY_KEY`). `RateLimitFilter` counts the request against
that visitor **only** when the secret matches (constant-time comparison) and the value is an IP
literal; otherwise it counts the connecting address, exactly as before. No secret configured =
the old behaviour. A key shorter than 32 characters stops the API from starting.

**Why a secret and not `forward-headers-strategy`:** trusting `X-Forwarded-For` from anyone would
let every caller pick a fresh address per request and opt out of the limit. The secret limits
that trust to the one caller that should have it.

**Rejected:** exempting the website from the limit (one bot behind the website could then hammer
the API and Neon unchecked); raising the limit (still one shared budget, just bigger).

