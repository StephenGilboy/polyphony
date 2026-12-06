"""Lists tracked files that are binary and not on the reviewed allowlist.

gitleaks opens an archive only when its extension says it is one and skips
every other binary, so a secret in a .docx, a .jar or a zip named data.bin
is never scanned. The gate therefore refuses tracked binaries unless their
exact path is on development/scripts/lib/binary-allowlist.txt, which is
reviewed like code.

Detection reads the bytes itself rather than asking git, because a
.gitattributes line can make git call any file text. A file is binary if it
has a NUL byte anywhere, or starts with a known container or compressed
format's magic (zip and Office/jar, gzip, xz, bzip2, zstd, 7z, rar, OLE
documents, PDF).

Usage: python3 -I binary-files.py <allowlist> < NUL-separated paths
Prints one refused path per line; exit 1 if any, else 0.
"""

import sys

MAGIC = (
    b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08",  # zip, docx/xlsx/jar/apk
    b"\x1f\x8b",                                  # gzip
    b"\xfd7zXZ\x00",                              # xz
    b"BZh",                                       # bzip2
    b"\x28\xb5\x2f\xfd",                          # zstd
    b"7z\xbc\xaf\x27\x1c",                        # 7z
    b"Rar!\x1a\x07",                              # rar
    b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",          # OLE (doc, xls, msi)
    b"%PDF-",                                     # pdf
)


def is_binary(path: str) -> bool:
    with open(path, "rb") as f:
        head = f.read(16)
        if head.startswith(MAGIC):
            return True
        f.seek(0)
        while chunk := f.read(1 << 16):
            if b"\x00" in chunk:
                return True
    return False


def allowlist(path: str) -> set[str]:
    entries = set()
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#"):
                entries.add(line)
    return entries


def main() -> int:
    allowed = allowlist(sys.argv[1])
    paths = [p for p in sys.stdin.buffer.read().decode("utf-8").split("\0") if p]
    refused = [p for p in paths if p not in allowed and is_binary(p)]
    for p in refused:
        print(p)
    return 1 if refused else 0


if __name__ == "__main__":
    sys.exit(main())
