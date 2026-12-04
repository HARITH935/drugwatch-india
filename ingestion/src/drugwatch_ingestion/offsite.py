"""Off-site copy of raw/ in a private Hugging Face dataset repo (Phase 12 step 8b, ADR 0021).

raw/ is the one thing in this project that cannot be rebuilt: every later layer is reprocessed
from it (CLAUDE.md §5), while CDSCO can take a PDF down at any time. It lives only in this Mac's
RustFS, so one dead disk would lose it. This keeps a second copy somewhere else.

    push    upload every raw/ object the repo does not have yet, as one commit
    verify  download the whole repo into an empty folder and check it the way `inventory` checks
            raw/ - every file has its sidecar, and its bytes hash to the SHA-256 in its name and
            sidecar - then compare its file list with raw/. This is the restore test.

Incremental by path alone. That is safe only because raw/ is never modified and every data file
is named after its own SHA-256, so a path that already exists cannot hold different bytes.

The repo must be private: CDSCO data is not published anywhere until permission is recorded
(CLAUDE.md §7), so `push` refuses to upload to a public repo.

Run (from ingestion/, RustFS up, HF_BACKUP_TOKEN and HF_BACKUP_REPO in .env):
    uv run --env-file ../.env python -m drugwatch_ingestion.offsite push
    uv run --env-file ../.env python -m drugwatch_ingestion.offsite verify
"""

import argparse
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

from huggingface_hub import HfApi, snapshot_download

from drugwatch_ingestion.store import META_SUFFIX, RawStore

REPO_TYPE = "dataset"


def raw_keys(s3: Any, bucket: str) -> set[str]:
    """Every key in the bucket (a listing returns at most 1,000 keys, so follow the pages)."""
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket=bucket)
    return {obj["Key"] for page in pages for obj in page.get("Contents", [])}


def check_folder(root: Path) -> tuple[set[str], list[str]]:
    """(files found, problems) for a downloaded copy. Same checks as inventory, on local files."""
    files = {
        path.relative_to(root).as_posix()
        for path in root.rglob("*")
        # Skip .gitattributes and the .cache/ folder the download tool writes; neither is raw/.
        if path.is_file() and not any(part.startswith(".") for part in path.relative_to(root).parts)
    }
    sidecars = {name for name in files if name.endswith(META_SUFFIX)}
    data = files - sidecars
    problems = [
        f"{key}: no sidecar"
        for key in sorted(data - {sidecar.removesuffix(META_SUFFIX) for sidecar in sidecars})
    ]
    for sidecar in sorted(sidecars):
        key = sidecar.removesuffix(META_SUFFIX)
        if key not in data:
            problems.append(f"{sidecar}: its file is missing")
            continue
        meta = json.loads((root / sidecar).read_text())
        digest = hashlib.sha256()
        with (root / key).open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        name_hash = key.rsplit("/", 1)[-1].split(".", 1)[0]
        if digest.hexdigest() != meta["sha256"] or name_hash != meta["sha256"]:
            problems.append(f"{key}: bytes do not match their SHA-256")
        if (root / key).stat().st_size != meta["size_bytes"]:
            problems.append(f"{key}: size differs from its sidecar")
    return files, problems


def push(store: RawStore, api: HfApi, repo: str) -> None:
    api.create_repo(repo, repo_type=REPO_TYPE, private=True, exist_ok=True)
    if not api.repo_info(repo, repo_type=REPO_TYPE).private:
        sys.exit(f"{repo} is public - refusing to upload CDSCO data to it (CLAUDE.md §7)")

    keys = raw_keys(store.s3, store.bucket)
    missing = sorted(keys - set(api.list_repo_files(repo, repo_type=REPO_TYPE)))
    print(
        f"raw/: {len(keys)} objects, {len(keys) - len(missing)} already off-site, "
        f"{len(missing)} to upload"
    )
    if not missing:
        return
    with tempfile.TemporaryDirectory() as folder:
        for key in missing:
            path = Path(folder, key)
            path.parent.mkdir(parents=True, exist_ok=True)
            store.s3.download_file(store.bucket, key, str(path))
        # One commit for the whole batch: an interrupted push leaves the repo as it was.
        api.upload_folder(
            folder_path=folder,
            repo_id=repo,
            repo_type=REPO_TYPE,
            commit_message=f"raw/: add {len(missing)} object(s)",
        )
    print(f"uploaded {len(missing)} object(s) to {repo}")


def verify(store: RawStore, token: str, repo: str) -> list[str]:
    with tempfile.TemporaryDirectory() as folder:
        snapshot_download(repo, repo_type=REPO_TYPE, local_dir=folder, token=token)
        files, problems = check_folder(Path(folder))
    keys = raw_keys(store.s3, store.bucket)
    problems += [f"{key}: in raw/ but not off-site" for key in sorted(keys - files)]
    print(f"off-site copy: {len(files)} objects downloaded and checked; raw/ has {len(keys)}")
    return problems


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Off-site copy of raw/ on Hugging Face.")
    parser.add_argument("command", choices=["push", "verify"])
    args = parser.parse_args(argv)

    token, repo = os.environ["HF_BACKUP_TOKEN"], os.environ["HF_BACKUP_REPO"]
    store = RawStore.from_env()
    if args.command == "push":
        push(store, HfApi(token=token), repo)
        return
    problems = verify(store, token, repo)
    if problems:
        print(f"\n{len(problems)} PROBLEM(S):")
        for problem in problems:
            print(f"  - {problem}")
        sys.exit(1)
    print("no problems found: the off-site copy is complete and every file matches its SHA-256")


if __name__ == "__main__":
    main()
