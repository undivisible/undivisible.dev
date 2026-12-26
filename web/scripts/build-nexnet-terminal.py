#!/usr/bin/env python3
"""Build the pinned Nexnet terminal and replace only that file in the initrd."""

import gzip
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile

WEB = Path(__file__).resolve().parents[1]
REVISION = "41f3f61cb03ca941b05d23e67169ee42ac8764b0"


def entries(raw):
    offset = 0
    while True:
        header = raw[offset : offset + 110]
        if header[:6] != b"070701":
            raise ValueError(f"Not a newc entry at {offset}")
        size = int(header[54:62], 16)
        name_size = int(header[94:102], 16)
        name = raw[offset + 110 : offset + 110 + name_size - 1].decode()
        data_at = (offset + 110 + name_size + 3) & ~3
        end = (data_at + size + 3) & ~3
        yield name, offset, data_at, size, end
        if name == "TRAILER!!!":
            return
        offset = end


def main():
    for tool in ["git", "cargo", "cargo-zigbuild", "zig"]:
        if not shutil.which(tool):
            raise SystemExit(f"Missing build tool: {tool}. See os-image/NEXNET.md")
    scratch = WEB.parent / ".amp/in/orb-backup"
    scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="nexnet-build-", dir=scratch) as folder:
        source = Path(folder)
        subprocess.run(["git", "init", "-q", str(source)], check=True)
        subprocess.run(
            ["git", "fetch", "-q", "--depth=1", "https://github.com/tschk/nexnet.git", REVISION],
            cwd=source, check=True,
        )
        subprocess.run(["git", "checkout", "-q", "--detach", "FETCH_HEAD"], cwd=source, check=True)
        subprocess.run(
            ["git", "apply", str(WEB / "os-image/nexnet-terminal.patch")],
            cwd=source, check=True,
        )
        manifest = str(source / "terminal/Cargo.toml")
        subprocess.run(["cargo", "test", "--locked", "--manifest-path", manifest], check=True)
        subprocess.run(
            ["cargo", "zigbuild", "--locked", "--release", "--target", "i686-unknown-linux-musl", "--manifest-path", manifest],
            check=True,
        )
        binary = (source / "terminal/target/i686-unknown-linux-musl/release/nexnet").read_bytes()

    archive = WEB / "public/v86/undesk-initrd.cpio.gz"
    original = gzip.decompress(archive.read_bytes())
    before = list(entries(original))
    matches = [entry for entry in before if entry[0].removeprefix("./") == "usr/bin/nexnet"]
    if len(matches) != 1:
        raise ValueError("Expected exactly one Nexnet executable in the initrd")
    _, start, data_at, _, end = matches[0]
    header = bytearray(original[start:data_at])
    header[54:62] = f"{len(binary):08x}".encode()
    replacement = bytes(header) + binary + b"\0" * (-len(binary) % 4)
    revised = original[:start] + replacement + original[end:]
    after = list(entries(revised))
    if len(before) != len(after):
        raise ValueError("Initrd entry count changed")
    for old, new in zip(before, after):
        if old[0] != new[0]:
            raise ValueError("Initrd entry order changed")
        if old[1] == start:
            continue
        if original[old[1]:old[4]] != revised[new[1]:new[4]]:
            raise ValueError(f"Unrelated initrd entry changed: {old[0]}")
    overlay = WEB / "os-image/overlay/usr/bin/nexnet"
    overlay.write_bytes(binary)
    overlay.chmod(0o755)
    archive.write_bytes(gzip.compress(revised, compresslevel=9, mtime=0))
    print(f"Nexnet: {len(binary)} bytes, SHA-256 {hashlib.sha256(binary).hexdigest()}")
    print(f"Replaced only usr/bin/nexnet; preserved {len(before) - 1} other initrd entries")


if __name__ == "__main__":
    main()
