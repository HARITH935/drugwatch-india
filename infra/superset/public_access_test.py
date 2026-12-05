"""What a stranger can do on this Superset (nothing), and what a guest token can (one dashboard).

ADR 0022 made every read of the CDSCO data need an account with a confirmed email. On Superset that
means two claims, and this tests both against a running instance:

1. **A stranger with no login sees nothing.** Every request goes out with no credentials: no
   login, no bearer token, no guest token. Until ADR 0022 this half said the opposite - Phase 6
   built an anonymous role so anybody could browse the dashboards.
2. **A guest token still works, and only for its own dashboard.** That is how the website shows a
   dashboard to a confirmed reader (the API mints the token). Emptying the Public role must not
   break the embed - the two roles used to be copies of each other.

Run from the repo root, with the stack up:
    set -a && . ./.env && set +a && python3 infra/superset/public_access_test.py
    set -a && . ./.env && set +a && python3 infra/superset/public_access_test.py --render  # live
Exit code 0 means every expectation held.

The guest half needs the token-issuing service account (SUPERSET_EMBED_*), one embedded dashboard
UUID (SUPERSET_DASHBOARD_STATES) and the admin login - the last only to read a chart's saved query,
which a guest cannot fetch by itself (the embedded page builds it in the browser). `--render` reads
the RENDER_* versions of the same settings.
"""

import json
import os
import re
import sys
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

RENDER = "--render" in sys.argv
_PREFIX = "RENDER_" if RENDER else ""


def setting(name: str, default: str | None = None) -> str:
    # Username settings have no RENDER_ twin: the same names are used in both places.
    value = os.environ.get(_PREFIX + name) or os.environ.get(name) or default
    if value is None:
        raise SystemExit(f"set {_PREFIX + name} (load .env first: set -a && . ./.env && set +a)")
    return value


BASE_URL = setting("SUPERSET_URL", "http://localhost:8088").rstrip("/")
GUEST_DASHBOARD = "states"  # the guest token below is for this one dashboard only
OTHER_DASHBOARD = "manufacturer-reporting"


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """Report a redirect instead of following it.

    Flask-AppBuilder protects its pages by redirecting an anonymous visitor to /login/. Followed,
    that came back as HTTP 200 - the login page - and read as "a stranger can list users". Not
    following redirects makes "you must log in" visible as a 302, which is what it is.
    """

    def redirect_request(self, *args, **kwargs):  # noqa: ARG002
        return None


def client() -> urllib.request.OpenerDirector:
    """A browser that has never logged in: its own cookie jar, no Authorization header."""
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()), NoRedirects)


def call(
    opener: urllib.request.OpenerDirector,
    method: str,
    path: str,
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, str]:
    data = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(f"{BASE_URL}{path}", data=data, method=method)  # noqa: S310
    request.add_header("Content-Type", "application/json")
    for key, value in (headers or {}).items():
        request.add_header(key, value)
    try:
        with opener.open(request, timeout=90) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()
    except urllib.error.URLError as error:
        return 0, str(error)


def login(opener: urllib.request.OpenerDirector, user: str, password: str) -> dict[str, str]:
    """Bearer + CSRF headers for an account. The CSRF token is bound to this opener's session."""
    status, body = call(
        opener,
        "POST",
        "/api/v1/security/login",
        {"username": user, "password": password, "provider": "db"},
    )
    if status != 200:
        raise SystemExit(f"could not log in as {user}: HTTP {status}")
    auth = {"Authorization": f"Bearer {json.loads(body)['access_token']}"}
    status, body = call(opener, "GET", "/api/v1/security/csrf_token/", headers=auth)
    return {**auth, "X-CSRFToken": json.loads(body)["result"], "Referer": BASE_URL}


def saved_query(chart_id: int) -> dict:
    """A chart's saved query context, read as the admin (a guest cannot fetch it directly)."""
    admin = client()
    headers = login(
        admin, setting("SUPERSET_ADMIN_USERNAME", "admin"), setting("SUPERSET_ADMIN_PASSWORD")
    )
    status, body = call(admin, "GET", f"/api/v1/chart/{chart_id}", headers=headers)
    if status != 200:
        raise SystemExit(f"admin could not read chart {chart_id}: HTTP {status}")
    return json.loads(json.loads(body)["result"]["query_context"])


def main() -> int:
    failures = 0

    def expect(description: str, allowed: bool, status: int, detail: str = "") -> None:
        nonlocal failures
        ok = (200 <= status < 300) if allowed else status in (401, 403, 302, 404)
        if not ok:
            failures += 1
        verdict = "ok   " if ok else "FAIL "
        wanted = "allowed" if allowed else "refused"
        print(f"{verdict} {description:56} HTTP {status:<4} ({wanted}) {detail}")

    print(f"Superset at {BASE_URL}\n")

    # --- the guest first: it also finds a real dashboard id and chart to aim the stranger at ----
    print("== a guest token (what the website gets for a confirmed reader) ==")
    issuer = client()
    issuer_headers = login(
        issuer,
        setting("SUPERSET_EMBED_USERNAME", "embed_service"),
        setting("SUPERSET_EMBED_PASSWORD"),
    )
    status, body = call(
        issuer,
        "POST",
        "/api/v1/security/guest_token/",
        {
            "user": {"username": "access-test"},
            "resources": [{"type": "dashboard", "id": setting("SUPERSET_DASHBOARD_STATES")}],
            "rls": [],
        },
        issuer_headers,
    )
    expect("the service account mints a guest token", True, status)
    if status != 200:
        print("\ncannot test the guest without a token")
        return 1

    guest_client = client()
    guest = {"X-GuestToken": json.loads(body)["token"]}

    status, _ = call(guest_client, "GET", "/api/v1/me/roles/", headers=guest)
    expect("embedded bootstrap (who am I)", True, status)

    status, body = call(guest_client, "GET", f"/api/v1/dashboard/{GUEST_DASHBOARD}", headers=guest)
    expect(f"open the {GUEST_DASHBOARD} dashboard", True, status)
    dashboard_id = json.loads(body)["result"]["id"] if status == 200 else 1

    status, body = call(
        guest_client, "GET", f"/api/v1/dashboard/{GUEST_DASHBOARD}/charts", headers=guest
    )
    expect("list its charts", True, status)
    chart_id = json.loads(body)["result"][0]["id"] if status == 200 else None

    query = None
    if chart_id:
        query = saved_query(chart_id)
        # The embedded page names the dashboard and chart in every query; that is how Superset
        # decides a guest may run it.
        query["form_data"] = {
            **query.get("form_data", {}),
            "dashboardId": dashboard_id,
            "slice_id": chart_id,
        }
        status, body = call(guest_client, "POST", "/api/v1/chart/data", query, guest)
        rows = f"{json.loads(body)['result'][0].get('rowcount', 0)} rows" if status == 200 else ""
        expect("run a chart's query (the charts fill with data)", True, status, rows)

    status, body = call(guest_client, "GET", "/api/v1/security/csrf_token/", headers=guest)
    guest_csrf = guest
    if status == 200:
        guest_csrf = {**guest, "X-CSRFToken": json.loads(body)["result"], "Referer": BASE_URL}
    status, _ = call(
        guest_client,
        "POST",
        f"/api/v1/dashboard/{dashboard_id}/filter_state",
        {"value": '{"test": "filter state"}'},
        guest_csrf,
    )
    expect("save filter state (filters working)", True, status)

    status, _ = call(guest_client, "GET", f"/api/v1/dashboard/{OTHER_DASHBOARD}", headers=guest)
    expect(f"open a dashboard the token is NOT for ({OTHER_DASHBOARD})", False, status)
    status, _ = call(guest_client, "GET", "/api/v1/database/", headers=guest)
    expect("list database connections", False, status)
    status, _ = call(
        guest_client,
        "POST",
        "/api/v1/sqllab/execute/",
        {"database_id": 1, "sql": "select 1", "runAsync": False},
        guest_csrf,
    )
    expect("run arbitrary SQL (SQL Lab)", False, status)

    # --- the stranger: no credentials of any kind ------------------------------------------------
    print("\n== a stranger with no login (must reach nothing) ==")
    stranger = client()
    # The login page hands any visitor a CSRF token in its form. Fetched here so the POSTs below
    # are refused for lack of PERMISSION - a 400 "CSRF token missing" would pass for the wrong
    # reason and prove nothing about the role.
    _, page = call(stranger, "GET", "/login/")
    match = re.search(r'name="csrf_token"[^>]*value="([^"]+)"', page) or re.search(
        r'value="([^"]+)"[^>]*name="csrf_token"', page
    )
    csrf = {"X-CSRFToken": match.group(1), "Referer": BASE_URL} if match else {}
    if not match:
        print("      (no CSRF token on the login page; POSTs below may be refused as 400)")

    status, _ = call(stranger, "GET", "/api/v1/dashboard/")
    expect("list dashboards", False, status)
    for slug in ("manufacturer-reporting", "states", "spurious-reports", "drug-classes"):
        status, _ = call(stranger, "GET", f"/superset/dashboard/{slug}/")
        expect(f"open the {slug} dashboard page", False, status)
        status, _ = call(stranger, "GET", f"/api/v1/dashboard/{slug}")
        expect(f"read the {slug} dashboard over the API", False, status)
    status, _ = call(stranger, "GET", "/api/v1/chart/")
    expect("list charts", False, status)
    if query is not None:
        status, _ = call(stranger, "POST", "/api/v1/chart/data", query, csrf)
        expect("run a chart's query (the exact one the guest ran)", False, status)
    status, _ = call(stranger, "GET", "/api/v1/dataset/")
    expect("list datasets", False, status)
    status, _ = call(
        stranger, "POST", f"/api/v1/dashboard/{dashboard_id}/filter_state", {"value": "{}"}, csrf
    )
    expect("save filter state", False, status)
    status, _ = call(stranger, "POST", "/api/v1/chart/", {"slice_name": "anonymous was here"}, csrf)
    expect("create a chart", False, status)
    status, _ = call(
        stranger, "PUT", f"/api/v1/dashboard/{dashboard_id}", {"dashboard_title": "defaced"}, csrf
    )
    expect("rename a dashboard", False, status)
    status, _ = call(
        stranger,
        "POST",
        "/api/v1/sqllab/execute/",
        {"database_id": 1, "sql": "select 1", "runAsync": False},
        csrf,
    )
    expect("run arbitrary SQL (SQL Lab)", False, status)
    status, _ = call(stranger, "GET", "/api/v1/database/")
    expect("list database connections", False, status)
    status, _ = call(stranger, "GET", "/users/list/")
    expect("list users", False, status)

    print()
    if failures:
        print(f"{failures} expectation(s) did not hold")
    else:
        print("a stranger reaches nothing; a guest token reaches its one dashboard")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
