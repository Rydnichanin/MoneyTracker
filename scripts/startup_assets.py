"""Stamp the startup shell and its entry assets with one build revision."""
from hashlib import sha256
from pathlib import Path
import json
import re


def prepare_startup_shell(out: Path) -> None:
    index_path = out / "index.html"
    worker_path = out / "sw.js"
    index = index_path.read_text(encoding="utf-8")
    worker = worker_path.read_text(encoding="utf-8")
    pattern = r'(?P<prefix>\b(?:src|href)=")\./(?P<name>style\.css|js/[a-zA-Z0-9_-]+\.js)(?P<end>")'
    entries = sorted({m.group("name") for m in re.finditer(pattern, index)})
    digest = sha256(index.encode() + worker.encode())
    for source in sorted(out.joinpath("js").glob("*.js")) + [out / "style.css", out / "ai_parser.js"]:
        digest.update(source.name.encode())
        digest.update(source.read_bytes())
    vendor = sorted(out.joinpath("js", "vendor").rglob("*.js"))
    for source in vendor:
        digest.update(source.relative_to(out).as_posix().encode())
        digest.update(source.read_bytes())
    rev = digest.hexdigest()[:14]
    index = re.sub(pattern, lambda m: f'{m["prefix"]}./{m["name"]}?build={rev}{m["end"]}', index)
    manifest = ["./index.html", "./manifest.json", "./icon.png"] + [f"./{name}?build={rev}" for name in entries]
    manifest.extend("./" + item.relative_to(out).as_posix() for item in vendor)
    worker_path.write_text(worker.replace("const BUILD_REV = '';", f"const BUILD_REV = '{rev}';", 1)
                           .replace('const BUILD_ASSETS = [];', f'const BUILD_ASSETS = {json.dumps(manifest)};', 1), encoding="utf-8")
    index_path.write_text(index, encoding="utf-8")
    # Stable direct-entry URL for recovering from a previous service worker's cached index.
    # It uses the same account, cookies and local storage without deleting application data.
    (out / "fresh.html").write_text(index, encoding="utf-8")
