"""Make a versioned reference inventory from the pinned, local source indexes.

Links to bounded feature requirements are not claims of full command support.
Run from any directory. No network access and no implicit baseline refresh.
"""
from pathlib import Path
import hashlib
import json

ROOT = Path(__file__).resolve().parents[1]
REQ = ROOT / "requirements"


def build():
    manifest = json.loads((REQ / "reference-manifest.json").read_text())
    features = json.loads((REQ / "feature-matrix.json").read_text())["features"]
    mapped = {}
    for feature in features:
        for command in feature["referenceCommands"]:
            if command.get("url"):
                mapped.setdefault(command["url"], set()).add(feature["id"])
    entries = {}
    snapshots = []
    for snapshot in manifest["snapshots"]:
        path = ROOT / snapshot["path"]
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        if digest != snapshot["sha256"]:
            raise ValueError(f"Snapshot changed; review reference baseline first: {path}")
        snapshots.append({"path": snapshot["path"], "sha256": digest})
        data = json.loads(raw)
        product = data.get("productCode", data.get("kind"))
        rows = []
        for key, kind in [("commands", "command-topic"), ("systemVariables", "system-variable-topic")]:
            rows.extend((kind, row["title"], row["url"]) for row in data.get(key, {}).get("items", []))
        for row in data.get("entries", []):
            rows.append(("supplemental-reference", row.get("commandExpression", row.get("label")), row["referenceUrl"]))
        for kind, title, url in rows:
            key = (kind, title, url)
            entry = entries.setdefault(key, {"kind": kind, "title": title, "url": url, "products": set()})
            entry["products"].add(product)
    records = []
    for key in sorted(entries):
        entry = entries[key]
        entry["products"] = sorted(entry["products"])
        entry["relatedRequirements"] = sorted(mapped.get(entry["url"], []))
        # A linked requirement can verify one subcase while the topic has many others.
        entry["fullBehaviorReview"] = "pending"
        records.append(entry)
    destination = REQ / "reference-inventory.jsonl"
    destination.write_text("".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in records))
    summary = {
        "schemaVersion": 1,
        "scope": "Command/system-variable topics and supplemental command references; developer APIs and non-command workflows remain in source indexes",
        "allFeaturesDiscovered": False,
        "fullParityClaim": False,
        "countsAreDistinctProductFeatures": False,
        "records": len(records),
        "recordsLinkedToBoundedRequirements": sum(bool(row["relatedRequirements"]) for row in records),
        "byKind": {kind: sum(row["kind"] == kind for row in records) for kind in sorted({row["kind"] for row in records})},
        "sourceSnapshots": snapshots,
        "inventorySha256": hashlib.sha256(destination.read_bytes()).hexdigest(),
        "limitations": ["Entries overlap across topics, platforms and toolsets", "Requirements may cover only part of a command", "Indexed reference coverage is not executed-product evidence", "Command options, UI workflows, API behavior and platform applicability require further review"],
    }
    (REQ / "coverage-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({key: value for key, value in summary.items() if key in ["records", "recordsLinkedToBoundedRequirements", "byKind"]}))


if __name__ == "__main__":
    build()
