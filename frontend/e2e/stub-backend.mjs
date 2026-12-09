// A stand-in for the Spring API, for Playwright runs without the real backend (CI has no Postgres).
// Serves invented fixtures (ADR 0003: no real CDSCO rows in git) in the shape Spring really sends.
// Two guards keep it honest: tsc checks each fixture against its TypeScript type, and
// src/lib/backend.contract.test.ts compares the fixtures' fields with the LIVE backend when one runs.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// Keyed by method, then by exact pathname - some paths answer more than one method
// (/api/v1/watchlist is GET to list, POST to add), which one shared-per-path map couldn't do.
const ROUTES = {
  GET: {
    "/api/v1/alerts/latest": () => [200, fixture("latest-alerts.json")],
    "/api/v1/batches/search": (query) => batchSearch(query),
    "/api/v1/drugs/d1": () => [200, fixture("drug-page.json")],
    "/api/v1/drugs/search": (query) => drugSearch(query),
    "/api/v1/prices/drugs/d1": () => [200, fixture("drug-prices.json")],
    "/api/v1/prices/compare": (query) => priceSearch(query),
    // Listed before the /manufacturers/{id} pattern below matters: exact routes are tried first.
    "/api/v1/manufacturers/search": (query) => manufacturerSearch(query),
    "/api/v1/manufacturers/m1": () => [200, fixture("manufacturer-page.json")],
    "/api/v1/manufacturers/m1/risk": () => [200, fixture("risk-score.json")],
    "/api/v1/watchlist": (_query, _body, request) => listWatches(request),
    "/api/v1/watchlist/notifications": (_query, _body, request) => listNotifications(request),
    "/api/v1/dashboards": () => [200, { dashboards: Object.keys(DASHBOARD_UUIDS) }],
  },
  POST: {
    "/api/v1/auth/register": () => [202, { status: "accepted" }],
    "/api/v1/auth/login": (_query, body) => login(body),
    "/api/v1/auth/google": (_query, body) => googleLogin(body),
    "/api/v1/auth/refresh": (_query, body) => refresh(body),
    "/api/v1/auth/logout": () => [204, null],
    "/api/v1/auth/verify": (_query, body) => verify(body),
    "/api/v1/watchlist": (_query, body, request) => addWatch(request, body),
  },
};

function problem(status, message) {
  return [
    status,
    {
      status,
      error: message,
      detail: {},
      at: new Date().toISOString(),
      disclaimer: "Not medical advice. Data from CDSCO public alerts.",
    },
  ];
}

function notFoundProblem(message) {
  return problem(404, message);
}

// Mirrors the real allowlist's keys (GuestTokenHttpTest expects "drug-classes" first, so the
// order matters too) - the UUIDs are invented, since nothing here ever talks to a real Superset.
const DASHBOARD_UUIDS = {
  "drug-classes": "stub-uuid-drug-classes",
  "manufacturer-reporting": "stub-uuid-manufacturer-reporting",
  "spurious-reports": "stub-uuid-spurious-reports",
  states: "stub-uuid-states",
};

function mintDashboardGuestToken(key) {
  const uuid = DASHBOARD_UUIDS[key];
  if (!uuid) return notFoundProblem("No such dashboard");
  return [
    200,
    { dashboard: key, dashboardId: uuid, token: `stub-guest-token-${key}`, expiresInSeconds: 300 },
  ];
}

// Fixed accounts, not a real database - enough to exercise login/logout/refresh's happy and
// unhappy paths. The access token is shaped like AccessTokens.issue()'s real JWT (header.payload.
// signature, exp and scope in the payload) so session.ts and proxy.ts have something real to
// decode; the "signature" is never checked by anything in this project (see jwt.ts's own comment).
// Two accounts because the watchlist page needs a CONFIRMED email (ADR 0022): one of each.
const ACCOUNTS = {
  "sentinel@example.com": { password: "a-secret-password-12", verified: true },
  "unconfirmed@example.com": { password: "a-secret-password-12", verified: false },
};

// Refresh token -> { email, used }. Single use, exactly like AuthService.refresh - including its
// theft response: a token presented a SECOND time revokes every session of that account. The stub
// used to accept any reuse, which hid a real bug (proxy.ts renewing where Next.js then dropped the
// new cookie); punishing it here is what makes the e2e suite catch that class of bug at all.
// Keyed per token, not one global "current" token, because every Playwright worker logs in.
const refreshTokens = new Map();

// One watchlist/notification history per access token rather than one shared account-wide list:
// Playwright runs every spec (desktop and mobile, several workers) against this ONE process, and
// each test logs in fresh, so keying by the token a test actually holds is what keeps tests from
// seeing each other's watches - no shared mutable state, no run-order dependence.
const watchlistsByToken = new Map();
const notificationsByToken = new Map();
let nextWatchId = 1;

function mintAccessToken(email, lifetimeSeconds) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + lifetimeSeconds;
  // AccessTokens.issue(): "ROLE_USER", plus "verified" once the email is confirmed.
  const scope = ACCOUNTS[email].verified ? "ROLE_USER verified" : "ROLE_USER";
  // jti makes every token unique. Without it, two logins as the same account in the same second
  // (the desktop and mobile runs do exactly that) got the SAME token, so they shared one watchlist
  // and the second login emptied the first one's mid-test - the "watching the same term twice"
  // flake. Real JWTs differ in their signature and issue time; this stub has neither.
  const claims = { sub: email, exp, scope, jti: randomUUID() };
  return `${part({ alg: "none" })}.${part(claims)}.stub-signature`;
}

/** The access-token payload a request presented, or null. */
function presentedClaims(request) {
  const token = bearerToken(request);
  if (!token) return null;
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

// What SecurityConfig does for the data endpoints since ADR 0024: open to anyone, with no token.
// But a token that IS sent must still be valid - Spring's bearer-token filter rejects an expired
// or unreadable one with 401 before it ever looks at permitAll. The website sends none to these
// (backend.ts), so this only bites if that changes: then a reader whose token ran out would see
// "unavailable" instead of the data, and this makes the e2e suite see it too.
function refusedIfTokenInvalid(request) {
  if (!bearerToken(request)) return null;
  const claims = presentedClaims(request);
  if (!claims || typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) {
    return problem(401, "Unauthorized");
  }
  return null;
}

const DATA_PATHS = /^\/api\/v1\/(alerts|batches|drugs|manufacturers|dashboards|prices)(\/|$)/;

function tokens(email) {
  const expiresInSeconds = 900; // AccessTokens.LIFETIME
  const accessToken = mintAccessToken(email, expiresInSeconds);
  const refreshToken = `stub-refresh-token-${Math.random().toString(36).slice(2)}`;
  refreshTokens.set(refreshToken, { email, used: false });
  watchlistsByToken.set(accessToken, []);
  // A notification pre-seeded for "Zyntophil", since nothing in this stub ever actually matches
  // a new alert month the way the real notifier does - a watchlist test needs history to show.
  notificationsByToken.set(accessToken, [
    {
      term: "Zyntophil",
      alertMonth: "2026-02",
      findingsMatched: 3,
      sentAt: "2026-02-05T09:30:00Z",
    },
  ]);
  return { accessToken, refreshToken, expiresInSeconds, emailVerified: ACCOUNTS[email].verified };
}

function login(body) {
  const email = (body?.email ?? "").trim().toLowerCase();
  if (!ACCOUNTS[email] || body?.password !== ACCOUNTS[email].password) {
    // The exact wording AuthController returns for both cases - see login/page.tsx's own comment.
    return problem(401, "Email or password is not correct");
  }
  return [200, tokens(email)];
}

// "Continue with Google" (ADR 0025). The real API trades the code with Google and checks the
// signed ID token; here one known code stands for "Google said yes", for the confirmed account.
// The PKCE verifier and nonce must arrive too, with AuthController's own size rules, so the
// website is held to sending them.
const GOOD_GOOGLE_CODE = "good-google-code";

function googleLogin(body) {
  const verifier = body?.codeVerifier ?? "";
  const nonce = body?.nonce ?? "";
  if (verifier.length < 43 || verifier.length > 128 || nonce.length < 16) {
    return problem(400, "One or more fields are not valid");
  }
  if (body?.code !== GOOD_GOOGLE_CODE) {
    return problem(401, "Google sign-in did not work. Please try again.");
  }
  return [200, tokens("sentinel@example.com")];
}

function refresh(body) {
  const ended = problem(401, "That session has ended. Please log in again.");
  const stored = refreshTokens.get(body?.refreshToken);
  if (!stored) return ended;
  if (stored.used) {
    // AuthService.refresh: a used token presented again means a copy exists somewhere, so every
    // session of that account ends. Logged, because in a test run this is always a bug.
    console.error(`stub: refresh token REUSED for ${stored.email} - revoking all its sessions`);
    for (const entry of refreshTokens.values()) {
      if (entry.email === stored.email) entry.used = true;
    }
    return ended;
  }
  stored.used = true;
  return [200, tokens(stored.email)];
}

function verify(body) {
  if (body?.token !== "valid-token") {
    return problem(401, "That verification link is not valid");
  }
  return [200, { status: "verified" }];
}

/** The Bearer token a request presented, or null - never throws, so a missing header is just
 * "not logged in" rather than a crash. */
function bearerToken(request) {
  const header = request.headers.authorization ?? "";
  const match = /^Bearer (.+)$/.exec(header);
  return match ? match[1] : null;
}

function listWatches(request) {
  const token = bearerToken(request);
  if (!token || !watchlistsByToken.has(token)) return problem(401, "Unauthorized");
  return [
    200,
    {
      watches: watchlistsByToken.get(token),
      note: "A watch matches the medicine name printed in CDSCO's alerts, as a whole word.",
    },
  ];
}

function addWatch(request, body) {
  const token = bearerToken(request);
  if (!token || !watchlistsByToken.has(token)) return problem(401, "Unauthorized");
  const term = (body?.term ?? "").trim();
  if (term.length < 3) {
    return problem(400, "A watch must be 3 to 100 characters");
  }
  const watches = watchlistsByToken.get(token);
  if (watches.some((watch) => watch.term.toLowerCase() === term.toLowerCase())) {
    return problem(400, "You are already watching that.");
  }
  const watch = {
    id: nextWatchId++,
    term,
    notifiedFromAfter: "2026-03",
    createdAt: new Date().toISOString(),
  };
  watches.push(watch);
  return [201, watch];
}

function removeWatch(request, id) {
  const token = bearerToken(request);
  if (!token || !watchlistsByToken.has(token)) return problem(401, "Unauthorized");
  const watches = watchlistsByToken.get(token);
  const index = watches.findIndex((watch) => watch.id === id);
  if (index === -1) return notFoundProblem("No such watch");
  watches.splice(index, 1);
  return [204, null];
}

function listNotifications(request) {
  const token = bearerToken(request);
  if (!token || !notificationsByToken.has(token)) return problem(401, "Unauthorized");
  return [
    200,
    {
      notifications: notificationsByToken.get(token),
      note: "Each one is an alert month where a watch matched.",
    },
  ];
}

function drugSearch(query) {
  const q = query.get("q") ?? "";
  const matches = q.toLowerCase().includes("zyntophil") ? [fixture("drug-page.json").drug] : [];
  return [
    200,
    {
      query: q,
      matches,
      note: "Medicines are listed as CDSCO printed them, so the same medicine can appear more than once under different spellings.",
      disclaimer: "Not medical advice. Data from CDSCO public alerts.",
    },
  ];
}

function priceSearch(query) {
  const salt = query.get("salt") ?? "";
  if (salt.trim().length < 3) return problem(400, "Invalid request");
  const prices = fixture("drug-prices.json");
  const matches = salt.toLowerCase().includes("zyntophil") ? prices.matches : [];
  const { snapshotMonth, source, sourceUrl, disclaimer } = prices;
  const note = "Matched by name only.";
  return [200, { query: salt, matches, snapshotMonth, note, source, sourceUrl, disclaimer }];
}

function manufacturerSearch(query) {
  const q = query.get("q") ?? "";
  const matches = q.toLowerCase().includes("marvex")
    ? [fixture("manufacturer-page.json").manufacturer]
    : [];
  return [
    200,
    {
      query: q,
      matches,
      note: "Companies are listed under the names CDSCO printed. A company that is not listed has no reported batch in this archive; that does not mean its medicines were tested and found safe.",
      meaning:
        "These are batches of this company's medicines that a government laboratory reported. This is a record of reporting history rather than of quality.",
      disclaimer: "Not medical advice. Data from CDSCO public alerts.",
    },
  ];
}

// Mirrors BatchController's own validation (@Size(min=3)/@Size(min=1)) closely enough to exercise
// the frontend's 400 handling - not a reimplementation of Spring's, just enough to prove the
// page's error path works against a shape GlobalExceptionHandler really sends.
function batchSearch(query) {
  const drug = query.get("drug") ?? "";
  const batch = query.get("batch") ?? "";
  if (drug.length < 3) {
    return [
      400,
      {
        status: 400,
        error: "One or more parameters are not valid",
        detail: { drug: "size must be between 3 and 120" },
        at: new Date().toISOString(),
        disclaimer: "Not medical advice. Data from CDSCO public alerts.",
      },
    ];
  }
  if (drug.toLowerCase().includes("zyntophil") && batch === "TB-1201") {
    return [200, fixture("batch-flagged.json")];
  }
  return [200, { ...fixture("batch-not-found.json"), drug, batch }];
}

const port = Number(process.env.STUB_PORT ?? 18080);

// Data requests per visitor address, counted only when the website's key came with them - what
// RateLimitFilter.callerOf() would count them against. Read back by access.spec.ts through
// /__stub/visitor-calls, a path the real API does not have.
const visitorCalls = new Map();

function countVisitor(request) {
  const ip = request.headers["x-drugwatch-visitor-ip"];
  const key = request.headers["x-drugwatch-website-key"];
  if (ip && key && key === process.env.STUB_WEBSITE_KEY) {
    visitorCalls.set(ip, (visitorCalls.get(ip) ?? 0) + 1);
  }
}

function readJsonBody(request) {
  return new Promise((resolve) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : undefined);
      } catch {
        resolve(undefined);
      }
    });
  });
}

createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://stub");
  if (url.pathname === "/health") {
    response.writeHead(200).end("ok"); // Playwright waits on this before starting the tests
    return;
  }
  if (url.pathname === "/__stub/visitor-calls") {
    const calls = visitorCalls.get(url.searchParams.get("ip")) ?? 0;
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ calls }));
    return;
  }
  if (DATA_PATHS.test(url.pathname)) countVisitor(request);

  const body = request.method === "POST" ? await readJsonBody(request) : undefined;
  let result = DATA_PATHS.test(url.pathname) ? refusedIfTokenInvalid(request) : null;
  const deleteWatchMatch =
    request.method === "DELETE" && /^\/api\/v1\/watchlist\/(\d+)$/.exec(url.pathname);
  const guestTokenMatch =
    request.method === "POST" &&
    /^\/api\/v1\/dashboards\/([a-z0-9-]+)\/guest-token$/.exec(url.pathname);
  if (result) {
    // refused above
  } else if (deleteWatchMatch) {
    result = removeWatch(request, Number(deleteWatchMatch[1]));
  } else if (guestTokenMatch) {
    result = mintDashboardGuestToken(guestTokenMatch[1]);
  } else {
    let route = ROUTES[request.method]?.[url.pathname];
    // An id this stub doesn't know about mirrors the real NotFoundException - the same message
    // DrugService/ManufacturerService actually throw - rather than an unhelpful blanket 404.
    if (!route && request.method === "GET" && /^\/api\/v1\/drugs\/[^/]+$/.test(url.pathname)) {
      route = () => notFoundProblem("No such medicine");
    }
    if (
      !route &&
      request.method === "GET" &&
      /^\/api\/v1\/manufacturers\/[^/]+$/.test(url.pathname)
    ) {
      route = () => notFoundProblem("No such company");
    }
    // An unstubbed path is a 404, never an empty 200: a test must not pass against data it never set up.
    if (!route) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: `not stubbed: ${request.method} ${url.pathname}` }));
      return;
    }
    result = await route(url.searchParams, body, request);
  }

  const [status, responseBody] = result;
  response.writeHead(status, { "content-type": "application/json" });
  response.end(status === 204 ? undefined : JSON.stringify(responseBody));
}).listen(port, "127.0.0.1", () => console.log(`stub backend on http://127.0.0.1:${port}`));
