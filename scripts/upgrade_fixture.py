"""Generate and verify a synthetic 1.0.0 library for release CI (never user data)."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import subprocess

BASE = "a1cb3fc1d4ef7979b8edbcec4e6c988799b45c9a"
TABLES = (
    "projects", "project_details", "variants", "variant_files",
    "completeness_rules", "global_file_requirements", "file_baselines",
    "project_scan_state", "snapshot_objects", "project_versions",
    "snapshot_files", "file_revisions",
)
STAMP = "2026-01-01T00:00:00Z"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def snapshot(root):
    db = root / ".3db" / "3db.db"
    with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        # Explicit historical columns are essential: additive schema migrations may
        # introduce new columns without changing any pre-existing project metadata.
        historical_details = (
            "project_id", "category", "author", "license", "source_url", "updated_at"
        )
        rows = {}
        for table in TABLES:
            if table == "project_details":
                columns = ", ".join(historical_details)
                result = conn.execute(f"SELECT {columns} FROM project_details")
            else:
                result = conn.execute(f"SELECT * FROM {table}")
            rows[table] = [list(row) for row in sorted(result)]
    files = {path.relative_to(root).as_posix(): digest(path.read_bytes())
             for path in root.rglob("*") if path.is_file()
             and not (path.parent == db.parent and path.name.startswith("3db.db"))}
    return {"rows": rows, "files": files}


def create(root, baseline):
    # Extract the schema from the immutable 1.0.0 source, not the new schema.
    source = subprocess.check_output(
        ["git", "show", f"{BASE}:src-tauri/src/lib.rs"], text=True
    )
    schema = re.search(r'tx\.execute_batch\("(\s*CREATE TABLE IF NOT EXISTS projects .*?)"\)', source, re.S)
    assert schema and "print_entries" not in schema.group(1)
    root.mkdir(parents=True, exist_ok=False)
    project = root / "Projects" / "Fixture"
    for folder in ("Models", "Images", "Documents", "Printfiles"):
        (project / folder).mkdir(parents=True)
    model = b"solid fixture\nendsolid fixture\n"
    path = "Models/fixture.stl"
    (project / path).write_bytes(model)
    sha = digest(model)
    manifest = {"schemaVersion": 1, "projectId": "p1", "name": "Fixture", "slug": "Fixture",
                "description": "Upgrade regression fixture", "status": "testing", "tags": ["PETG"],
                "createdAt": STAMP, "updatedAt": STAMP, "archived": False,
                "variants": [{"id": "variant1", "name": "Original", "description": ""}],
                "variantFiles": [], "details": {}}
    (project / "project.json").write_text(json.dumps(manifest), encoding="utf-8")
    (root / ".3db-audit10-copy.marker").write_bytes(b"3db-audit10-isolated-copy-v1\n")
    obj = root / ".3db" / "objects" / "sha256" / sha[:2] / sha
    obj.parent.mkdir(parents=True)
    obj.write_bytes(model)

    with sqlite3.connect(root / ".3db" / "3db.db") as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.executescript(schema.group(1))
        conn.execute("INSERT INTO projects VALUES(?,?,?,?,?,?,?,?,?)",
                     ("p1","Fixture","Fixture","Upgrade regression fixture","testing",'["PETG"]',0,STAMP,STAMP))
        conn.execute("INSERT INTO project_details VALUES(?,?,?,?,?,?)",
                     ("p1","Workshop","Fixture author","MIT","",STAMP))
        conn.execute("INSERT INTO variants VALUES(?,?,?,?,?)", ("variant1","p1","Original","",STAMP))
        conn.execute("INSERT INTO variant_files VALUES(?,?,?)", ("p1","variant1",path))
        conn.execute("INSERT INTO completeness_rules VALUES(?,?,?,?,?,?,?)", ("rule1","p1","STL file","stl",1,1,0))
        conn.execute("INSERT INTO global_file_requirements VALUES(?,?)", ("stl",1))
        conn.execute("INSERT INTO file_baselines VALUES(?,?,?,?)", ("p1",path,sha,len(model)))
        conn.execute("INSERT INTO project_scan_state VALUES(?,?)", ("p1",STAMP))
        conn.execute("INSERT INTO snapshot_objects VALUES(?,?,?)", (sha,len(model),STAMP))
        conn.execute("INSERT INTO project_versions VALUES(?,?,?,?,?,?,?,?)",
                     ("v1","p1","1.0","Original snapshot",STAMP,json.dumps(manifest),1,len(model)))
        conn.execute("INSERT INTO snapshot_files VALUES(?,?,?,?)", ("v1",path,sha,len(model)))
        conn.execute("INSERT INTO file_revisions VALUES(?,?,?,?,?,?,?)",
                     ("r1","p1",path,sha,len(model),STAMP,"project_snapshot"))
    baseline.write_text(json.dumps(snapshot(root), indent=2), encoding="utf-8")
    print("Created synthetic 1.0.0 library with populated legacy tables and files.")


def verify(root, baseline, migrated):
    assert snapshot(root) == json.loads(baseline.read_text(encoding="utf-8")), "Legacy data changed"
    if migrated:
        db = root / ".3db" / "3db.db"
        with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as conn:
            assert conn.execute("SELECT COUNT(*) FROM print_entries").fetchone() == (0,)
            # The migration adds only this optional field; old metadata must remain.
            columns = {row[1] for row in conn.execute("PRAGMA table_info(project_details)")}
            assert "makerworld_url" in columns, "MakerWorld column missing after migration"
            values = conn.execute("SELECT makerworld_url FROM project_details").fetchall()
            assert values == [("",)], "Legacy project must default to unpublished"
    print("Legacy project, metadata, variants, revisions, snapshots and file hashes preserved.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("create", "verify", "verify-migrated"))
    parser.add_argument("root", type=Path)
    parser.add_argument("baseline", type=Path)
    args = parser.parse_args()
    if args.action == "create":
        create(args.root, args.baseline)
    else:
        verify(args.root, args.baseline, args.action == "verify-migrated")
