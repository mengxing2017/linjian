# Platform emoji (platform-v1)

Linjian stores Unicode originals in title/content/excerpt and does not persist image
URLs, HTML, shortcodes or display fragments into those source fields. Business
limits remain 200/20000/2000 Unicode scalar values (title/body/comment).

Forty fixed Twemoji 17.0.3 images are hosted by Linjian. All input methods map to
the same platform IDs. Known unsupported sequences use fixed Emojibase 18.0.0
English shortcodes (emojibase preset); unknown forward-version sequences use
`:emoji_u<HEX>[_<HEX>...]:`. No skin-tone stripping or partial ZWJ matching.
Manual `:shortcodes:` remain literal text. Plain text presentation is preserved.

## Read projection

These resource types may include sparse additive `<field>_segments` attributes:
posts, post-summaries, comments, comment-threads, comment-contexts, post-reviews,
post-management, hot-posts, post-seed-items, post-seed-batches, operation-post-options, post-imports,
post-recommendation-previews and cases. Nested comments/reply_context use the same
rules. Eligible source fields are title, content, excerpt, display_label,
post_display_label and summary. Absent means source text was unchanged or the
server predates this extension. Segments are never accepted as write attributes.

Segment union:

- `{ "type": "text", "text": "Unicode ordinary text or English fallback" }`
- `{ "type": "emoji", "id": "grinning", "fallback": ":grinning:" }`

To bound response growth, runs exceeding 512 segments are compacted into one
text segment containing supported platform Unicode and already converted English
fallbacks. Clients **always** normalize text segments through the fixed small
catalog before rendering; they never draw a server text segment as raw emoji.
This keeps a 20000-scalar emoji body near its original text size without shipping
the full English dictionary. Plain text and literal shortcodes remain literal.

Clients resolve IDs through their fixed local catalog. Unknown IDs and failed
images render fallback as text; never use the raw Unicode emoji as a visual
fallback. Text is escaped; image URLs cannot be supplied by content. Display
fields are recomputed after privacy redaction so stale fragments cannot leak
hidden/deleted originals. Reading projections never trigger an Outbox event.

When a content projection is needed, preview_segments is a grapheme-safe 240-scalar
snippet and quote_segments is a whitespace-normalized quote within 80 scalars
(including ellipsis). Consumers must use these for bounded feed/quote previews,
not render full content_segments inside a short summary. Source limits are not
measured against the expanded shortcode strings. Import/seed row_labels arrays
have a parallel optional row_labels_segments array of segment arrays.

## Preview

`POST /api/v1/schools/{school}/emoji-previews`

Content-Type/Accept: application/vnd.api+json. Requires authenticated member
access to an active school, existing Origin/CSRF checks for browser writes.
No draft persistence/logging; response Cache-Control: private, no-store.

Request: `{ "data": { "type": "emoji-previews", "attributes": { "content": "😀 👩‍💻" } } }`

Response: `{ "data": { "type": "emoji-previews", "id": "<school UUID>", "attributes": { "segments": [ ... ] } } }`

Content accepts empty text and at most 20000 scalar values. Wrong field types,
extra fields, forbidden schools and oversized content retain standard error
semantics. UI requests only after explicitly opening preview, debounces and
cancels outdated requests, and retains editable text on failure. Raw native
textarea glyphs are temporary editor rendering; preview and reading use platform
assets or English fallback.

## Assets

`GET /api/v1/emoji/platform-v1/{sha256-first-16}/{platform-id}.png`

Only the exact forty generated paths exist, immutable cached for one year.
Public fixed artwork requires no session; private post/media permissions are
unchanged. Invalid path/hash returns 404; Content-Type: image/png, nosniff.
Images are embedded in the API binary (backend-only), so existing Linjian
API deployments host them without an external service or frontend build assets.

`GET /api/v1/emoji/NOTICE` distributes attribution and licenses.

See `backend/assets/emoji/NOTICE.md`, manifest.json, and `tools/emoji/generate.py`.
Full English metadata and image/source files must not enter the miniapp package.
Shared fixture: fixtures/emoji-preview.json; backend and TypeScript verify it.
