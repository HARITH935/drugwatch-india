// The Spring Boot API, called from this Next.js server only (Phase 11 decision B: the browser's
// one backend is this server, never Spring directly). BACKEND_URL has no NEXT_PUBLIC_ prefix, so
// Next.js never puts it in browser JavaScript; this module is imported by server components only.

import { visitorHeaders } from "@/lib/visitor";

const DEFAULT_BACKEND_URL = "http://localhost:8080";
const TIMEOUT_MS = 5_000; // a hung backend must not hang the page: it shows a calm fallback instead
// Google sign-in waits longer: the API itself calls Google (code exchange, then Google's keys) with
// 5 s timeouts EACH, so a 5 s wait here could give up while the API was still finishing - and the
// one-time code is spent either way, so the person would have to start again.
export const GOOGLE_SIGN_IN_TIMEOUT_MS = 20_000;

export function backendUrl(): string {
  return process.env.BACKEND_URL ?? DEFAULT_BACKEND_URL;
}

/** GlobalExceptionHandler.problem()'s error body shape - present whenever a response isn't ok. */
export type ApiProblem = {
  status: number;
  error: string;
  detail: Record<string, string>; // e.g. {"drug": "size must be between 3 and 120"}
  at: string;
  disclaimer: string;
};

/** The backend could not be reached, or answered with an error status. */
export class BackendError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
    /** The parsed error body, when the backend was reachable and answered with one. */
    readonly problem: ApiProblem | null = null,
  ) {
    super(message);
    this.name = "BackendError";
  }
}

export async function backendGet<T>(path: string, extraHeaders: HeadersInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${backendUrl()}${path}`, {
      headers: { accept: "application/json", ...extraHeaders },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new BackendError(null, `backend unreachable for ${path}: ${String(error)}`);
  }
  if (!response.ok) {
    // Best-effort: GlobalExceptionHandler always sends JSON, but a proxy or a timeout page in
    // front of it might not - a response body that isn't JSON must not crash the error path too.
    const problem = await response.json().catch(() => null);
    throw new BackendError(
      response.status,
      `backend answered ${response.status} for ${path}`,
      problem,
    );
  }
  return (await response.json()) as T;
}

/** GET for the open data: counted against the visitor, not this server, by the API's rate limit
 * (visitor.ts). Sends no token - see authHeaders below. */
async function publicGet<T>(path: string): Promise<T> {
  return backendGet<T>(path, await visitorHeaders());
}

/** `Authorization: Bearer <token>` - only the watchlist needs one. The CDSCO and Jan Aushadhi data
 * is open to anyone (ADR 0024), so those calls send no token at all: Spring rejects an expired token
 * even on an open endpoint, and a reader whose token ran out mid-page should still see the data. */
function authHeaders(accessToken: string): HeadersInit {
  return { authorization: `Bearer ${accessToken}` };
}

// --- response shapes, mirroring the Spring records they come from -----------------------------

/** AlertService.ReportedMedicine */
export type ReportedMedicine = {
  productName: string;
  findings: number;
};

/** AlertService.LatestAlerts (GET /api/v1/alerts/latest) */
export type LatestAlerts = {
  alertMonth: string | null; // "2026-09"; null before any data is loaded
  findings: number;
  reportingLabs: number;
  companies: number;
  mostReportedMedicines: ReportedMedicine[];
  note: string; // the backend's own caveat: more findings usually means more testing
  disclaimer: string;
};

export function getLatestAlerts(): Promise<LatestAlerts> {
  return publicGet<LatestAlerts>("/api/v1/alerts/latest");
}

/** Finding.java. `manufacturerName` is null exactly when `spurious` is true (enforced server-side) -
 * render `nameOnPack`, never a manufacturer, for a spurious row. */
export type Finding = {
  batchNumber: string;
  alertMonth: string;
  productName: string; // as CDSCO printed it - often only the generic name
  brandName: string | null; // the brand reported for this batch ("Telenova Tablets"), if any
  failureReason: string | null;
  failureCategories: string[];
  spurious: boolean;
  nameOnPack: string | null;
  manufacturerId: string | null;
  manufacturerName: string | null;
  reportedBy: string | null;
  labType: string | null;
  sourceUrl: string; // always present (CLAUDE.md §6): the Finding constructor itself guarantees it
};

/** BatchSearchResult.java (GET /api/v1/batches/search) */
export type BatchSearchResult = {
  drug: string;
  batch: string;
  outcome: "FLAGGED" | "NOT_FOUND" | "NOT_SEARCHABLE";
  findings: Finding[];
  sameBatchOtherMedicines: Finding[];
  meaning: string; // the backend's own wording for this outcome - rendered verbatim, never reworded
  disclaimer: string;
};

export function searchBatch(drug: string, batch: string): Promise<BatchSearchResult> {
  const query = new URLSearchParams({ drug, batch });
  return publicGet<BatchSearchResult>(`/api/v1/batches/search?${query}`);
}

/** DrugSummary.java */
export type DrugSummary = {
  drugId: string;
  productName: string;
  genericName: string | null;
  brandNames: string[]; // every brand its findings were reported under (often none)
  dosageForm: string | null;
  strengths: string[];
  drugClasses: string[];
  findings: number;
  firstAlertMonth: string;
  lastAlertMonth: string;
};

/** DrugService.DrugPage (GET /api/v1/drugs/{id}) */
export type DrugPage = {
  drug: DrugSummary;
  findings: Finding[];
  meaning: string;
  disclaimer: string;
};

/** DrugService.DrugSearchResult (GET /api/v1/drugs/search) */
export type DrugSearchResult = {
  query: string;
  matches: DrugSummary[];
  note: string; // same-medicine-different-spelling caveat - rendered verbatim, never reworded
  disclaimer: string;
};

export function getDrug(id: string): Promise<DrugPage> {
  return publicGet<DrugPage>(`/api/v1/drugs/${encodeURIComponent(id)}`);
}

export function searchDrugs(q: string, limit = 20): Promise<DrugSearchResult> {
  const query = new URLSearchParams({ q, limit: String(limit) });
  return publicGet<DrugSearchResult>(`/api/v1/drugs/search?${query}`);
}

// --- Jan Aushadhi prices (ADR 0023) ------------------------------------------------------------

/** JanAushadhiPrice.java: one Jan Aushadhi product and its MRP, as PMBI lists it. */
export type JanAushadhiPrice = {
  code: string; // PMBI's own product code
  productName: string;
  group: string | null; // PMBI's therapeutic group
  packSize: string | null; // the pack the MRP is for: "10's", "100 ml"
  mrp: number; // rupees for one pack; never 0 (an unpublished price has no row)
  snapshotMonth: string;
};

/** PriceService.DrugPrices (GET /api/v1/prices/drugs/{id}) */
export type DrugPrices = {
  drugId: string;
  matches: JanAushadhiPrice[];
  snapshotMonth: string | null;
  note: string; // exact-match rule and "no match is not no generic" - rendered verbatim
  source: string; // PMBI credit - rendered verbatim
  sourceUrl: string;
  disclaimer: string; // "ask a doctor or pharmacist" - rendered verbatim
};

/** PriceService.PriceSearchResult (GET /api/v1/prices/compare) */
export type PriceSearchResult = {
  query: string;
  matches: JanAushadhiPrice[];
  snapshotMonth: string | null;
  note: string;
  source: string;
  sourceUrl: string;
  disclaimer: string;
};

export function getDrugPrices(drugId: string): Promise<DrugPrices> {
  return publicGet<DrugPrices>(`/api/v1/prices/drugs/${encodeURIComponent(drugId)}`);
}

export function comparePrices(salt: string, limit = 20): Promise<PriceSearchResult> {
  const query = new URLSearchParams({ salt, limit: String(limit) });
  return publicGet<PriceSearchResult>(`/api/v1/prices/compare?${query}`);
}

/** ManufacturerService.Manufacturer */
export type Manufacturer = {
  manufacturerId: string;
  name: string;
  state: string | null;
  firstAlertMonth: string;
  lastAlertMonth: string;
  reportedBatches: number;
  alertMonths: number;
  distinctMedicines: number;
};

/** ManufacturerService.ReportedMedicine - a different shape from AlertService's, despite the name. */
export type ManufacturerMedicine = {
  drugId: string;
  productName: string;
  reportedBatches: number;
  lastAlertMonth: string;
};

/** ManufacturerService.ManufacturerPage (GET /api/v1/manufacturers/{id}) */
export type ManufacturerPage = {
  manufacturer: Manufacturer;
  medicines: ManufacturerMedicine[];
  meaning: string;
  disclaimer: string;
};

export function getManufacturer(id: string): Promise<ManufacturerPage> {
  return publicGet<ManufacturerPage>(`/api/v1/manufacturers/${encodeURIComponent(id)}`);
}

/** ManufacturerService.ManufacturerSearchResult (GET /api/v1/manufacturers/search) */
export type ManufacturerSearchResult = {
  query: string;
  matches: Manufacturer[];
  note: string;
  meaning: string;
  disclaimer: string;
};

export function searchManufacturers(q: string, limit = 20): Promise<ManufacturerSearchResult> {
  const query = new URLSearchParams({ q, limit: String(limit) });
  return publicGet<ManufacturerSearchResult>(`/api/v1/manufacturers/search?${query}`);
}

/** RiskService.RiskResult (GET /api/v1/manufacturers/{id}/risk).
 *
 * `available` is false for TWO distinct reasons: no reporting history at all ("not scoreable"),
 * or the scoring service not answering right now. `temporarilyUnavailable` tells them apart: it is
 * true only for the second, which on Render's free plan almost always means the service is asleep
 * and waking - so the page keeps asking (RiskScoreLive). Both still render `meaning` alone, with
 * no numeric score. */
export type RiskResult = {
  manufacturerId: string;
  name: string;
  available: boolean;
  temporarilyUnavailable: boolean;
  score: number | null;
  featuresAsOfMonth: string | null;
  modelHasSeenThisCompany: boolean | null;
  explanation: string[]; // plain-English SHAP sentences, already in CLAUDE.md §6's approved wording
  accuracyNote: string | null;
  meaning: string; // CLAUDE.md §6: "say so wherever it is shown" - rendered with the score, always
  disclaimer: string;
};

export function getRiskScore(manufacturerId: string): Promise<RiskResult> {
  return publicGet<RiskResult>(`/api/v1/manufacturers/${encodeURIComponent(manufacturerId)}/risk`);
}

// --- auth (step 4) --------------------------------------------------------------------------
// POST calls, not cached, not retried: a retried login/refresh could double-submit a single-use
// refresh token, and AuthService.refresh() treats a repeat as theft and revokes every session.

export async function backendPost<T>(
  path: string,
  body: unknown,
  extraHeaders: HeadersInit = {},
  timeoutMs: number = TIMEOUT_MS,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${backendUrl()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...extraHeaders },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new BackendError(null, `backend unreachable for ${path}: ${String(error)}`);
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new BackendError(
      response.status,
      `backend answered ${response.status} for ${path}`,
      problem,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** AuthService.Tokens */
export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  emailVerified: boolean;
};

// Always 202/204 regardless of outcome (AuthController's anti-enumeration design) - there is
// nothing in the response worth typing beyond "it didn't throw".
export function registerAccount(email: string, password: string): Promise<void> {
  return backendPost<void>("/api/v1/auth/register", { email, password });
}

export function loginAccount(email: string, password: string): Promise<AuthTokens> {
  return backendPost<AuthTokens>("/api/v1/auth/login", { email, password });
}

/** "Continue with Google" (ADR 0025): Google's one-time code plus this sign-in's PKCE verifier
 * and nonce. The API checks Google's signed token and answers like a password login. */
export function loginWithGoogle(
  code: string,
  codeVerifier: string,
  nonce: string,
): Promise<AuthTokens> {
  return backendPost<AuthTokens>(
    "/api/v1/auth/google",
    { code, codeVerifier, nonce },
    {},
    GOOGLE_SIGN_IN_TIMEOUT_MS,
  );
}

export function refreshSession(refreshToken: string): Promise<AuthTokens> {
  return backendPost<AuthTokens>("/api/v1/auth/refresh", { refreshToken });
}

export function logoutSession(refreshToken: string): Promise<void> {
  return backendPost<void>("/api/v1/auth/logout", { refreshToken });
}

export function verifyEmailToken(token: string): Promise<void> {
  return backendPost<void>("/api/v1/auth/verify", { token });
}

// --- watchlist (step 5) ----------------------------------------------------------------------
// Like every data call above, these need a Bearer token, which comes from the httpOnly cookie via
// session.ts, never from the browser.

export async function backendDelete(path: string, accessToken: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${backendUrl()}${path}`, {
      method: "DELETE",
      headers: authHeaders(accessToken),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new BackendError(null, `backend unreachable for ${path}: ${String(error)}`);
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new BackendError(
      response.status,
      `backend answered ${response.status} for ${path}`,
      problem,
    );
  }
}

/** WatchlistService.Watch */
export type Watch = {
  id: number;
  term: string;
  notifiedFromAfter: string;
  createdAt: string;
};

/** WatchlistController.list's shape */
export type WatchlistResult = {
  watches: Watch[];
  note: string;
};

export function getWatchlist(accessToken: string): Promise<WatchlistResult> {
  return backendGet<WatchlistResult>("/api/v1/watchlist", authHeaders(accessToken));
}

export function addWatch(term: string, accessToken: string): Promise<Watch> {
  return backendPost<Watch>("/api/v1/watchlist", { term }, authHeaders(accessToken));
}

export function removeWatch(id: number, accessToken: string): Promise<void> {
  return backendDelete(`/api/v1/watchlist/${id}`, accessToken);
}

/** WatchlistService.Notification */
export type WatchNotification = {
  term: string;
  alertMonth: string;
  findingsMatched: number;
  sentAt: string;
};

/** WatchlistController.notifications's shape */
export type NotificationHistory = {
  notifications: WatchNotification[];
  note: string;
};

export function getNotificationHistory(accessToken: string): Promise<NotificationHistory> {
  return backendGet<NotificationHistory>(
    "/api/v1/watchlist/notifications",
    authHeaders(accessToken),
  );
}

// --- dashboards (step 6) ---------------------------------------------------------------------
// No account needed (ADR 0024): the data is open to anyone. The backend still mints a guest token
// only for an allowlisted dashboard, and rate-limits the call.

/** DashboardController.available()'s shape. Keys only - the Superset UUIDs stay out of this
 * response on purpose (GuestTokenTest.the_published_list_carries_keys_and_never_uuids). */
export type DashboardList = {
  dashboards: string[];
};

export function getDashboardKeys(): Promise<DashboardList> {
  return publicGet<DashboardList>("/api/v1/dashboards");
}

/** GuestTokenService.GuestToken. `dashboardId` is Superset's own UUID for this dashboard - see
 * ADR 0020's amendment for why this one response carries it when the published list never does. */
export type GuestToken = {
  dashboard: string;
  dashboardId: string;
  token: string;
  expiresInSeconds: number;
};

export async function mintGuestToken(key: string): Promise<GuestToken> {
  return backendPost<GuestToken>(
    `/api/v1/dashboards/${encodeURIComponent(key)}/guest-token`,
    {},
    await visitorHeaders(),
  );
}
