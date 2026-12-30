"""Fail closed on OSV advisories in the locked Windows build dependency graph."""
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

TARGET = "x86_64-pc-windows-msvc"
# Maintenance warning, not a reported vulnerability. The app uses chrono only
# to format timestamps. Preserve persisted timestamp format until separately tested.
REVIEWED_MAINTENANCE = {("chrono", "0.4.45", "RUSTSEC-2026-0543")}

def main():
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run(
        ["cargo", "metadata", "--locked", "--format-version", "1",
         "--filter-platform", TARGET, "--manifest-path", str(root / "src-tauri" / "Cargo.toml")],
        check=True, capture_output=True, text=True, encoding="utf-8"
    )
    metadata = json.loads(result.stdout)
    resolved = {node["id"] for node in metadata["resolve"]["nodes"]}
    packages = [p for p in metadata["packages"] if p["id"] in resolved]
    if not packages or len(packages) != len(resolved):
        raise RuntimeError("Incomplete Cargo dependency metadata")
    queries = []
    for package in packages:
        source = package.get("source")
        if source is None:
            continue
        if source != "registry+https://github.com/rust-lang/crates.io-index":
            raise RuntimeError(f"Unreviewed non-crates.io dependency: {package['name']}")
        queries.append({"package": {"ecosystem": "crates.io", "name": package["name"]},
                        "version": package["version"]})
    if not queries:
        raise RuntimeError("No registry dependencies to check")
    blocked = []
    reviewed = []
    # OSV's public advisory database is queried with public dependency names/versions only.
    for offset in range(0, len(queries), 100):
        batch = queries[offset:offset+100]
        request = urllib.request.Request(
            "https://api.osv.dev/v1/querybatch",
            data=json.dumps({"queries": batch}).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST"
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            results = json.load(response)["results"]
        if len(results) != len(batch):
            raise RuntimeError("OSV returned an incomplete audit")
        for query, answer in zip(batch, results):
            if "next_page_token" in answer:
                raise RuntimeError("OSV results require pagination; cannot claim a complete audit")
            for vuln in answer.get("vulns", []):
                finding = (query["package"]["name"], query["version"], vuln["id"])
                (reviewed if finding in REVIEWED_MAINTENANCE else blocked).append(finding)
    for entry in reviewed:
        print("Reviewed maintenance notice:", *entry)
    for entry in blocked:
        print("BLOCKING advisory:", *entry)
    print(f"Checked {len(queries)} locked registry dependencies for {TARGET}; "
          f"{len(blocked)} blocking findings, {len(reviewed)} documented maintenance notices.")
    return 1 if blocked else 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(f"Security audit unavailable: {error}", file=sys.stderr)
        sys.exit(2)
