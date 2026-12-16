"""Prepare a same-origin mirror of the unmodified upstream Firebase 10.7.1 browser SDK."""
from hashlib import sha256
from pathlib import Path
from urllib.request import Request, urlopen

VERSION = "10.7.1"
UPSTREAM = f"https://www.gstatic.com/firebasejs/{VERSION}/"
LOCAL = f"vendor/firebase/{VERSION}/"
HASHES = {
    "firebase-app.js": "a2b53a9e910b09997ffc8866bbebcc6e8923d3fb4548d83fa362daea35efe157",
    "firebase-auth.js": "41d426187bedf96195418afcb5be4520186091908e79a40d632c8f97ecc3d20e",
    "firebase-firestore.js": "33b6a8d0a32c0126acb0a8af9bfce57855172c456707559934659b0137621558",
}

def use_local_firebase(text: str, relative: str) -> str:
    for name in HASHES:
        text = text.replace(UPSTREAM + name, relative + LOCAL + name)
    return text

def prepare_firebase_assets(out: Path) -> None:
    directory = out / "js" / LOCAL
    directory.mkdir(parents=True, exist_ok=True)
    for name, expected in HASHES.items():
        with urlopen(Request(UPSTREAM + name, headers={"User-Agent": "MoneyTracker-build"}), timeout=30) as response:
            data = response.read(1_000_000)
        if sha256(data).hexdigest() != expected:
            raise RuntimeError(f"Unexpected Firebase SDK checksum: {name}")
        # The published bundle embeds upstream license notices. Preserve all bytes
        # except sibling ES module URLs, which must resolve against this directory.
        text = data.decode("utf-8")
        for sibling in HASHES:
            text = text.replace(UPSTREAM + sibling, "./" + sibling)
        data = text.encode("utf-8")
        (directory / name).write_bytes(data)
