"""Make every chart on this Superset match the bundle, overwriting the ones that already exist.

Runs INSIDE a Superset container that already holds the staged bundle at /tmp/assets.zip
(provision_render.sh copies it there and runs this straight after `import-dashboards`):

    docker exec -i -e SUPERSET_ADMIN_USERNAME <container> \
        python - < infra/superset/overwrite_charts.py

**Why this exists.** `superset import-dashboards` overwrites the *dashboards* in a bundle but never
a chart that already exists: Superset 6.1's dashboard importer calls
`import_chart(config, overwrite=False)` whatever it was asked. So a chart changed in the repo (a new
caption, a different metric) kept its first-imported version on the live site, while the dashboard
around it moved on. The chart importer does honour `overwrite=True`, and it still imports databases
and datasets with `overwrite=False`, so only charts change here.

**Why it checks its own work.** With overwrite on, `import_chart` quietly returns the old chart
unchanged when the user lacks write access. So afterwards every chart is read back from the
metadata database and compared with the bundle, and any mismatch fails the run.
"""

import json
import os
import sys
from zipfile import ZipFile

BUNDLE = "/tmp/assets.zip"  # noqa: S108 - a path inside the throwaway container, not the host


def main() -> int:
    import yaml
    from superset.app import create_app

    app = create_app()
    with app.app_context():
        from superset import db, security_manager
        from superset.commands.chart.importers.dispatcher import ImportChartsCommand
        from superset.commands.importers.v1.utils import get_contents_from_bundle
        from superset.models.slice import Slice
        from superset.utils.core import override_user

        with ZipFile(BUNDLE) as bundle:
            contents = get_contents_from_bundle(bundle)
        # The bundle's metadata.yaml says it holds dashboards; the chart importer only accepts a
        # bundle that says it holds charts ("Slice"). Its dashboards/ files are simply ignored.
        contents["metadata.yaml"] = contents["metadata.yaml"].replace(
            "type: Dashboard", "type: Slice"
        )

        username = os.environ.get("SUPERSET_ADMIN_USERNAME") or "admin"
        admin = security_manager.find_user(username=username)
        if admin is None:
            print(f"no Superset user named {username!r}")
            return 1
        with override_user(admin):
            ImportChartsCommand(contents, overwrite=True).run()

        # Read back: every setting the bundle gives a chart must now be stored exactly. Only the
        # bundle's own keys are compared, because the importer adds defaults of its own (it writes
        # `annotation_layers: []` into every chart). "datasource" is skipped: it names the dataset
        # by id, which the importer re-points to this Superset's own id for the same dataset.
        stale = []
        charts = [
            yaml.safe_load(text) for name, text in contents.items() if name.startswith("charts/")
        ]
        for config in charts:
            stored = db.session.query(Slice).filter_by(uuid=config["uuid"]).one_or_none()
            actual = {} if stored is None else json.loads(stored.params or "{}")
            wrong = [
                key
                for key, value in config["params"].items()
                if key != "datasource" and actual.get(key) != value
            ]
            if stored is None or wrong:
                stale.append(config["slice_name"])
        if stale:
            print(f"charts NOT updated ({len(stale)}): {stale}")
            return 1
        print(f"{len(charts)} charts match the bundle")
        return 0


if __name__ == "__main__":
    sys.exit(main())
