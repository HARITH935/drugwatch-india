"""check_folder is the restore test's judge, so it must catch each way a copy can be wrong."""

import hashlib
import json
from pathlib import Path

from drugwatch_ingestion.offsite import check_folder


def _store(root: Path, content: bytes) -> str:
    sha = hashlib.sha256(content).hexdigest()
    key = f"cdsco/nsq/{sha}.pdf"
    (root / "cdsco/nsq").mkdir(parents=True, exist_ok=True)
    (root / key).write_bytes(content)
    meta = {"sha256": sha, "size_bytes": len(content)}
    (root / f"{key}.meta.json").write_text(json.dumps(meta))
    return key


def test_a_good_copy_has_no_problems(tmp_path):
    key = _store(tmp_path, b"real bytes")
    (tmp_path / ".gitattributes").write_text("*.pdf filter=lfs")  # repo plumbing, not raw/

    files, problems = check_folder(tmp_path)

    assert files == {key, f"{key}.meta.json"}
    assert problems == []


def test_changed_bytes_are_caught(tmp_path):
    key = _store(tmp_path, b"real bytes")
    (tmp_path / key).write_bytes(b"real bytez")

    _, problems = check_folder(tmp_path)

    assert problems == [f"{key}: bytes do not match their SHA-256"]


def test_a_file_without_its_sidecar_is_caught(tmp_path):
    key = _store(tmp_path, b"real bytes")
    (tmp_path / f"{key}.meta.json").unlink()

    _, problems = check_folder(tmp_path)

    assert problems == [f"{key}: no sidecar"]


def test_a_sidecar_without_its_file_is_caught(tmp_path):
    key = _store(tmp_path, b"real bytes")
    (tmp_path / key).unlink()

    _, problems = check_folder(tmp_path)

    assert problems == [f"{key}.meta.json: its file is missing"]
