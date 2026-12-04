# Fixed platform Emoji

Runtime assets and English names are self-hosted by Linjian API. The miniapp and
Web depend only on `@linjian/emoji-data`: forty catalog rows plus Unicode grapheme
segmentation. Neither app imports backend artwork or the full English dictionary.

Pinned sources: Twemoji 17.0.3 (graphics CC-BY 4.0), emojibase-data 18.0.0
(MIT plus Unicode notices). Attribution and licenses live in
`backend/assets/emoji/`; the API serves them at `/api/v1/emoji/NOTICE`.

To regenerate, extract the exact `emojibase-data@18.0.0` package into a temporary
folder, then from the repository root run:

```sh
python3 tools/emoji/generate.py /path/to/emojibase-data/package --download
devbox run -- cargo fmt --manifest-path backend/Cargo.toml --all
node tools/emoji/check.mjs
```

Omit `--download` to reuse checked-in PNG/SVG files offline. Downloads occur only
in this explicit maintenance step, never at application startup or build time.
The generator preserves upstream PNG/SVG images without modification. The
manifest records every PNG's SHA-256; resource paths contain its first 16 hex
characters. Check licensing and review the generated catalog, dictionary, hashes
and source artwork together when changing the pinned sources.

`make check-web` and `make check-miniapp` verify forty unique items, matching
frontend/backend catalogs, PNG signatures, SHA-256 paths and size budgets.
Build/deploy backend and clients together. Configure the existing miniapp API
HTTPS origin in WeChat's permitted download/image domains as needed; do not add
an upstream emoji CDN. Old asset URLs that disappear fall back to English text.
Native textarea editing retains Unicode; the preview uses the reading renderer.
