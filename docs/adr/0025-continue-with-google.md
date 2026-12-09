# ADR 0025 — "Continue with Google" as a second way to log in

- **Status:** Accepted
- **Date:** 2026-12-09
- **Decided by:** Harith (project owner): Google approved as a new outside service (CLAUDE.md §4),
  our own redirect button, and accounts joined by email
- **Affects:** ADR 0022 (accounts, email confirmation), Phase 9 auth (`AuthService`), Phase 11
  login and register pages

---

## Context

Logging in needs an email and a password typed by hand. Harith wants a "Continue with Google"
button beside the form as well, the way most sites offer it, with email + password kept.

## Decision

**OpenID Connect with Google, authorization-code flow with PKCE, run by our own servers.**

1. **The button is ours**, a plain link styled to Google's branding rules (the "G" mark, "Continue
   with Google"). Clicking it goes to Google's own page and back. **No Google script is loaded on
   this site**, so Google learns nothing about visitors who never click it. Google's ready-made
   JavaScript button was rejected for that reason.
2. **The website starts and finishes the round trip** (step 3): it makes a random `state`, `nonce`
   and PKCE `code_verifier`, keeps them in a short-lived httpOnly cookie, and sends the person to
   Google. When Google sends them back with a one-time `code`, it checks `state` and passes
   `code`, verifier and nonce to the API.
3. **The API does the trust work** (`GoogleSignIn`, `POST /api/v1/auth/google`):
   - trades the code for Google's ID token, sending the **client secret** (kept only on the API)
     and the **PKCE verifier** (so a leaked code is useless on its own);
   - checks the ID token's **signature** against Google's published keys, the **issuer**
     (Google), the **audience** (this app's client id), the **expiry**, and the **nonce** (this
     sign-in, not a replayed one);
   - then returns the same tokens as a password login.
4. **Which account** (`AuthService.loginWithGoogle`):
   - the account already joined to this Google id (`sub`, Google's permanent id - not the email,
     which can change hands); else
   - the account with the **same email**, joined - but **only if Google says it confirmed the
     email**. If that account's email was never confirmed here, its **password is removed** on
     joining: whoever set it never proved they own the address, and keeping it would let someone
     who registered a stranger's email first walk into the real owner's account later
     ("pre-account takeover"). A confirmed account keeps its password; both ways in work;
   - else a **new account**: email confirmed, no password.
   - An email already joined to a *different* Google id is refused, not re-pointed.
5. **Database** (Flyway `V3`): `google_subject` (unique), `password_hash` now optional, and a
   CHECK that every account has a password, a Google link, or both.
6. **Stored from Google: the email and the `sub`, nothing else.** The scope asked for is
   `openid email`: no name, no photo, no contacts.
7. **No new library.** `NimbusJwtDecoder` comes with the resource-server starter the API already
   uses for its own tokens; the code exchange is one `RestClient` call. Off by default: without
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` the endpoint answers 503 and the website shows
   only the email form.

## Consequences

- **A Google Cloud project is now part of the deployment.** It holds the OAuth client (id +
  secret) and the consent screen; its "redirect URIs" must list the website's callback exactly
  (production and local). The consent screen must be **published** ("In production"), or only
  listed test users can sign in. Asking only for `openid email` needs no Google review.
- **A password login to a Google-only account fails with the usual message**, so the login form
  still cannot be used to learn which addresses use Google.
- **Google sees who signs in here with Google.** That is the trade for not typing a password, and
  it applies only to people who click the button.

## Alternatives rejected

| Option | Why not |
|---|---|
| Google's JavaScript button (Google Identity Services) | Loads a Google script for every login-page visitor |
| `spring-boot-starter-oauth2-client` | A new library, built around server sessions; this API is stateless JWT behind a separate website |
| Auth.js / NextAuth on the website | A new library and a second login system beside the API's own |
| Refuse when the email already has an account | Harith's choice: Google proved ownership, so it is the same person; refusing would only confuse them |
