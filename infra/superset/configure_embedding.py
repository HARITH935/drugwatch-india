"""Set up Superset for embedding: the guest role, the token-issuing account, and the allowlist.

Phase 9 step 7. Three separate things, each built from nothing rather than by granting a bundle -
the same approach as Phase 6's Public role, and for the same reason: a role assembled from a
built-in template carries permissions nobody chose.

1. **The `EmbeddedViewer` role**, which a guest token carries: read a dashboard, run its charts'
   queries, use its filters - nothing else. Until ADR 0022 this was copied from the anonymous
   Public role. Public is now empty (configure_public_role.py), so the list lives here, and a
   guest token - which only a signed-in reader with a confirmed email can obtain from the API - is
   the one way to see a dashboard.

2. **The `GuestTokenIssuer` role**: `can_grant_guest_token`, plus `can_read on SecurityRestApi` -
   the CSRF token that minting (a POST) needs. It can mint a token and do nothing else - not read a
   dashboard, not run a query, not see a dataset.

3. **The service account** the API logs in as, holding only that one role. If its password leaks,
   what leaks is the ability to mint tokens for allowlisted dashboards: bad, and far short of an
   admin session.

It also marks the allowlisted dashboards as embeddable and prints their embedded UUIDs, which are
what the API's allowlist maps to.

Idempotent: roles are set to exactly these permissions on every run, so anything added by hand in
the UI is removed again.

Run from the repo root, with the stack up. The -e flags matter: this reads the service account's
credentials from the environment, and `docker compose exec` passes the host's only when named:
    set -a && . ./.env && set +a && \
        docker compose exec -T -e SUPERSET_EMBED_USERNAME -e SUPERSET_EMBED_PASSWORD \
        superset python - < infra/superset/configure_embedding.py
"""

import os

from superset.app import create_app

GUEST_ROLE = "EmbeddedViewer"
ISSUER_ROLE = "GuestTokenIssuer"

# What an embedded dashboard needs, justified line by line (moved here unchanged from Phase 6's
# Public role, ADR 0022). Built from nothing rather than PUBLIC_ROLE_LIKE = "Gamma", which on this
# build would grant can_write on Chart/Dashboard and user registration.
VIEWER_PERMISSIONS = [
    # the dashboard itself, its charts, and the datasets behind them
    ("can_read", "Dashboard"),
    ("can_read", "Chart"),
    ("can_read", "Dataset"),
    ("can_dashboard", "Superset"),
    # Running a chart's query needs no permission of its own: /api/v1/chart/data is guarded by
    # `can_read on Chart` above.
    ("can_fetch_datasource_metadata", "Superset"),
    # the chrome: menus, translations, themes, and the CSRF token every POST needs
    ("can_get", "MenuApi"),
    ("can_read", "SecurityRestApi"),
    ("can_read", "Theme"),
    ("can_language_pack", "Superset"),
    ("can_log", "Superset"),
    # The embedded app's bootstrap calls GET /api/v1/me/roles/ before rendering anything; without
    # this the embed fails with "Something went wrong with embedded authentication" (Phase 11).
    ("can_read", "CurrentUserRestApi"),
    # reading back the filter state and permalinks created below
    ("can_read", "DashboardFilterStateRestApi"),
    ("can_read", "DashboardPermalinkRestApi"),
]

# The narrow write exceptions. Filter selections are stored server-side under a key, so changing
# a filter is a write - of transient state keyed to this viewer, never a chart or the data.
INTERACTION_PERMISSIONS = [
    ("can_write", "DashboardFilterStateRestApi"),
    ("can_write", "DashboardPermalinkRestApi"),
]

# Never granted to a guest: can_write on Chart/Dashboard, can_sqllab, can_explore, can_csv /
# can_export (bulk download of the archive), user registration, can_grant_guest_token.

GOLD_DATASET_PREFIXES = ("mart_", "dim_", "fact_")

# The dashboards an embedded page may ask for. Anything not named here cannot be embedded, so a
# dashboard added later is private until somebody lists it on purpose.
ALLOWED_DASHBOARD_SLUGS = (
    "manufacturer-reporting",
    "states",
    "drug-classes",
    "spurious-reports",
)

# What the issuing account needs: minting a token, and the CSRF token every POST needs.
#
# The second was invisible until ADR 0022 emptied the Public role. Flask-AppBuilder lets EVERY
# user - logged in or not - do whatever the Public role may, so this account had been fetching its
# CSRF token on Public's `can_read on SecurityRestApi`. With Public empty, the API's guest-token
# call failed at the CSRF step. Granted here explicitly now; on SecurityRestApi that permission
# covers only GET /api/v1/security/csrf_token/.
#
# On `SecurityRestApi`, not `Superset`: the first version of this script guessed the latter and the
# run stopped with "does not exist in this build" rather than silently granting nothing. Found by
# asking Superset's own permission tables - the same habit as Phase 6, where an invented
# `can_read on ChartDataRestApi` was reported as NOT FOUND instead of being skipped.
ISSUER_PERMISSIONS = [
    ("can_grant_guest_token", "SecurityRestApi"),
    ("can_read", "SecurityRestApi"),
]


def main() -> None:
    app = create_app()
    with app.app_context():
        from superset import security_manager
        from superset.extensions import db

        session = db.session

        # --- 1. the guest role, exactly the list above ---------------------------------------
        from superset.connectors.sqla.models import SqlaTable

        wanted, missing = [], []
        for permission, view in VIEWER_PERMISSIONS + INTERACTION_PERMISSIONS:
            found = security_manager.find_permission_view_menu(permission, view)
            (wanted if found else missing).append(found or f"{permission} on {view}")
        if missing:
            # Stop rather than build a role that half-works: a guest missing one of these sees
            # Superset's generic "something went wrong", which says nothing about why.
            raise SystemExit(f"not in this Superset build (check the names): {missing}")

        # Datasource access, one grant per gold dataset: this decides WHICH data a guest may
        # query. Per dataset rather than "all datasource access", so a dataset added later stays
        # invisible until this is re-run. Superset's dataset and chart list APIs also filter on
        # these grants, which is why a new dataset is invisible even to an admin until it runs.
        for dataset in session.query(SqlaTable).all():
            if dataset.table_name.startswith(GOLD_DATASET_PREFIXES):
                found = security_manager.find_permission_view_menu(
                    "datasource_access", dataset.get_perm()
                )
                if found is not None:
                    wanted.append(found)

        guest = security_manager.find_role(GUEST_ROLE) or security_manager.add_role(GUEST_ROLE)
        guest.permissions = wanted  # set, not append: anything granted by hand is removed
        session.commit()
        print(f"{GUEST_ROLE}: {len(guest.permissions)} permission(s)")

        # --- 2. the issuer role, exactly one permission -------------------------------------
        issuer = security_manager.find_role(ISSUER_ROLE) or security_manager.add_role(ISSUER_ROLE)
        granted = []
        for permission, view in ISSUER_PERMISSIONS:
            found = security_manager.find_permission_view_menu(permission, view)
            if found is None:
                raise SystemExit(
                    f"{permission} on {view} does not exist in this build. Is EMBEDDED_SUPERSET"
                    " enabled in superset_config.py? can_grant_guest_token only appears once the"
                    " feature flag is on."
                )
            granted.append(found)
        # Set, not append: the role holds these and nothing else, on every run.
        issuer.permissions = granted
        session.commit()
        print(f"{ISSUER_ROLE}: {[str(p) for p in issuer.permissions]}")

        # --- 3. the service account ---------------------------------------------------------
        username = os.environ["SUPERSET_EMBED_USERNAME"]
        password = os.environ["SUPERSET_EMBED_PASSWORD"]
        account = security_manager.find_user(username=username)
        if account is None:
            account = security_manager.add_user(
                username=username,
                first_name="Embed",
                last_name="Service",
                email=f"{username}@drugwatch.local",
                role=issuer,
                password=password,
            )
            print(f"created the service account {username}")
        else:
            # Roles set rather than added: an account that picked up Admin by hand loses it here.
            account.roles = [issuer]
            security_manager.reset_password(account.id, password)
            print(f"updated the service account {username}")
        session.commit()
        print(f"  roles: {[role.name for role in account.roles]}")

        # --- 4. the allowlist ---------------------------------------------------------------
        from superset.models.dashboard import Dashboard

        print("\nembeddable dashboards:")
        for slug in ALLOWED_DASHBOARD_SLUGS:
            dashboard = session.query(Dashboard).filter_by(slug=slug).one_or_none()
            if dashboard is None:
                print(f"  {slug:24s} NOT FOUND - build it first")
                continue
            embedded = dashboard.embedded
            if not embedded:
                from superset.daos.dashboard import EmbeddedDashboardDAO

                # No row-level security rules: these dashboards are public CDSCO data, and every
                # viewer sees the same thing. An RLS rule here would imply a per-viewer slice of
                # the archive, which does not exist.
                EmbeddedDashboardDAO.upsert(dashboard, [])
                session.commit()
                dashboard = session.query(Dashboard).filter_by(slug=slug).one()
                embedded = dashboard.embedded
            print(f"  {slug:24s} {embedded[0].uuid}")

        print("\nThese UUIDs are what the API's allowlist maps to (drugwatch.superset.dashboards).")


if __name__ == "__main__":
    main()
