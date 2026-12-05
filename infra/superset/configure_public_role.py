"""Strip Superset's anonymous "Public" role to nothing: a stranger with no login sees no dashboard.

ADR 0022. Runs INSIDE the superset container, where Superset's own security manager lives:

    docker compose exec -T superset python - < infra/superset/configure_public_role.py

**History.** Phase 6 built this role, permission by permission, so anybody on the internet could
browse the four dashboards without logging in. ADR 0022 made every read of the CDSCO data need an
account with a confirmed email, and this role was one of the two places it leaked (the API was the
other). The dashboards are now seen only embedded in the website, through a guest token the API
hands out to confirmed readers; the permissions they need moved, unchanged, to the
`EmbeddedViewer` role in configure_embedding.py.

**Public is not only for strangers.** Flask-AppBuilder lets every user, logged in or not, do
whatever Public may. Emptying it showed one dependency on that: the guest-token service account
fetched its CSRF token through Public. configure_embedding.py now grants that to it directly, so
run it as well (provision_render.sh runs both).

**Why empty the role rather than delete it.** Flask-AppBuilder gives every anonymous request the
role named by AUTH_ROLE_PUBLIC ("Public" by default). A deleted role would be recreated, or the
setting would point at nothing, on some later upgrade; an empty one is a stated decision that
re-running this script restores.

Idempotent: anything granted by hand in the UI is removed again on the next run.
"""

ROLE_NAME = "Public"


def main() -> None:
    from superset.app import create_app

    app = create_app()
    with app.app_context():
        from superset import db
        from superset.extensions import security_manager as sm

        role = sm.find_role(ROLE_NAME) or sm.add_role(ROLE_NAME)
        removed = sorted(str(p) for p in role.permissions)
        role.permissions = []
        db.session.commit()

        print(f"{ROLE_NAME} role now has {len(role.permissions)} permissions")
        if removed:
            print(f"removed {len(removed)}:")
            for permission in removed:
                print(f"  {permission}")


if __name__ == "__main__":
    main()
