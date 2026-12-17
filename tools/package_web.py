"""Stage the production assets for PlatformIO's web LittleFS image."""
import gzip
import re
import zlib
from pathlib import Path

Import("env")

ASSETS = (
    "index.html",
    "styles.css",
    "api-adapter.js",
    "gif-decoder.js",
    "media-encoder.js",
    "smart-export.js",
    "app.js",
)

project = Path(env.subst("$PROJECT_DIR"))
staging = Path(env.subst("$PROJECT_DATA_DIR"))
staging.mkdir(parents=True, exist_ok=True)
expected = {asset + ".gz" for asset in ASSETS}

for path in staging.iterdir():
    if path.name not in expected:
        raise RuntimeError(f"Unexpected file in generated Web OS directory: {path}")


def content_version(data):
    # Same text as the firmware's gzip ETag (CRC32 and length of the uncompressed asset, from the gzip trailer).
    # Http::staticFile serves an asset as immutable only when ?v= equals it, so a stale URL is never cached for good.
    return f"{zlib.crc32(data) & 0xFFFFFFFF:08x}-{len(data):x}"


sources = {asset: (project / "web" / asset).read_bytes() for asset in ASSETS}
versions = {asset: content_version(data) for asset, data in sources.items() if asset != "index.html"}


def stamp_versions(html):
    text = html.decode("utf-8")
    for asset, version in versions.items():
        pattern = re.compile(r'((?:src|href)=")' + re.escape(asset) + r'(?:\?v=[^"]*)?"')
        text, count = pattern.subn(lambda match: f'{match.group(1)}{asset}?v={version}"', text)
        if count != 1:
            raise RuntimeError(f"index.html must reference {asset} exactly once, found {count}")
    return text.encode("utf-8")


for asset in ASSETS:
    data = sources[asset]
    if asset == "index.html":
        data = stamp_versions(data)
    target = staging / (asset + ".gz")
    content = gzip.compress(data, compresslevel=9, mtime=0)
    if not target.exists() or target.read_bytes() != content:
        target.write_bytes(content)
