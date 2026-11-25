# Monitor Livestream API contract (v1)

|                 |                                                                        |
| --------------- | ---------------------------------------------------------------------- |
| Provider        | `monitor-livestream` (this repo, NestJS service)                       |
| Consumer        | `livestream-admin` (Monitor Livestream pages)                                     |
| Source of truth | this document + `docs/openapi/live-qc.json`                            |
| Change rule     | shape changes land here first, then in code; never the other way round |

## Implementation status

Every endpoint below exists and is `real`. A change that makes an endpoint return sample data again must say so in this column and in the changelog.

`real (backend)` means the backend session and sync are real. The service has no livestream-backend login of its own: it uses the session of the account logged in to livestream-admin, which the admin pushes with `PUT /backend/session` (Backend session). The session is stored in `backend_session.json` and refreshed when the backend answers 401. Once it has a session, the service reads `/brands` and `/live-qc/channels` (every 10 minutes, the brands cadence, in the same step) and today's `/live-monitor/board` (every 2 minutes, and when the local date changes) from livestream-backend, and `POST /backend/sync` reads all three now. Without a session the service makes no backend call and lists no Shopee Open API channel (channels of the channel table come from the cache, see Channel sources). After a failed read the last good lists stay (the channel list too), `error` carries the masked reason and the next try waits 60 s, doubling to at most 600 s (the backend's `Retry-After` replaces the 60 s when sent, still capped at 600 s; a `Retry-After` of 0 is ignored). `DELETE /backend/session`, a session that ends, or a session of another account clears the synced brands, schedules and Shopee Open API channels; the channel list is not cleared (Channel sources); newer tokens of the same account clear nothing. A `POST /backend/sync` or session push that arrives while a full sync of the same session is running shares its result instead of reading again.

Channels come from three sources (Channel sources): manual channels and brand TikTok channels from livestream-backend's channel table (`source: "manual"`, `source: "brand_tiktok"`), and the connected Shopee Open API brands (`source: "backend"`). The service no longer reads `shops.json` and stores no channel itself. A channel without a detection job reports `status: "not_checked"`, `job_state: "stopped"`, `attempts: 0` and null `message`, `checked_at`, `live_since` and `frame_url`; one with a job reports what its job found (Detection behaviour). Shopee Open API channels (`source: "backend"`) are the connected brands that the account of the backend session can see (livestream-backend scopes `/brands` and `/live-monitor/board` to the caller's brands for every role). Their `key` is `shopee_api_<first 10 hex of sha1(brand id)>` and their `label` is the brand name. `GET /shops/:key` of such a channel adds today's `schedules` (session ids masked, no account id), `on_air_schedule_id` (the schedule whose session was last found live, else the likeliest one from 15 minutes before its start to 30 minutes after its planned end) and `session` (what the last play URL lookup answered, `null` until one ran; it never holds the URL).

## Channel sources

The channel list the service watches is the union of:

1. **Manual channels** (`source: "manual"`): active rows of livestream-backend's `live_qc_channels` table, from `GET /live-qc/channels` (`ChannelItem.source: "manual"`). The admin creates, edits and deletes them on the backend; the service never writes them.
2. **Brand TikTok channels** (`source: "brand_tiktok"`): rows the same call derives from `tiktok_configs` (`ChannelItem.source: "brand_tiktok"`, `id: null`, `name` = brand name). Read-only everywhere.
3. **Shopee Open API brands** (`source: "backend"`): from `/brands`, as before.

Rules:

- **Scope.** `GET /live-qc/channels` is scoped by the brands of the account whose session the admin pushed; a row without a brand is visible only to an all-brands admin. The service lists exactly what it receives.
- **Refresh.** The channel list is read on the brands cadence (every 10 minutes, by `POST /backend/sync` and by the first sync of a session push of another account). A failed read keeps the last good list and sets `error` like any failed sync; the next try follows the backoff in Implementation status. A failed channel read alone (for example `404` before the backend migration ran) does not block the rest of the step: the brands and the board of that step still update, the cached list stays and `error` is set.
- **Cache.** The last good list is kept in memory and written to `channels.json` in the data folder (on every successful read, replaced whole), together with its owner: the `user_id` of the session that produced it. At start the service loads `channels.json` with its owner, so manual and brand TikTok channels exist, and a running monitor resumes with them, before the admin pushes a session and while the backend is unreachable. A missing or unreadable `channels.json` reads as an empty list (logged once); it is never an error response and the next successful read overwrites it. With no session the service makes no backend call, so the cached list simply stays as it was.
- **Session forgotten.** `DELETE /backend/session`, a session that ends, a refused refresh and a re-login of the same account do not clear the channel list or `channels.json`: manual and brand TikTok channels keep being watched. Shopee Open API channels leave the list, as before. Residual risk: after a plain logout the list stays readable (`GET /shops`) by the paired browser until the next login.
- **Another account.** A push of a `user_id` other than the cache's owner (the current session's, or the loaded cache's at start) clears the cached manual and brand TikTok list, in memory and in `channels.json`, at once, as the Shopee Open API channels are cleared; the push then syncs and the new list lands when that sync succeeds (a failed read shows in `error` and leaves the list empty). A list that is empty only because no sync has succeeded yet stops no running job (Monitor). The same account pushing again changes nothing.
- **Admin never sends rows.** The admin never hands channel rows to the service and the service never edits the channel table. The only channel-related write the service keeps is the local cookie (`POST /shopee/seller-account`).

### Channel keys

- TikTok row (`manual` or `brand_tiktok`): `tiktok_<username>`, the handle without `@`, as in the Python tool. The backend `PATCH` accepts only `name`, `brand_id` and `is_active`, so a username never changes on a row.
- `manual` Shopee row: `shopee_<shopee_user_id>`. It is immutable, always present, unique and not altered by sanitizing, so a rename changes only the label. The Python-tool key (`shopee_<name>`) is intentionally not kept: nothing is released with it, and a re-added Shopee channel starts with a new selection, frame folder and logs.
- Shopee Open API row: `shopee_api_<first 10 hex of sha1(brand id)>`, unchanged.
- A `manual` and a `brand_tiktok` row with the same username: the backend already drops the derived row, so only the manual row reaches the service and the key is the manual one. Two `brand_tiktok` rows with the same username (two brands) still collide: the first in list order is kept and the other is not listed (logged once).

### Admin join

The admin never computes a key for a manual row.

- A manual row of `GET /live-qc/channels` joins its `ShopRow` on `ShopRow.channel_id == ChannelItem.id`.
- A `brand_tiktok` row is a `ShopRow` with `source == "brand_tiktok"` and `channel_id == null`. It is read-only: no edit or delete control, and needs no join; the admin shows it from the `ShopRow` alone. A key is not a reliable join field: sanitizing turns `.` and other characters into `_`.
- A Shopee Open API row (`source == "backend"`) has no `ChannelItem`.

### Known limitations

A manual channel deactivated or deleted on the backend keeps being watched from `channels.json` until a session is pushed and a sync succeeds.

## Basics

- **Base URL:** `http://127.0.0.1:<QC_PORT>/api/v1` (default port 8765; `localhost` works too). The service runs on the operator's own machine, installed from a Windows installer, so the admin app uses `http://127.0.0.1:8765` as its default in code; `VITE_LIVE_QC_URL` in a local `.env` only overrides it.
- **Auth:** every route under `/api/v1` except `GET /health` needs `Authorization: Bearer <token>` with the service's own access token, which the admin gets from the pairing page (Security). Never put the admin's livestream-backend token in this header; it travels only in the body of `PUT /backend/session` (Backend session). Any logged-in admin user may pair with the service on their own machine. Brand access is enforced by livestream-backend through the account whose session the admin pushes, whatever its role.
- **CORS:** only origins in the service's `ALLOWED_ORIGINS` (dev default `http://localhost:3004`). Request headers beyond the CORS-safelisted ones: `Content-Type` and `Authorization`.
- **Local-only requests:** the `Host` header must name `127.0.0.1`, `localhost` or `[::1]` (any port, any letter case), otherwise `403 HOST_NOT_ALLOWED`. A write (anything but GET/HEAD/OPTIONS) whose `Origin` header is neither in `ALLOWED_ORIGINS` nor the service's own origin (Swagger UI at `/docs`) gets `403 ORIGIN_NOT_ALLOWED`. Any request, a read included, that the browser marks `Sec-Fetch-Site: cross-site` is refused with `403 ORIGIN_NOT_ALLOWED` unless its `Origin` is in `ALLOWED_ORIGINS` (a page of another site cannot read the service by an image, script or form request). Same-origin, same-site and user-typed requests (`same-origin`, `same-site`, `none`) and clients that send no `Sec-Fetch-Site` header (curl, the Python tool) are not affected. `ALLOWED_ORIGINS` lists the pages that call the service, such as the admin dev server, not the service's own address. A dev proxy that keeps the browser `Host` and `Origin` passes both checks. **A proxy must not rewrite `Host` to a loopback name** (e.g. Vite `changeOrigin: true`): that lets any host the proxy serves, such as a public tunnel, reach the service.
- The pairing page `GET /pair` is the one exception to the cross-site rule, and only for a top-level page load (`Sec-Fetch-Dest: document`), because the admin opens it with `window.open` from another site; an iframe, image, script or `fetch` request to it is still refused.
- **JSON:** field names are `snake_case`.
  - Timestamps are ISO-8601 strings with an offset.
  - Nullable fields are always present and set to `null`; they are never omitted.
- **Ids:** shop `key` is an opaque URL-safe string (`[a-zA-Z0-9_-]+`). Every route with a `:key` returns `404 SHOP_NOT_FOUND` for an unknown key.
  - Session ids are masked (`•••1234`).
  - Brand ids never appear.

## Security

The service keeps one random access token (32 random bytes, base64url) in `access_token.json` (`{"token": "..."}`) in its data folder (`%LOCALAPPDATA%\LiveQC\data` when installed). The first start creates it; it stays the same across restarts and upgrades, and uninstall keeps it unless the operator agrees to delete the data folder. A missing or invalid file (not JSON, or no token of at least 43 base64url characters) is replaced by a new token at the next start, so every admin must pair again. A file that cannot be read (locked, no permission) is left alone: the service runs with a token held only in memory until the next start, and the admin pairs again.

- **Header:** every request under `/api/v1` sends `Authorization: Bearer <token>`. A missing or wrong token answers `401 UNAUTHORIZED`.
- **Exempt:** `GET /api/v1/health` (the install banner calls it before pairing), the pairing page `GET /pair`, CORS preflight `OPTIONS`, and Swagger UI with its JSON (`/docs`, `/docs-json`). The OpenAPI document declares the `bearer` scheme, so Swagger "Authorize" takes the token for "Try it out".
- **Order:** the `Host` and `Origin` checks run first; a refused request answers `403` whatever its token.
- **Backend address:** `PUT /backend/session` refuses an `AUTO_LIVES_BACKEND_URL` that is `http://` unless its host is loopback (`127.0.0.0/8`, `::1`, `localhost`), with `400 BACKEND_LOGIN_FAILED` and no backend call: the token pair would cross the network unencrypted. A session stored for such an address is not used at start. `https://` is always accepted.

### Pairing (admin side)

1. From a click (pop-up blockers), open `window.open(`${serviceUrl}/pair?origin=${encodeURIComponent(location.origin)}`)`, where `serviceUrl` is the base URL without `/api/v1` (`http://127.0.0.1:8765`). Do not pass `noopener`: the page answers through `window.opener`.
2. `origin` must be exactly one of `ALLOWED_ORIGINS`; otherwise the page answers `400` with a short Vietnamese text and posts nothing.
3. The page asks the operator "Cho phép <origin> điều khiển Monitor Livestream trên máy này?". "Cho phép" runs `window.opener.postMessage({ type: 'monitor-livestream-token', token }, origin)` and closes the window; "Từ chối" closes it without posting. Opened without an opener, it only shows a short message.
4. Listen to `message` events on `window` and accept one only when `event.origin` is the service origin (`new URL(serviceUrl).origin`, the same host name the page was opened with) and `event.data.type === 'monitor-livestream-token'` with a string `event.data.token`.
5. Store the token per service base URL and send it on every request under `/api/v1`, including `GET /shops/:key/frame` (load the image through the API client, never a bare `<img src>`).
6. On `401 UNAUTHORIZED`, drop the stored token and offer pairing again.

The pairing page sends `Content-Security-Policy: default-src 'none'; script-src 'nonce-…'; style-src 'nonce-…'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` (a new nonce per response), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

Why the page is safe to leave open: the token is posted only to a window of the `origin` it names (the browser drops the message otherwise), and that origin must be allowed; a page of another site that opens `/pair` is the opener itself, so it receives nothing. The `Host` check stops a DNS-rebinding page from reading it, and framing is denied.

### Backend session (admin side)

The service has no livestream-backend login of its own. It works with the session of the account logged in to livestream-admin, which the admin pushes to it. Any role works (`super_admin`, `admin`, `shop`): livestream-backend scopes `/brands`, `/live-monitor/board` and `play_url` to the account's shops, so each account sees only its own channels.

1. **Push** `PUT /backend/session` with `BackendSession` from the admin's auth state, once a pairing token exists:
   - after a login, after every token refresh the admin makes, and on page load when the admin holds a session;
   - send the raw tokens: strip a leading `Bearer ` if the store keeps one; a token with a space, a line break or a non-ASCII character, or longer than 4096 characters, is `400 BAD_REQUEST`;
   - `email` and `name` are display hints (livestream-backend has no endpoint that returns the email); `BackendStatus` shows the email masked.
2. The service checks the access token with `GET /api/v1/auth/me/access` on livestream-backend, then answers `200 BackendStatus`:
   - the same token pair as its current session: nothing happens and the backend is not called;
   - the same `user_id` as its current session: the new tokens replace the old ones; nothing is synced again and no detection job restarts;
   - another `user_id`, or no current session: the previous account's backend channels are dropped (their detection jobs stop), and the service syncs brands and board before it answers (a failed sync shows in `error`);
   - a push overtaken during its check by a later push or a `DELETE` changes nothing: the later call wins, and the answer shows the service's state at that moment.
3. **Forget** with `DELETE /backend/session` on logout, and before switching to another account (then push the new one). It answers `200 BackendStatus` with `connected: false`, also when there is no session. A web logout also makes the service's next refresh fail, but the access token it holds keeps working for up to 30 minutes, so the DELETE is what stops it at once.
4. On `400 BACKEND_SESSION_REJECTED` livestream-backend refused the pushed access token (expired, logged out, password changed, account disabled): refresh the admin's own tokens and push once more, never in a loop. On `400 BACKEND_LOGIN_FAILED` show `detail`: logging in again does not fix it. Either way the service keeps what it had.
5. Both sides refresh the same refresh token on their own; livestream-backend does not revoke a refresh token when it is used. When livestream-backend refuses the service's refresh (the user logged out on the web, changed the password or was disabled), the service ends the session: `connected: false`, and `error` says the admin login ended and the admin page must be opened to reconnect. Backend channels leave the list and their jobs stop without retrying; the next push brings the channels back, and a running monitor whose pass saw them leave starts them again (Monitor).

## OpenAPI and generated types

- Swagger UI: `http://127.0.0.1:<QC_PORT>/docs`. Raw JSON: `/docs-json`.
- Committed artifact: `docs/openapi/live-qc.json`.
  - Regenerate it with `npm run openapi:export` in every commit that changes a shape.
  - It is generated from the DTO classes. The e2e suite fails when the committed file differs from the document the code produces.
- Consumer types: `npx openapi-typescript <path-to-this-repo>/docs/openapi/live-qc.json -o src/modules/live-qc/api.types.ts` in livestream-admin. Use `components['schemas']['ShopRowDto']` and the other schemas instead of hand-written interfaces.
- Every operation documents `403` (`HOST_NOT_ALLOWED` / `ORIGIN_NOT_ALLOWED`), every operation but `GET /health` documents `401 UNAUTHORIZED` and the `bearer` security scheme, every operation with a body documents `400 BAD_REQUEST`, and each route lists its own domain errors with the status from the Errors table.

## Errors

Every non-2xx response has the same envelope as livestream-backend, so `getDetailMsg` / `getErrorCode` / `getRequestId` in `src/common/utils/apiError.ts` work unchanged:

```json
{
  "detail": "Không tìm thấy kênh x.",
  "error": { "code": "SHOP_NOT_FOUND", "message": "Không tìm thấy kênh x.", "request_id": "uuid" }
}
```

`error.code` is published in `docs/openapi/live-qc.json` as the enum `ErrorCode`: every code of this table plus the HTTP status names of other errors, so the consumer generates its type instead of listing codes by hand.

`detail` and `error.message` are Vietnamese text the page may show as is, for every domain error, the `401` and both `403` refusals. Branch on `error.code`, never on the text. Request validation (`BAD_REQUEST` from the validation pipe) and unexpected `500` errors still answer in English.

| `error.code`                            | HTTP     | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHOP_NOT_FOUND`                        | 404      | Unknown shop key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SHOP_ALREADY_EXISTS`                   | 409      | Removed: the service no longer creates channels (the channel table answers `409` itself)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `BACKEND_SHOP_READ_ONLY`                | 409      | Removed: no channel is edited or deleted here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `FRAME_NOT_FOUND`                       | 404      | No frame captured yet for this shop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `NO_PLATFORM_SELECTED`                  | 400      | `POST /monitor/start` without platforms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `BACKEND_NOT_CONNECTED` | 400 | `POST /backend/sync` while the service has no backend session |
| `BACKEND_SESSION_REJECTED` | 400 | `PUT /backend/session`: livestream-backend refused the access token (`401` or `403` on `GET /auth/me/access`): expired, logged out, password changed, or the account disabled. Nothing changed (Backend session) |
| `BACKEND_LOGIN_FAILED` | 400 | `PUT /backend/session` could not check the session for another reason; `detail` says which: an `AUTO_LIVES_BACKEND_URL` that is not an http(s) URL or is `http://` to a host that is not loopback (Security), livestream-backend not answering, another error from it (its HTTP status and message), or an answer without `user_id` and `role`. Nothing changed. The name stays from the removed login route |
| `SELLER_CENTER_UNAVAILABLE`             | 502      | `POST /shopee/seller-account`: Seller Center could not be reached or answered badly (network failure, timeout, 5xx, 429 or a 200 whose body is not JSON). The code gets its entry in `domain-error-status.constants.ts` in the implementation step |
| `STREAM_UNAVAILABLE`                    | 502      | A fresh stream URL could not be resolved                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `SHOPS_FILE_UNREADABLE`                 | 500      | Removed: `shops.json` is no longer read; a `channels.json` that cannot be read is an empty cache, not an error                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `COOKIES_FILE_UNREADABLE`               | 500      | `shopee_cookies.json` is locked or not valid JSON; `POST /shopee/seller-account` refuses to write (nothing is overwritten) and lists it, while reads show `cookie_set: false`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `LAYOUT_FILE_UNREADABLE` | 500 | `mpv_layout.json` is locked or not a JSON object; `PUT /settings/layout` refuses to write (nothing is overwritten) and lists it, while `GET /settings/layout` shows the defaults |
| `UNAUTHORIZED` | 401 | A request under `/api/v1` other than `GET /health` came without `Authorization: Bearer <token>` or with a token that is not the service's (Security); pair again |
| `HOST_NOT_ALLOWED`                      | 403      | The `Host` header is not a loopback name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ORIGIN_NOT_ALLOWED`                    | 403      | A write came from an origin outside `ALLOWED_ORIGINS`, or a request the browser marks cross-site came without an allowed `Origin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `BAD_REQUEST`                           | 400      | The request body failed validation: a wrong type, a value outside an enum, a missing required field, or a field the endpoint does not accept. `detail` lists every problem, joined with `, `. Also a value only the service can check, with one Vietnamese message in `detail`: on `POST /shopee/seller-account`, a cookie without `SPC_SC_SESSION` or whose value has characters outside printable ASCII (`detail` never repeats the value), or one Seller Center rejects (`detail` says the cookie was refused); Seller Center being unreachable is `502 SELLER_CENTER_UNAVAILABLE` |
| `NOT_FOUND`, `INTERNAL_SERVER_ERROR`, … | as named | Other generic errors use the HTTP status name (`HttpStatus` of NestJS: every 4xx and 5xx name)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## Enums

| Enum        | Values                                                                                                                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform`  | `tiktok`, `shopee`                                                                                                                                                                  |
| `source`    | `manual` (row of the backend channel table), `brand_tiktok` (TikTok channel derived from a brand's `tiktok_configs`, read-only), `backend` (Shopee Open API brand synced from livestream-backend); `local` is gone                                                                                  |
| `status`    | `live`, `offline` (platform says not live), `unknown` (could not tell), `no_signal` (stream opened but no frames), `checking` (job running, no verdict yet), `not_checked` (no job) |
| `job_state` | `stopped`, `retrying`, `waiting` (sleeping until `next_check_at` after the platform said not live, or between two checks of a live whose stream is not available without a cookie), `checking_image`, `playing`, `stopping`, `error`                                                                                                             |
| `reason_code` | `not_live`, `no_stream_url`, `cookie_missing`, `cookie_invalid`, `cookie_store_unreadable`, `seller_center_no_access`, `invalid_live_url`, `missing_user_id`, `lookup_failed`, `platform_unreachable`, `backend_not_connected`, `backend_error`, `unsupported`, `tool_missing`, `player_failed`, `no_frames`, `internal_error` (see Detection behaviour) |
| `detector`  | `mpv`, `ffmpeg`                                                                                                                                                                     |
| `live_kind` | `ai` (our AI avatar hosts the live), `human` |
| `cart_state` | `ok`, `empty`, `missing_items`, `unknown` (see Live cart) |
| `audio_state` | `silent`, `ok`, `clipping`, `unknown` (see Audio level) |
| `aspect`    | `9:16`, `16:9`, `3:4`, `1:1`                                                                                                                                                        |

## Endpoints

| Method & path                      | Request                                    | Response                                                                                                                                     | Status                                                                |
| ---------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /health`                      | —                                          | `{product: "live-qc", status: "ok", version}`                                                                                                                    | real                                                                  |
| `GET /shops`                       | —                                          | `{items: ShopRow[]}`: manual and brand TikTok channels in the order of `GET /live-qc/channels`, then Shopee Open API channels | real (channel table + backend) |
| `GET /shops/:key`                  | —                                          | `ShopDetail`                                                                                                                                 | real (channel table + backend) |
| `POST /shops`                      | —                                          | Removed (`404`): channels are created on the backend with `POST /live-qc/channels`                                                           | removed |
| `PUT /shops/:key`                  | —                                          | Removed (`404`): channels are edited on the backend with `PATCH /live-qc/channels/{id}`                                                      | removed |
| `DELETE /shops/:key`               | —                                          | Removed (`404`): channels are deleted on the backend with `DELETE /live-qc/channels/{id}`                                                    | removed |
| `POST /shopee/seller-account`      | `SellerAccountRequest`                     | `SellerAccount`, or `400 BAD_REQUEST` (cookie unreadable or rejected), `502 SELLER_CENTER_UNAVAILABLE`, or `500 COOKIES_FILE_UNREADABLE`          | real |
| `POST /shops/:key/detection/start` | —                                          | `DetectionState`                                                                                                                             | real                                                                  |
| `POST /shops/:key/detection/stop`  | —                                          | `DetectionState`                                                                                                                             | real                                                                  |
| `GET /shops/:key/frame`            | —                                          | `image/jpeg`, or `404 FRAME_NOT_FOUND` while no frame exists                                                                                 | real                                                                  |
| `GET /monitor`                     | —                                          | `MonitorState`                                                                                                                               | real                                                                  |
| `POST /monitor/start`              | `{platforms: platform[], keys?: string[]}` | `MonitorState`                                                                                                                               | real                                                                  |
| `POST /monitor/stop`               | —                                          | `MonitorState`                                                                                                                               | real                                                                  |
| `GET /backend/status`              | —                                          | `BackendStatus`                                                                                                                              | real (backend)                                                        |
| `PUT /backend/session` | `BackendSession` | `BackendStatus` (after a first sync when the account changed, whose failure shows in `error`), or `400 BACKEND_SESSION_REJECTED` / `400 BACKEND_LOGIN_FAILED` | real (backend) |
| `DELETE /backend/session` | — | `BackendStatus`; idempotent; the channel list stays | real (backend) |
| `POST /backend/sync`               | —                                          | `BackendStatus` after reading brands, channels and board now (a failed read is `200` with `error` set), or `400 BACKEND_NOT_CONNECTED` without a session | real (backend)                                                        |
| `GET /settings/layout`             | —                                          | `LayoutSnapshot`                                                                                                                             | real (settings in `mpv_layout.json`; `tiles` come from the channels; grid as in the Python tool, see below) |
| `PUT /settings/layout`             | partial `LayoutSettings`                   | `LayoutSnapshot`                                                                                                                             | real (saved to `mpv_layout.json`) |
| `GET /wall`                        | —                                          | `Wall`                                                                                                                                       | real                                                                  |
| `POST /wall/:key/refresh`          | —                                          | `{url}` or `502 STREAM_UNAVAILABLE`                                                                                                          | real                                                                  |

Request bodies are validated. A field the request shape does not list is rejected with `400 BAD_REQUEST`.

### Shapes

```ts
ShopRow = {
  key: string; platform: Platform; label: string; source: 'manual' | 'brand_tiktok' | 'backend';
  channel_id: string | null;  // id of the backend channel-table row (PATCH / DELETE /live-qc/channels/{id}); null for brand_tiktok and backend rows
  status: Status; job_state: JobState; attempts: number; message: string | null;
  reason_code: ReasonCode | null;   // why the channel is not live; null when there is nothing to explain (set by detection while a job runs or ended in error). A manual Shopee row that is `live` without a stream carries `cookie_missing` or `cookie_invalid` here (see "Shopee live status without a stream")
  checked_at: string | null; live_since: string | null;
  next_check_at: string | null; // ISO time of the next attempt while job_state is `waiting`; null in every other state
  frame_url: string | null;   // path from the host root, e.g. /api/v1/shops/<key>/frame?t=<ms>; null until the first frame
  cookie_set: boolean;        // manual Shopee rows: a Seller Center cookie is stored on this machine for the row's shopee_user_id; false for every other row
  title: string | null;       // title of the live the running job last resolved (one line, at most 200 characters); null without a job, before its first resolve, for a stream found by yt-dlp, and after the job finds the channel not live (the title is that of the live now)
  live_kind: LiveKind | null; // who hosts the live, see "Live kind"; null when nothing says
  live_kind_by: string | null; // what decided live_kind: `schedule`, the id of the AI title rule, or `title` when no rule matched
  cart: Cart | null;          // the live's cart and pinned product, see "Live cart"; null = not checked for this channel (Shopee Open API rows and manual Shopee rows with a shop id are checked)
  audio: Audio | null;        // the live's sound level at the last check, see "Audio level"; null = not measured (no running job, or the channel is not live)
}

Cart = {
  state: CartState;                  // the verdict, see "Live cart"
  count: number;                     // products in the cart at the last good poll
  pinned_item_id: string | null;     // product pinned in the live now; null when none or when the pin could not be read
  pinned_item_name: string | null;   // its name; null when the backend could not tell
  missing_item_ids: string[];        // in the scheduled item set, not in the cart; meaningful only when `compared` is true, else []
  extra_item_ids: string[];          // in the cart, not in the scheduled item set; meaningful only when `compared` is true, else []
  compared: boolean;                 // false when the backend had no complete item set to compare with
  checked_at: string;                // ISO time of the last good poll (the backend's `checked_at`)
}

Audio = {
  state: AudioState;         // the verdict, see "Audio level"
  mean_db: number | null;    // mean (RMS) level over the measurement window in dBFS, -120 at the lowest; null when state is `unknown`
  peak_db: number | null;    // highest peak over the same window in dBFS (0 = full scale); null when state is `unknown`
  checked_at: string;        // ISO time of the last measurement (of the last attempt while state is `unknown`)
}
// frame_url is non-null exactly when GET /shops/:key/frame returns an image; its `t` query changes with every new frame.
// Load the image with GET /shops/:key/frame through the API client, so its base URL (and the dev proxy) applies.

ShopDetail = ShopRow & {
  config: { platform; username?; name?; user_id?; shop_id? } | null; // manual and brand_tiktok rows (user_id = shopee_user_id); backend rows: {platform, name}
  session: { session_id; shopee_status: number | null; is_live; title; share_url; expires_at;
             source; schedule_id; checked_at } | null;                         // backend shops only
  schedules: { schedule_id; platform; scheduled_at; expected_end_at; status; status_label;
               schedule_status; session_id }[];                               // today's, backend shops only
  on_air_schedule_id: string | null;
}

SellerAccountRequest = { cookie: string }
// The raw `cookie` header text of a banhang.shopee.vn request, or just `SPC_SC_SESSION=<value>`; a leading `cookie:` is
//   accepted. Only SPC_SC_SESSION is read (extractSellerCookie, the same parser the old CreateShop used). At most 4096 characters;
//   a longer value is 400 BAD_REQUEST, like any failed body validation.
SellerAccount = { user_id: number; shop_id: number | null; username: string; name: string }
// POST /shopee/seller-account: the cookie is checked with Seller Center (GET banhang.shopee.vn/api/v2/login/), stored in
//   shopee_cookies.json keyed by user_id (an existing entry for that user_id is replaced, so the same call refreshes an expired cookie),
//   and the account is returned. name = the Seller Center username, else String(user_id). The cookie is never returned, never logged
//   and never sent to livestream-backend. Nothing is stored when the check fails.
// Errors: 400 BAD_REQUEST (a cookie longer than 4096 characters, without SPC_SC_SESSION or with characters outside printable ASCII;
//   Seller Center refused the cookie), 502 SELLER_CENTER_UNAVAILABLE (network failure, timeout, 5xx, 429 or a 200 whose body is not JSON), 500 COOKIES_FILE_UNREADABLE
//   (nothing overwritten). `detail` is Vietnamese and never repeats the cookie. The texts are those the old POST /shops used, except that an unreachable Seller Center is now 502 instead of 400.
// The service has no roles: any paired browser can refresh the stored cookie of a user id for which it holds a valid cookie. The impact is
//   low because the cookie stays on this machine.
// The admin then creates the channel on the backend (POST /live-qc/channels) with user_id, shop_id, username and name. A cookie no
//   channel of this machine uses stays stored until the admin posts another for the same user_id; it is harmless and never leaves the machine.

DetectionState = { key: string; state: JobState; message: string | null; reason_code: ReasonCode | null }
MonitorState = { running: boolean; platforms: Platform[]; keys: string[] | null }
// platforms: what POST /monitor/start selected, [] while stopped. keys: null = every shop of those platforms.
// A start without keys, or with `keys: null`, monitors every shop of its platforms, even when an earlier start listed keys; `keys: []` monitors none.

BackendStatus = { connected; backend /* masked host */; email /* masked hint */; name; role;
                  synced_at: string | null; error: string | null; brands: number; schedules: number;
                  api_calls_5m: number }
// The service uses the session the admin pushes (PUT /backend/session) with the livestream-backend named by
// AUTO_LIVES_BACKEND_URL (data-folder .env, default http://localhost:8000). A stored session for another backend is
// ignored. DELETE /backend/session is local only: it does not revoke the tokens on the backend.
// email, name: the hints of the push (email masked, e.g. ad•••@example.com; a push without them keeps those of the same
//   account), '' when none was sent. role: what GET /auth/me/access said (super_admin, admin or shop). '' while disconnected.
// api_calls_5m: requests this service made to livestream-backend over the last 5 minutes.
// synced_at: the last successful sync (UTC ISO 8601), null before one. error: the masked reason of the last failed sync,
//   null after a success. brands: connected Shopee brands synced; schedules: board rows synced for today (all brands).
//   Without a session: synced_at null, brands and schedules 0 (error may still say why the session ended).

BackendSession = { access_token: string; refresh_token: string; email?: string; name?: string }
// The livestream-backend token pair of the account logged in to livestream-admin, without the `Bearer ` prefix.
// Stored in backend_session.json in the data folder with the hints; never logged and never returned.
// Each token: 1 to 4096 printable ASCII characters without spaces; email and name: at most 256 characters.
// Anything else is 400 BAD_REQUEST before the backend is called.

LayoutSettings = { enabled; x; y; width; height /* either 0 = full work area */; rows; columns /* 0 = auto */;
                   gap; aspect: Aspect; live_only; ontop; detector: Detector; show_mpv;
                   audio_silent_mean_db; audio_clipping_peak_db }
// Settings live in mpv_layout.json in the data folder, with the keys and defaults of the Python tool (except `show_mpv`, which defaults to `false`), and are re-read on every call.
// A saved value is clamped like the Python tool does: x, y -20000..20000; width, height 0..20000 (either under 200 x 150 resets both to 0);
// rows, columns 0..12; gap 0..100. A missing file reads as the defaults; a file the service cannot read is never overwritten (LAYOUT_FILE_UNREADABLE).
// A successful PUT restarts running detection jobs only when `detector` or `show_mpv` changed (as the Python tool does), so they pick up the new detector or window mode.
// audio_silent_mean_db (integer dBFS, default -60, -120..-30) and audio_clipping_peak_db (integer dBFS, default -1, -20..0) are the thresholds of the audio level check (see "Audio level"). A missing key reads as its default and an out-of-range value is clamped, like the other numbers. Changing them restarts nothing: the next measurement uses the new values.
// enabled, x, y, width, height and ontop drive the mpv window (see "mpv window" below); a move or resize of that window by the operator is saved here.
LayoutSnapshot = { settings: LayoutSettings; screen: Area; area: Area; aspects: Aspect[];
                   detectors: Detector[]; rows; columns; tiles: { key; label; live; visible; title; live_kind; live_kind_by }[] }  // the last three as on ShopRow
// screen: the primary screen's work area (the screen minus the taskbar) in physical pixels, asked once when the service starts;
//   1920 x 1080 until that answer comes (about a second) and when Windows cannot be asked.
// area: x, y, width, height of the settings when width and height are both set, otherwise screen.
// rows, columns: the grid for the tiles. A side set in the settings is kept, a side at 0 grows to fit the tile count;
//   with both at 0, the column count that shows the biggest video of `aspect` in `area` (gap between cells, a 22 px caption per tile; the fewest columns on a tie).
//   While the mpv window runs, the grid is sized on its client area instead of `area`, as in Python.
// visible: false for a tile past rows x columns (tiles are counted in the order listed).

Wall = { settings: { rows; columns; gap; aspect; live_only }; detector: Detector;
         tiles: { key; label; live; visible; title; live_kind; live_kind_by; url: string | null;
                  cart_state: CartState | null; pinned_item_name: string | null;
                  audio_state: AudioState | null }[] }  // url: signed HTTP-FLV, expires
// cart_state and pinned_item_name are `cart.state` and `cart.pinned_item_name` of the same channel's ShopRow (null when `cart` is null), for the tile badge. The tiles of `GET /settings/layout` do not carry them.
// audio_state is `audio.state` of the same channel's ShopRow (null when `audio` is null), for the tile warning badge; the detail values stay on the row. The tiles of `GET /settings/layout` do not carry it.
```

## Detection behaviour

This section is the target behaviour of real detection. It matches the Python tool (`livestream_qc/mpv_retry.py`) unless it says otherwise.

### Job lifecycle

- One job per channel key. `POST /shops/:key/detection/start` creates it (`job_state: retrying`, `attempts: 0`) or, when one is already running, answers its current state without starting a second job.
- Each attempt resolves a stream URL, then checks that real frames arrive. A new attempt rebuilds the resolve request, so a cookie saved after the job started is used by the next attempt.
- `job_state` moves `retrying` (resolving) -> `waiting` (only after an `offline` verdict, until `next_check_at`, then back to `retrying`) -> `checking_image` (player or FFmpeg opened the stream, waiting for frames, at most 20 s) -> `playing` (frames seen; frames are checked again every 30 s). A stream that stalls, a closed player or an expired URL goes back to `retrying`, so the next live is caught.
- `POST /shops/:key/detection/start|stop` are for testing and one-off use. While the monitor runs it owns every job: a standalone start for a key outside the selection is stopped by the next pass (Monitor).
- `POST /shops/:key/detection/stop` ends the job (`stopping`, then `stopped`) and kills the player or FFmpeg it started. It works by key even when the channel is no longer in the channel list, and answers `stopped` for a key without a job; it never answers `404 SHOP_NOT_FOUND`.
- A job that cannot start its tool (player or FFmpeg not found, player failed to launch) ends in `job_state: error` with a `reason_code` (`tool_missing`, `player_failed`) and stops retrying; starting it again retries.
- The player is mpv.exe, or mpvnet.exe when only that is installed. A launched mpvnet needs `--process-instance=multi`, or it hands the URL to a window that already exists and the channel's own window never opens; every player gets its own `--config-dir` under the service's `runtime` folder.
- A job ending on its own releases its wall tile. `attempts` counts resolve attempts since the job started.

### Verdict rules

An attempt that resolves or opens a stream ends in a verdict, the channel `status`:

- `live`: real frames were seen.
- `offline`: the platform says the channel is not live (a `not_live` resolve failure, or yt-dlp's "not currently live").
- `no_signal`: the stream URL opened but no frames arrived within the 20 s check.
- `unknown`: any other failed resolve (no play URL, cookie, backend, network or tool problem).

Some outcomes record **no verdict**, as in the Python tool: a playing stream that stalls (no new frames for 30 s), a player window that was closed, and FFmpeg losing frames it had seen. The job goes back to `retrying` and the next attempt's outcome is the one that counts, so a live channel with one hiccup stays `live`.

Every verdict except `live` counts as a miss, failed resolves included. A channel that was `live` keeps reporting `live` until it has 2 consecutive misses; the 2nd miss reports the new verdict. A `live` verdict resets the miss count. `live_since` is set when the status becomes `live` and cleared when it leaves it.

While no job runs, `status` is `not_checked` and `checked_at`, `live_since` and `message` are null. While a job runs and has no verdict yet, `status` is `checking`. A job in `error` reports `not_checked`.

### Detection timing

The wait after an attempt depends on what it found. After an `offline` verdict outside a schedule window the wait grows with each consecutive `offline` verdict; every other outcome keeps its own delay.

| `offline` in a row | TikTok | Shopee |
| --- | --- | --- |
| 1st | 20 s | 60 s |
| 2nd | 20 s | 120 s |
| 3rd | 20 s | 300 s |
| 4th | 60 s | 300 s |
| 5th | 120 s | 300 s |
| 6th and later | 300 s | 300 s |

Other outcomes keep their delay: another failed resolve 5 s (TikTok) or 15 s (Shopee), `no_signal` 3 s, an unexpected exception waits as described in "Unlike the Python tool" below.

- The count goes back to zero when the channel is observed `live`, while the channel's brand has an on-air schedule (the same signal as the live kind; the wait is then always the 1st delay), and when the job restarts. A failed resolve that is not `offline` neither advances nor resets it.
- A long wait is slept in chunks of the 1st delay and ends early when the brand goes on air or the job stops, so a schedule that starts is not missed.
- While the job sleeps after an `offline` verdict, `job_state` is `waiting` and `next_check_at` is the time the wait ends. `next_check_at` is cleared when the next attempt starts or the job ends. `attempts` still counts attempts.

### Unlike the Python tool

These choices are deliberate; everything else in this section is Python behaviour.

- FFmpeg or mpv missing is a job in `error` with `reason_code: tool_missing`. In Python a missing FFmpeg makes every grab fail and the job loops on `no_signal`. The tool of the selected detector is checked before every attempt, so a missing one ends the job before any resolve (Python checks mpv once, when the job starts).
- A job in `error` has `message: null`. Python keeps a Vietnamese text there; here the admin writes the text from `job_state` and `reason_code`, and the service never sends operator prose in `message`: `message` is `null` in every state.
- An unexpected exception in one attempt is `unknown` / `internal_error` and the job keeps retrying after its normal delay; when it repeats, the wait grows to 30 s, then 60 s, and returns to normal after an attempt that does not fail. In Python an exception inside the resolve is caught and the job retries as usual, while one elsewhere ends the job's thread; the 30 s / 60 s backoff is new.
- A Shopee channel whose cookie failed (`cookie_missing`, `cookie_invalid`, `cookie_store_unreadable`) twice in a row with the same stored cookie stops retrying and waits, checking the stored cookie every 5 s, until it changes; the 2 misses are the ones the live grace rule needs. Python retries every 15 s.
- Stopping a job forgets its frame: `frame_url` is `null` and `GET /shops/:key/frame` is `404 FRAME_NOT_FOUND` until the next start finds one.
- A cookie file that cannot be read while a job runs is no verdict for a channel with a stored cookie (`cookie_store_unreadable`, as above); the channel list itself is in memory and cannot fail to read.
- The monitor starts its jobs with the 2 s pause between starts only, not after the last one, and it keeps the keyed selection of a channel (Monitor).
- `POST /monitor/start` with `keys: []` monitors no channel; Python answers 400 ("Chưa chọn kênh nào").
- `POST /backend/sync` answers `200` with `error` set when a read fails; Python answers 502.
- `live_only` lists only live tiles; Python also lists the others with `visible: false`.
- `screen` is read once when the service starts; Python reads it on every call. A resolution or taskbar change shows after a restart of the service.
- A stop waits at most 5 s for the processes of a job to end before it answers (`POST /shops/:key/detection/stop`, `POST /monitor/stop`); a process still running after that is left to the kill already asked for. Python does not wait.
- After frames are lost or the player exits, the next attempt waits 3 s. Python resolves again at once, so a player window the operator closes would reopen with no pause.
- `show_mpv` defaults to `false` (Python `true`): operators watch on the browser wall, and a hidden player costs no window.
- `reason_code` itself, and the `cancelled` outcome, do not exist in Python.

Wait before the next attempt, by platform (a backend channel counts as `shopee`):

| After                                      | tiktok | shopee |
| ------------------------------------------ | ------ | ------ |
| `offline` verdict (platform says not live) | 20 s, longer in a row (Detection timing) | 60 s, longer in a row |
| any other failed resolve                   | 5 s    | 15 s   |
| `no_signal` (opened, no frames)            | 3 s    | 3 s    |
| frames lost or the player exited           | 3 s    | 3 s    |

### Resolve budget

- One resolve has one budget (25 s unless a caller sets another). Every HTTP request of it shares that budget: each hop of a redirect chain, and for a backend channel the first try, the wait for a 401 token refresh and the retry together. A job that is stopped aborts all of them at once.
- TikTok is the exception, as in the Python tool: when the room API fails, yt-dlp gets a whole budget of its own, so a TikTok resolve can take up to two budgets. A room API that used up its time never starves the fallback.
- A resolve the caller aborted ends as `cancelled`. It says nothing about the channel: no verdict, no log, and the backend play URL answer is neither cached nor counted in a failure streak.
- A yt-dlp run killed at its timeout is reported as `yt-dlp timed out`.
- yt-dlp and FFmpeg are looked up in the `tools` folder of the data folder, then (installed copy) the `tools` folder beside the executable, then on PATH; none found is `tool_missing`. The installer ships FFmpeg (a pinned LGPL build) in that `tools` folder, and mpv 0.42.0 in the `mpv` folder beside the executable, which the player lookup checks first; yt-dlp is not shipped. At most 2 yt-dlp processes run at once, and a run that waits for a free slot spends its budget while it waits.

### Shopee live status without a stream

A manual Shopee row with a `shopee_user_id` gets its live status from the public ongoing-live lookup (the one the cookie flow already uses first), which needs no cookie. The stream URL needs the Seller Center session info, which does need one, so without a usable cookie the row shows the status but has no picture.

- **Not live** (the lookup finds no ongoing live): the normal `offline` / `not_live` verdict, `job_state: waiting` and the offline back-off of Detection timing.
- **Live, and no cookie is stored**: `status: live`, `reason_code: cookie_missing`, `title` and `live_kind` from the lookup's title (the live kind rules apply as for any title), `job_state: waiting` with `next_check_at` 60 s ahead (the job checks the lookup again at that constant cadence; no detector, mpv or FFmpeg is started), `audio: null`, `frame_url: null` (the frame of an earlier run is forgotten and none is taken), `message: null` as always. The admin writes the text from `reason_code`: a Seller Center cookie is needed to see the picture.
- **Live, and Seller Center refuses the stored cookie** (or the stored cookie has characters a header cannot carry): the same row with `reason_code: cookie_invalid`. The service remembers the cookie it saw refused (in memory) and does not send it again while the stored value is unchanged; a changed cookie is tried at once.
- **Detector check.** The availability check of the selected detector runs before every attempt, status-only rows included, so with no mpv or FFmpeg installed a cookie-less live also ends in `job_state: error` / `tool_missing`.
- **Mpv window.** A live row without a stream is not drawn as a live tile.
- **Cart.** The session id of the lookup is the id the cart check needs, with the row's shop id, so a live row with a `shopee_shop_id` has its `cart` polled as for any live row (Live cart); the cookie is not needed.
- **Wall.** The row is not a wall tile of `GET /wall`, which lists the live channels that have a stream to play; `GET /settings/layout` keeps listing it as a running job.
- **Lookup failure** (network, bad body, a non-ok answer): `unknown` / `lookup_failed` or `platform_unreachable`, retried after 15 s, as today. A row without `shopee_user_id` and without a cookie stays `unknown` / `cookie_missing` and waits for a cookie.
- Once a cookie resolves the stream, the row behaves as before: `checking_image`, `playing`, `audio`, `frame_url`.

### Reason codes and the verdict table

`reason_code` says why a row is not live (`null` when there is nothing to explain; the one exception is a live Shopee row without a stream, below). The service exposes codes only; the admin owns the operator text and the next step (for `cookie_missing` and `cookie_invalid`: update the cookie).

| `reason_code`             | Meaning                                                              |
| ------------------------- | -------------------------------------------------------------------- |
| `not_live`                | The platform says the channel is not live                            |
| `no_stream_url`           | Live, but no playable stream URL was found                           |
| `cookie_missing`          | The Shopee channel has no stored Seller Center cookie (on a `live` row: the live is known, its stream is not) |
| `cookie_invalid`          | Seller Center refused the stored cookie; the operator must update it (on a `live` row: as above) |
| `cookie_store_unreadable` | `shopee_cookies.json` cannot be read; updating a cookie would fail the same way, so the operator is not asked to |
| `seller_center_no_access` | The Seller Center account cannot reach this channel                  |
| `invalid_live_url`        | Never produced now that `live_url` is gone; kept in the enum                             |
| `missing_user_id`         | A Shopee channel has no `user_id`                                    |
| `lookup_failed`           | The ongoing-session lookup failed                                    |
| `platform_unreachable`    | The platform or yt-dlp could not be reached or answered badly        |
| `backend_not_connected`   | A backend channel, and the service has no backend session            |
| `backend_error`           | livestream-backend refused or failed the play URL request            |
| `unsupported`             | No resolver for this channel                                         |
| `tool_missing`            | mpv, FFmpeg or yt-dlp is not installed                               |
| `player_failed`           | The player could not be launched                                     |
| `no_frames`               | The stream opened but showed no frames                               |
| `internal_error`          | An unexpected error ended the attempt                                |

Failed resolve (`ResolveFailureCode`) to `status` / `reason_code`:

| Resolve failure                                | `status`  | `reason_code`             |
| ---------------------------------------------- | --------- | ------------------------- |
| `not_live`                                     | `offline` | `not_live`                |
| `no_play_url`                                  | `unknown` | `no_stream_url`           |
| `missing_cookie`                               | `unknown` | `cookie_missing`          |
| `invalid_cookie`                               | `unknown` | `cookie_invalid`          |
| `seller_center_auth_failed`                    | `unknown` | `cookie_invalid`          |
| `seller_center_no_access`                      | `unknown` | `seller_center_no_access` |
| `invalid_live_url`                             | `unknown` | `invalid_live_url`        |
| `missing_user_id`                              | `unknown` | `missing_user_id`         |
| `ongoing_lookup_failed`                        | `unknown` | `lookup_failed`           |
| `shopee_request_failed`                        | `unknown` | `platform_unreachable`    |
| `ytdlp_failed`, text says "not currently live" | `offline` | `not_live`                |
| `ytdlp_failed`, yt-dlp not installed           | `unknown` | `tool_missing`            |
| `ytdlp_failed`, anything else                  | `unknown` | `platform_unreachable`    |
| `backend_not_connected`                        | `unknown` | `backend_not_connected`   |
| `backend_error`                                | `unknown` | `backend_error`           |
| `unsupported`                                  | `unknown` | `unsupported`             |
| `cancelled`                                    | none      | none (the job was stopped; never shown) |

A manual Shopee row with a `shopee_user_id` never resolves to `missing_cookie` while the public lookup answers: see "Shopee live status without a stream".

Other outcomes: a `shopee_cookies.json` that cannot be read (`COOKIES_FILE_UNREADABLE` while the job builds its request) is `unknown` / `cookie_store_unreadable`, never `cookie_missing`; no frames in the 20 s check is `no_signal` / `no_frames`; a missing player or FFmpeg is `job_state: error` / `tool_missing`; a launch failure is `job_state: error` / `player_failed`; an unexpected exception is `unknown` / `internal_error` and the job keeps retrying after its normal delay.

### Lifecycle rules

- A manual or brand TikTok channel that a sync no longer lists (deleted, deactivated, or out of the account's brands) is handled like a Shopee Open API channel below: its job ends within 30 s and its player is killed. A rename on the backend changes only the label: a Shopee key is the user id and a TikTok key is the username, so neither changes.
- A Shopee Open API channel has no edit to hook: its job ends when the backend session it started under ends (`DELETE /backend/session`, a push of another account, a refused refresh; newer tokens of the same account keep it), and, for any channel, when it disappears from a sync. Every job checks both on each attempt and on each 30 s watch tick, so such a job ends within 30 s.
- A job rebuilds its resolve request on every attempt from the channel as it is then; when the channel no longer exists the job stops.
- `stop` works by key, whether or not the shop still exists.

### Detectors

The `detector` setting picks how a job tells that a stream shows real frames; a change restarts the running jobs (`PUT /settings/layout`). `mpv` is the default.

- **mpv**: keeps a player on the stream and asks it over its IPC pipe how many video frames it has shown (`estimated-frame-number`). The first frame must come within 20 s (asked once a second; a slow pipe answer does not stretch the window); then every 30 s the count must have grown, or it is a stall. A stall, or a player that exited, records no verdict and the job resolves again. A frame picture is saved with `screenshot-to-file` at the first frame and every 30 s, to a temp file and then renamed. In the first-frame window an IPC error or timeout counts as 0 frames; while playing an IPC error or timeout is unknown, not a stall (an mpv error reply to the count counts as a definite 0 and is not retried): the check is asked again up to 2 more times, 5 s apart, and only three unanswered requests in a row end the run as lost frames (a count that did not grow, or a player that exited, ends it at once; a stop always does). The first retry that saves a run is logged, once per run. A player that exits is noticed at once (Python: at the next 30 s check): before its first frame that is `no_signal` without waiting out the 20 s, later it is lost frames. While it plays, every 30 s check that finds growth reports live again, which moves `checked_at` and `frame_url` (Python reports live once, at the first frame, and only refreshes the picture after). The service logs why a player ended without a frame (its exit code or the IPC failure).
- mpv command line: `--config-dir` (a folder per channel under `runtime`), `--no-terminal`, `--input-ipc-server` (a new pipe name per launch), `--keep-open=no`, `--title`, then the URL. With `show_mpv` off the player has no window: `--vo=null --ao=null`, plus `--media-controls=no` when it is the bundled mpv or reports version 0.42 or later (older builds refuse the option). With `show_mpv` on and `enabled` on, mpv.exe draws into its tile of the mpv window (`--wid`); otherwise, or when that window cannot start, it opens its own window with `--force-window=yes`. mpv.net is launched with `--process-instance=multi`; it ignores `--vo=null`, so hidden it is muted and still opens its window (as in Python).
- mpv audio filter: every launch adds `--af=@lvl:lavfi=[astats=metadata=1:reset=100]` (hidden and shown alike) so the level can be read (Audio level).

### mpv window

As `MpvLayout` and `ContainerWindow` of the Python tool: one desktop window, "Monitor Livestream - mpv", holds every shown mpv as a grid tile.

- A channel gets a tile when its job starts and loses it when the job ends, as `MpvLayout.join` / `leave` in Python: `○  chờ live` while the job resolves, waits or retries, and the video once its mpv draws into it (mpv.exe only; mpv.net cannot draw into another window and floats). The window opens with the first tile when the detector is mpv and `show_mpv` and `enabled` are on, otherwise with the first shown player.
- Tiles are the channels whose job runs, live first, then in the order the jobs started (`live_only` keeps only live ones), placed by the grid rule above on the window's client area with `gap`; a tile past rows x columns is hidden. A minimized window keeps the last client area. The window and `LayoutSnapshot` list the same running jobs. Each tile has a 22 px caption: `●  LIVE   <label>` or `○  chờ live   <label>`.
- A tile whose channel has a `live_kind` shows a small badge at the right end of its caption strip: `AI` or `Người`, by the rules of "Live kind"; no badge while the kind is `null`.
- The window is shown only while the detector is mpv, `show_mpv` and `enabled` are on and a tile is visible. It opens at `x`, `y`, `width`, `height`, maximized when width or height is 0, and stays on top with `ontop`.
- A move or resize by the operator is saved to the settings 0.8 s after it settles (all 0 when maximized), and the window is not moved back by the save. A size under 200 x 150 is not saved. Closing the window minimizes it; monitoring goes on.
- A setting change other than `detector` or `show_mpv` does not restart players: a player started before `enabled` changed keeps its window mode until it restarts (as in Python).
- The window is a hidden Windows PowerShell process hosting WinForms, tracked with the players and stopped with the service.
- The player is looked up once and remembered (a missing one is looked for again after 30 s, and after a failed launch). No mpv is `job_state: error` / `tool_missing`; a launch that fails is `error` / `player_failed`. Stopping a job closes its IPC and kills the player with its process tree before the stop answers.
- **ffmpeg**: grabs a frame every 30 s, no player stays connected. The same invocation also measures the sound (Audio level).

### Monitor

`POST /monitor/start` keeps one detection job per selected channel, as `monitor.py` does. The selection (platforms, and keys unless `null`) is kept in `monitor.json` in the data folder while the monitor runs, so a service restart resumes it (unlike Python).

- A pass runs at once and then 5 s after the previous one ended; passes never overlap. It starts a job for every selected channel the monitor has not started yet, 2 s apart, and stops the job of every channel that is no longer selected or no longer listed (the next rule).
- A second `POST /monitor/start` replaces the selection and applies at once; it cuts a start queue short.
- The monitor owns every detection job while it runs. A job already running for a selected channel (started by hand) is adopted: it is kept, and stops with the monitor or when its channel leaves the selection. Every pass also stops each running job whose key is not wanted, also one the monitor never started (a standalone `POST /shops/:key/detection/start`); a start or an update stops them in its first pass. Nothing outside the selection is stopped while the channel list is unsettled and the selection is whole platforms (`keys: null`); with listed `keys` the selection is known, so jobs outside it stop at once, and a listed key of an unselected platform is kept until the list settles. A job outside the selection keeps running after `POST /monitor/stop`.
- A job that ends on its own (`error`) or that the operator stops by hand is not started again by the monitor until its channel leaves the selection and comes back, or the monitor is started again, as in Python.
- `POST /monitor/stop` stops every job the monitor started or adopted before it answers; other jobs are left running.
- A channel list that is empty because no sync and no `channels.json` has supplied one yet stops nothing the monitor started; the monitor only stops the job of a channel the list has dropped after a successful sync.
- `keys` in `MonitorState` come sorted.
- `monitor.json` is written on `POST /monitor/start`, on every change of the selection (keys removed after a backend session change) and removed on `POST /monitor/stop`; a service shutdown leaves it. At start the service runs the monitor with the saved selection. Manual and brand TikTok channels start at once from the cached `channels.json`; Shopee Open API channels are not in the channel list until the admin pushes the session. Until the first successful sync after start the keys are kept (then the rule below removes the unlisted ones). Unknown platforms and empty, duplicate or non-string keys are dropped on load (logged once); a keyed file whose keys are all dropped restores with `keys: []`, as when every key is removed. A `monitor.json` that cannot be read, whose `platforms` or `keys` is not a list, or that names no known platform is logged once and the service starts without a monitor; the file is not overwritten until the next `POST /monitor/start` or `POST /monitor/stop`.
- When the backend session changes (another account, a forget, or a new login after one), the first pass that completes once the new session's first sync has landed removes from `keys` every selected channel the channel list no longer has, so `GET /monitor` stops counting it and it does not come back by itself. Until that sync lands nothing is removed, so a channel the new account also sees is kept. A forget lists no backend channel, so a pass that runs between a logout and the next login removes them all, also when the same account logs in again. The same pass starts again every monitored backend channel that is still listed (their jobs ended with the old session). A manual or brand TikTok channel leaves `keys` only when a successful sync no longer lists it (the channel list is kept across a forget, so a logout alone removes none of them); a selection with `keys: null` has nothing to remove. When every key is removed the monitor keeps running with `keys: []` and watches nothing until the next `POST /monitor/start` or `POST /monitor/stop`.
- Keys of manual and brand TikTok rows never change while the row exists, so a keyed selection stays valid; a channel the list drops leaves `keys` by the rule above. A selection with `keys: null` already includes every channel.

### Live kind

`live_kind` says who hosts a channel's live, and `live_kind_by` what decided it. The first rule that applies wins:

1. A channel whose brand has a schedule on air (a `backend` channel, or a `manual` or `brand_tiktok` row with a `brand_id`) (the same window as `on_air_schedule_id`) is `ai`, by `schedule`, whatever its title says and with or without a running job: every live the backend schedules is an AI live.
2. A `title` that matches an AI title rule is `ai`, by the id of that rule.
3. Any other `title` is `human`, by `title`.
4. Without a schedule and a title both fields are `null`.

AI title rules (case-insensitive, after trimming and collapsing whitespace); each is one entry with its examples in `src/common/live-kind/live-kind.rules.ts`, and a new title format is a new entry there:

| Rule id | Title format | Example |
| --- | --- | --- |
| `ai-livestream-prefix` | starts with `AI Livestream` (anything may follow, but not a letter or digit glued to it) | `AI Livestream - Lix - 23.11` |
| `brand-live-date-ai` | `{brand} LIVE_{day}.{month}_AI` | `POSY LIVE_23.11_AI` |

`title` is what the platform returned on the job's last successful resolve (TikTok room API, Seller Center session info, backend `play_url`). A stream found by yt-dlp has no title. The job clears it when an attempt finds the channel not live, so a live that ended keeps no title; a backend channel is still labelled by its on-air schedule. Ids of rules in use are never renamed.

### Live cart

For a live, the service tells the operator what is in the cart, which product is pinned, and how the cart differs from the item set the backend applies. The facts come from livestream-backend `GET /brands/{brand_id}/livestream/session_cart?session_id=` or `GET /live-qc/session_cart?shop_id=&session_id=` (their contract is in the backend handover note); the service never reads Shopee for this.

- **Scope.** Shopee Open API channels (`source: "backend"`, polled with their own brand through `GET /brands/{brand_id}/livestream/session_cart`) and manual Shopee rows that have a `shopee_shop_id` (polled through `GET /live-qc/session_cart?shop_id=&session_id=`; the brand is not used) are checked. `cart` is `null` for every other row (manual Shopee rows without a shop id, TikTok rows), and `null` means "not checked for this channel", never "empty cart".
- **When.** A channel is polled only while its detection job sees it live (`status: "live"`, job running), every 90 s. The cart timer is per channel: it starts when the job first reports live and is owned by the cart poller, not by the backend sync loop, so each live job has its own timer, which stops with the job. The first poll runs at once when the job reports live. When the channel is no longer live, the job ends or the backend session ends, `cart` goes back to `null` at once and the next live starts fresh. Reads of `GET /shops` never poll (Reads have no side effects).
- **Session id.** The id polled is the unmasked one of the resolve that found this live; never the masked value the API shows, and never a schedule's session id unless it is the resolved one. For a backend channel it comes from the backend `play_url` answer; for a manual Shopee row it is the numeric Shopee session id of the Seller Center ongoing-live lookup (the one `sessionInfo` then confirms as live), the public lookup finds it without a cookie, and with a cookie `sessionInfo` then confirms it as live. A live that was not resolved that way (resolve failed, a stream found by another route) is not polled (`cart` stays `null`). When the resolved session id changes while the job stays live, `cart` and the empty counter reset (`cart` is `null` until the first good poll of the new id).
- **Not checkable.** A `400` (manual `SPIM-` or non-numeric session id) or `403` (out of the account's scope) for a session id, and on the shop route a `404` (no accessible active brand holds that shop) or `409` (several accessible brands hold it), means that id cannot be checked: `cart` is `null` (a cart already held is cleared) and the service does not poll that id again. Polling resumes only with a new session id or a new live, by design: a transient `403` waits for that. A `401` follows the existing token refresh / `BACKEND_NOT_CONNECTED` path and counts as a failed poll.
- **State.** `cart.state` is decided by the last good poll:
  - `empty`: the backend said `is_live` with `cart_count` 0 on 2 consecutive polls. The first empty poll alone gives a non-null `cart` with `count` 0 and `state: "unknown"`, which hides the moment right after a live starts or an item set is applied; `empty` can therefore appear at the earliest about 90 s after the first empty poll;
  - `missing_items`: `compared` is true, `cart_count` is above 0 and `missing_item_ids` is not empty;
  - `ok`: a usable measurement that is neither, including an mpv window still filling (the values so far are shown; `clipping` needs two loud samples as below, `silent` waits for a full window);
  - `unknown`: no usable audio, so no warning is raised on a guess: no audio track, or the measurement keeps failing. Then `mean_db` and `peak_db` are `null`. An audio-less stream is `unknown`, never `silent`.
- **Failed poll.** A network error, a `502` from the backend, a `401`, a refused or expired backend session, and a poll where the backend answers `is_live: false` all behave the same: `cart` is not cleared, the last good values stay, `state` becomes `unknown` and `checked_at` keeps the time of the last good poll, so the admin can show how old the data is. None of them counts towards the 2 empty polls, and each resets that count. Before the first good poll `cart` stays `null`. The next good poll restores the state.
- **`compared`.** Copied from the backend. When it is `false`, `missing_item_ids` and `extra_item_ids` are `[]` and must not be read as "nothing is missing".
- **`truncated`.** The backend's `truncated` is not exposed. The backend answers a truncated poll with `compared: false` and empty `missing_item_ids` / `extra_item_ids`; the service copies them. A truncated poll is a good poll, so it can be `ok` but never `missing_items` or `empty`; `count` is then a lower bound.
- **Memory only.** The cart is never written to `channels.json`, `monitor.json` or any other file. It is dropped with the Shopee Open API channels (account switch, `DELETE /backend/session`, a refused refresh), with the job of a manual row, and on a service restart.
- **Item set.** The set compared against is the backend's choice (the brand's active item set, else the set of the brand's latest active schedule holding this session); the service does not choose or send one.
- **Pin.** `pinned_item_id` and `pinned_item_name` are `null` when nothing is pinned or when the backend could not read the pin; the admin cannot tell the two apart.
- **Ids** are strings, in the backend's order, without duplicates.

### Audio level

For a live, the service tells the operator whether its sound is silent or clipping. It measures with the process the detector already runs (no extra connection to the platform) and shows a warning only; there is no live level bar. The key names and value formats below were checked on the bundled mpv 0.42 and FFmpeg 7.1 with local test files.

- **Scope.** Every channel with a running job whose `status` is `live`, under either detector. `audio` is `null` for a channel with no running job or that is not live (cleared when the job ends or leaves `live`; kept while it only waits out a retry inside the live grace), and on every service restart. It is memory only, never written to a file.
- **Units.** `mean_db` and `peak_db` are dBFS (0 = digital full scale, lower is quieter), and -120 is the lowest value reported. Both detectors map a level at or below the digital-silence floor to -120: mpv's `-inf`, and FFmpeg's `-91.0` (its `volumedetect` never prints less) become -120, so one threshold rule serves both.
- **State.** `audio.state` is decided by the thresholds of `PUT /settings/layout` (`audio_silent_mean_db`, default -60; `audio_clipping_peak_db`, default -1):
  - `clipping`: at least two loud samples, a sample being loud when its peak is at or above `audio_clipping_peak_db` (mpv: 2 of the last 5 polls; FFmpeg: 2 consecutive samples; see the detector rules below). One loud sample alone never shows `clipping`, because loudly mastered audio touches the threshold in a single frame. It wins over `silent` if both hold (loud samples inside an otherwise silent window are the more urgent warning). `peak_db` always shows the highest peak of the window (mpv) or the latest sample (FFmpeg), so it can be at or above the threshold while the state is not yet `clipping`;
  - `silent`: the window `mean_db` is below `audio_silent_mean_db`, over a full window (the sustained rule of the detector, below);
  - `ok`: a usable measurement that is neither;
  - `unknown`: the live has no usable measurement: no audio track, the measurement failed or timed out, or the sustained window is not yet filled with samples. Then `mean_db` and `peak_db` are `null` and no warning is raised on a guess. An audio-less stream is `unknown`, never `silent`.
- **mpv detector.** The player carries the filter `@lvl:lavfi=[astats=metadata=1:reset=100]` (astats passes the audio through unchanged, so the sound of a shown player is not affected); astats restarts its statistics every 100 audio frames (about 2.5 s), so a poll sees a short rolling accumulation instead of a single 25 ms frame (which reads -inf in every pause of speech). The job reads `af-metadata/lvl` through the existing IPC client every 2 s (`lavfi.astats.Overall.RMS_level` and `lavfi.astats.Overall.Peak_level`, strings in dBFS or `-inf`) while the player plays. The window is the last 10 s (5 polls); `-inf` is converted to -120 before averaging, `mean_db` is the power mean of the polled RMS levels and `peak_db` the highest polled peak. Samples belong to one player process: a detector restart (a `detector` or `show_mpv` change) or an mpv restart inside the live grace starts a new window. While it fills, the state is `ok` with the values so far; `silent` needs the full 10 s window below the threshold, `clipping` needs at least 2 polls of the window (at most the last 5) at or above the peak threshold, also while the window is still filling; the two polls need not be adjacent. The error `property unavailable` means no audio track (mpv has built no audio chain) and is `unknown` once it has lasted 10 s; an IPC error or timeout of an audio poll is skipped without touching the frame-count check (it never counts as lost frames).
- **ffmpeg detector.** The 30 s grab cycle adds the sound to its frame grab: one invocation, `-map 0:v:0 -frames:v 1 <frame> -map 0:a:0? -af volumedetect -t 3 -f null -` (the first video and the first audio stream only), so the audio window is the first 3 s of the same input. The grab's timeout is the 20 s image timeout plus that 3 s window. A grab that exits non-zero but wrote a non-empty frame still counts as a frame, with `audio` `unknown`: audio trouble never breaks live detection. `mean_db` and `peak_db` are `mean_volume` and `max_volume` of its stderr (0.1 dB steps; -91.0 or less is -120, see Units). The values always show the latest sample; only `state` lags. A stream without audio prints no `mean_volume` line and is `unknown`. Sustained rule: `clipping` needs two consecutive samples at or above the peak threshold, and the first loud sample gives `ok` (a loud sample proves there is sound), whatever the previous state; `silent` needs two consecutive samples below the threshold (60 s), and the first one gives `ok` (also right after a `clipping` sample, so a lagging state never claims clipping with a peak below the threshold), because a 3 s sample can fall in a pause. A failed grab (no frame) ends the detector run; the live grace then ends the live and `audio` becomes `null`, so no stale badge outlives it.
- **Window mode.** `show_mpv` changes nothing: the filter works with a shown mpv.exe and a hidden one. mpv.net was not checked; if it exposes no `af-metadata`, its channels stay `unknown`.
- **Settings.** The thresholds are read at every evaluation, so a change applies to the next poll or grab; no job restarts. Bounds: `audio_silent_mean_db` -120..-30 (-120 is the floor of the scale, and above -30 normal quiet speech would raise warnings); `audio_clipping_peak_db` -20..0 (0 is full scale, and below -20 ordinary levels would warn). Both are integers.

### Wall tile rule

As in the Python tool, a channel has a wall tile only while its job runs (`retrying`, `waiting`, `checking_image` or `playing`). A channel without a running job is not in `tiles` of `GET /settings/layout` or `GET /wall`. Live channels come first, then the others in the order their jobs started; with `live_only`, only live ones are listed. A tile of a channel that no longer exists is not listed. `GET /wall` narrows this list further to live channels that have a stream (see Wall); `GET /settings/layout` keeps the full list, as it previews the desktop mpv window.

### Wall

- `GET /settings/layout` lists tiles by the wall tile rule above. `GET /wall` lists only the live ones that have a resolved stream URL (a live Shopee row without a cookie is not one), in the same order, so the admin count of channels is the number of live channels; `visible` is the one the layout gives the tile. A channel that just dropped stays listed until its live status ends (the live grace). Every tile of `GET /wall` has the stream URL its job resolved last, never `null`; the read never resolves.
- `POST /wall/:key/refresh` resolves a new URL now, for any existing channel, with or without a job. Callers that arrive while a resolve of the same key runs share it. A running job keeps the new URL for the next viewers. When nothing resolves (not live, a failed lookup, an unreadable cookie file), the answer is `502 STREAM_UNAVAILABLE`.

### Reads have no side effects

No `GET` makes a network call or starts a process. `GET /shops`, `GET /shops/:key`, `GET /shops/:key/frame`, `GET /settings/layout`, `GET /wall`, `GET /monitor` and `GET /backend/status` only read what the service already holds (files, the channel list and backend sync it did on its own schedule, the detection state in memory). Work that reaches outside the service happens only on a write (`POST` / `PUT` / `DELETE`), from a job, or from the sync loop.

## Pages and the APIs they need (consumer side)

All pages sit in a `live-qc` nav group, each on its own route. Each page polls only what it shows, every 5 s unless noted.

| Page (route)                                       | Shows                                                                                           | APIs                                                                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Channels `/dashboard/live-qc/channels`             | channel list from the backend (`GET /live-qc/channels`: platform, name, brand, source, active switch), merged with the live state of the service by `channel_id` (Admin join), with a warning icon when `audio.state` is `silent` or `clipping`; filters, start/stop monitoring for all or ticked channels | backend `GET /live-qc/channels`; service `GET /shops`, `GET /monitor`, `POST /monitor/start`, `POST /monitor/stop`; admin edit/delete: backend `PATCH` / `DELETE /live-qc/channels/{id}` |
| Channel detail `/dashboard/live-qc/channels/:key`  | tabs: overview (status, frame, cart and pinned product from `cart`, the sound state and its mean and peak dB from `audio`, start/stop detection), session & schedules, config (edit name/brand/active and delete for manual rows, admin only; refresh cookie for a Shopee manual row) | `GET /shops/:key`, `GET /shops/:key/frame`, `POST /shops/:key/detection/start\|stop`; backend `PATCH` / `DELETE /live-qc/channels/{id}` (`channel_id` of the row); `POST /shopee/seller-account` to refresh an expired cookie |
| Add channel `/dashboard/live-qc/channels/new`      | admin only: a TikTok username, or a Shopee cookie (the admin calls the service first, then the backend with the ids it returned) | brand_tiktok rows are read-only. TikTok: backend `POST /live-qc/channels`. Shopee: service `POST /shopee/seller-account`, then backend `POST /live-qc/channels` with `{platform: "shopee", shopee_user_id, shopee_shop_id, username, name, brand_id}`. The cookie is never sent to the backend |
| Live wall `/dashboard/live-qc/wall`                | grid of live streams played with `mpegts.js` (FLV), sound on one tile at a time; a badge on a tile from `cart_state` (and the pinned product name); a warning badge from `audio_state` when it is `silent` or `clipping` | `GET /wall`; on a player error or a 15 s stall, `POST /wall/:key/refresh` with backoff                                        |
| Settings `/dashboard/live-qc/settings`             | detector (mpv/ffmpeg), the two audio thresholds, mpv window grid and position, live-only, preview                         | `GET /settings/layout`, `PUT /settings/layout`                                                                                |
| Backend connection `/dashboard/live-qc/connection` | the backend session the admin pushed (masked email, role, counts, error), sync button | `GET /backend/status`, `POST /backend/sync`; `PUT` / `DELETE /backend/session` run from the admin's auth flow (Backend session) |

Frontend setup the consumer adds:

- the default base URL `http://127.0.0.1:8765` in code; `VITE_LIVE_QC_URL` in a local `.env` only overrides it. No Dockerfile, CI workflow or deployment changes.
- a dev proxy entry in `vite.config.mts` that keeps the browser `Host` (`changeOrigin: false`)
- a second axios instance without the admin's bearer-token interceptor; it sends the service token from pairing instead and offers pairing again on `401 UNAUTHORIZED` (Security)
- an install/update banner on every Monitor Livestream page: `GET /health` failing, or answering without `product: "live-qc"` (another program holds the port), means the service is not running (show the installer download link); `version` below the admin's minimum service version means it must be updated
- a `src/modules/live-qc` module
- the `mpegts.js` dependency

All pages sit under one parent nav item, "Monitor Livestream", and are open to any logged-in user (not `superAdminRoute`).

## Changelog

- v1 + offline back-off: `JobState` gains `waiting` and `ShopRow` (so `ShopDetail`) gains `next_check_at` (ISO string or null). A job that waits after an `offline` verdict reports `waiting` instead of `retrying`; the wait grows 20 s / 60 s / 120 s / 300 s (TikTok) and 60 s / 120 s / 300 s (Shopee) while the channel is outside its schedule window (Detection timing). Regenerate the consumer types.

- v1 + channel table: a failed channel read no longer blocks brands and board; the live kind follows the brand schedule of any channel; channels come from livestream-backend (`GET /live-qc/channels`, read with the brands) instead of `shops.json`, which is no longer read; the last good list and its owner `user_id` are cached in memory and in `channels.json`, kept across a forget and cleared by a push of another user. `ShopRow.source` becomes `manual` | `brand_tiktok` | `backend` (`local` removed), `ShopRow` gains `channel_id`, `ShopDetail.config` loses `live_url`. Keys: `tiktok_<username>`, manual Shopee `shopee_<shopee_user_id>`, Shopee Open API unchanged. `POST /shops`, `PUT /shops/:key` and `DELETE /shops/:key` are removed; `POST /shopee/seller-account` is new (cookie at most 4096 characters; validates with Seller Center, stores the cookie on this machine, returns the account). New code `502 SELLER_CENTER_UNAVAILABLE`; `SHOPS_FILE_UNREADABLE`, `SHOP_ALREADY_EXISTS` and `BACKEND_SHOP_READ_ONLY` are no longer returned. `docs/openapi/live-qc.json` follows in the implementation commit. Regenerate the consumer types then.
- v1: all endpoints above. `/health` is real; every other endpoint returns sample data.
- v1 + Swagger: added `/docs` and the exported `docs/openapi/live-qc.json`. No shape changes.
- v1 + validation: request bodies are validated (`400 BAD_REQUEST`, unknown fields rejected). `detection/*`, `frame` and `wall/:key/refresh` return `404 SHOP_NOT_FOUND` for an unknown key. Response shapes are unchanged.
- v1 + local guard: `403 HOST_NOT_ALLOWED` and `403 ORIGIN_NOT_ALLOWED` on every route. Response shapes are unchanged.
- v1 + monitor platforms: `MonitorState` gains `platforms: Platform[]` (`[]` while stopped). Regenerate the consumer types.
- v1 + access model: the service takes no bearer token, so the document no longer declares a security scheme; the admin app defaults to `http://127.0.0.1:8765`. Response shapes are unchanged.
- v1 + same-origin writes: writes from the service's own origin (Swagger UI) are accepted. Response shapes are unchanged.
- v1 + null clears: in `PUT /shops/:key`, `null` clears `name`, `shop_id` or `live_url` (`user_id: null` only with a Shopee cookie, see the shape note), an omitted field stays unchanged, and `''` is rejected (`name: ''` was accepted before). `UpdateShopDto` marks those four fields nullable. Regenerate the consumer types.
- v1 + local shops: `GET /shops` and `GET /shops/:key` read local channels from `shops.json` in the data folder, with the same keys and labels as the Python tool. Backend channels stay sample data. Response shapes are unchanged.
- v1 + TikTok writes: `POST /shops`, `PUT /shops/:key` and `DELETE /shops/:key` write `shops.json` for TikTok shops (delete works for every local shop). A field of the other platform is rejected with `400 BAD_REQUEST`. Response shapes are unchanged.
- v1 + Shopee writes: `POST /shops` and `PUT /shops/:key` handle Shopee shops with a Seller Center cookie; `DELETE` drops a cookie no remaining shop uses. Cookie problems are `400 BAD_REQUEST` with a Vietnamese `detail`. Response shapes are unchanged.
- v1 + Vietnamese errors: every domain error and the `403` refusals carry a Vietnamese `detail` / `error.message`; codes are unchanged. Response shapes are unchanged.
- v1 + unreadable data files: a `shops.json` or `shopee_cookies.json` that cannot be read answers `500 SHOPS_FILE_UNREADABLE` / `500 COOKIES_FILE_UNREADABLE` with a Vietnamese `detail`, and the file is never overwritten. `PUT /shops/:key` documents `409 SHOP_ALREADY_EXISTS` (a rename onto a key another shop has). `PUT /settings/layout` rejects `null` for any field with `400 BAD_REQUEST`. Seller Center outages (5xx, 429, a 200 whose body is not JSON) are reported as unreachable instead of a rejected cookie; both stay `400 BAD_REQUEST`. Response shapes are unchanged.
- v1 + unreadable shops list: a `shops.json` whose `shops` value is present but not a list also answers `500 SHOPS_FILE_UNREADABLE` and is never overwritten; only a missing key or file reads as no shops. A Shopee `PUT` without `cookie` ignores `user_id: null` and keeps the stored user_id (Python tool behavior); clearing it needs a `cookie`. Response shapes are unchanged.
- v1 + Shopee link rules: a Shopee `live_url` must be an https address on `shopee.vn` or `shp.ee` (`400 BAD_REQUEST` otherwise, on `POST` and `PUT`; TikTok unchanged). A Shopee cookie value outside printable ASCII is `400 BAD_REQUEST` instead of being reported as an unreachable Seller Center. Routes that read `shops.json` list `500 SHOPS_FILE_UNREADABLE`, and `POST`/`PUT /shops` also list `500 COOKIES_FILE_UNREADABLE`, in the OpenAPI document. Response shapes are unchanged.
- v1 + backend login: `POST /backend/login` logs in to livestream-backend for real and refuses non-admin accounts with `400 BACKEND_LOGIN_FAILED`; `GET /backend/status` reports the masked backend and email; `POST /backend/logout` deletes the stored login; `POST /backend/sync` answers `400 BACKEND_NOT_CONNECTED` without a login. Response shapes are unchanged.
- v1 + backend sync: `GET /shops` and `GET /shops/:key` list the synced backend channels in place of the sample row, with today's schedules, `on_air_schedule_id` and `session`; `GET /backend/status` and `POST /backend/sync` report `synced_at`, `error`, `brands` and `schedules`; `POST /backend/login` syncs once before answering. Response shapes are unchanged.
- v1 + detection behaviour: documents the target job lifecycle, verdict rules, the reason code table, lifecycle rules, the wall tile rule and side-effect-free reads (Detection behaviour). `ShopRow` (so `ShopDetail`) and `DetectionState` gain a nullable `reason_code` (`ReasonCode` enum, always `null` for now). Regenerate the consumer types.
- v1 + stop by key: `POST /shops/:key/detection/stop` no longer reads shops and never answers `404 SHOP_NOT_FOUND` or `500 SHOPS_FILE_UNREADABLE`: it answers `stopped` for any key, so the job of a deleted channel can still be stopped. Response shapes are unchanged.
- v1 + persisted layout: `GET`/`PUT /settings/layout` read and write `mpv_layout.json` (Python-compatible keys, defaults and clamping). `PUT /settings/layout` documents `500 LAYOUT_FILE_UNREADABLE`; `GET` shows the defaults for an unreadable file. Regenerate the consumer types.
- v1 + error code enum: `error.code` is documented as the enum `ErrorCode` (the codes above plus the HTTP status names of 4xx and 5xx), so the admin can generate its error code type. Values are unchanged. Regenerate the consumer types.
- v1 + health product: `GET /health` answers `{product: "live-qc", status, version}`. `product` is new and constant, so the admin can tell this service from another program on port 8765. Regenerate the consumer types.
- v1 + cross-site guard: a request with `Sec-Fetch-Site: cross-site` and no allowed `Origin` is `403 ORIGIN_NOT_ALLOWED`, reads included. Response shapes are unchanged.
- v1 + operator wording: the Vietnamese `detail` texts say "kênh" instead of "shop", and a backend that is unreachable or has an invalid address no longer tells the operator to edit a `.env` file (it says to check the network, then contact the administrator). Codes and shapes are unchanged.
- v1 + review fixes: `reason_code` is the named schema `ReasonCode` (and gains `cookie_store_unreadable`); `POST /monitor/start` documents `keys: null` as every shop of the platforms (`keys` becomes nullable); the verdict rules, the resolve budget, the lifecycle and the deviations from Python are written out in Detection behaviour. Regenerate the consumer types.
- v1 + FFmpeg detection: `POST /shops/:key/detection/start|stop` and `GET /shops/:key/frame` are real with the FFmpeg detector. A job resolves, grabs a frame every 30 s while it plays, and writes the verdict, `reason_code`, `checked_at`, `live_since`, `attempts` and `frame_url` of its channel row. `message` is `null` in every state. Response shapes are unchanged.
- v1 + monitor: `GET /monitor`, `POST /monitor/start` and `POST /monitor/stop` are real: a supervisor keeps one job per selected channel (Monitor). `MonitorState.keys` comes sorted. Response shapes are unchanged.
- v1 + wall: `GET /wall` and `POST /wall/:key/refresh` are real, and `tiles` of `GET /settings/layout` and `GET /wall` follow the wall tile rule (running jobs only, live first). Response shapes are unchanged.
- v1 + mpv detection: the `mpv` detector (the default) is real, so jobs of the default settings show frames through a player started by the service. Response shapes are unchanged.
- v1 + show_mpv default: `show_mpv` defaults to `false` (a file that already holds the key keeps its value). Frames lost or a player that exits wait 3 s before the next attempt. Response shapes are unchanged.
- v1 + detection fixes: the tool of the selected detector is checked before every attempt; a stop waits at most 5 s; `restartActive` restarts jobs side by side and a stop during it wins; the monitor stops deselected jobs side by side. Response shapes are unchanged.
- v1 + sample layout geometry: the table now says that `screen`, `area`, `rows` and `columns` of `LayoutSnapshot` are sample values until the grid layout exists. The mpv first-frame wait ends at 20 s even while a pipe answer is pending. Response shapes are unchanged.
- v1 + product name: the service is called Monitor Livestream in every text (OpenAPI title and description, logs, installer, docs). Identifiers stay: `product: "live-qc"`, the `LiveQC` data folder, the executable and installer file names, the pipe prefix and the admin routes. Response shapes are unchanged.
- v1 + grid layout: `screen`, `area`, `rows`, `columns` and `visible` of `LayoutSnapshot` are real, as in the Python tool; `visible` on `GET /wall` follows. Response shapes are unchanged.
- v1 + bundled tools: the installer ships mpv and FFmpeg beside the executable, and an installed service finds FFmpeg there after the data folder's `tools`. Response shapes are unchanged.
- v1 + mpv window: shown mpv players draw into tiles of one desktop window that follows the layout settings and saves its own place. Response shapes are unchanged.
- v1 + stream URL check: a stream URL from the TikTok room API or a backend `play_url` that is not http(s) is never played (it would reach mpv as an option); a backend answer with only such a URL is `no_play_url`. Response shapes are unchanged.
- v1 + Shopee status without a cookie: no shape changes. A manual Shopee row with a `shopee_user_id` and no usable cookie shows `live` (with `title`, `live_kind`, `cart`, `reason_code` `cookie_missing` or `cookie_invalid`, `job_state` `waiting` re-checked every 60 s, `audio` null) instead of `unknown` / `cookie_missing`, and is left out of `GET /wall` until it has a stream (Shopee live status without a stream).
- v1 + waiting tiles: the mpv window holds a tile for every running job from its start, `○  chờ live` until its mpv draws into it, as in Python; it shows only with `enabled` on. Response shapes are unchanged.
- v1 + access token: every route under `/api/v1` except `GET /health` needs `Authorization: Bearer <token>`, otherwise `401 UNAUTHORIZED` (new code); the admin gets the token from the pairing page `GET /pair?origin=<admin origin>` by `postMessage` (Security). CORS allows the `Authorization` header. The OpenAPI document declares the `bearer` scheme and `401` on those operations. `POST /backend/login` refuses an `http://` backend that is not loopback with `400 BACKEND_LOGIN_FAILED`. Response shapes are unchanged; regenerate the consumer types for the new error code.
- v1 + admin session: the service no longer logs in to livestream-backend by itself. `POST /backend/login` and `POST /backend/logout` are removed (`404`); the admin pushes the session of its logged-in account with `PUT /backend/session` (`BackendSession`, checked with `GET /auth/me/access`) and forgets it with `DELETE /backend/session` (Backend session). Any role is accepted; the admin/super_admin rule is gone. New code `400 BACKEND_SESSION_REJECTED` for a refused token; `BACKEND_LOGIN_FAILED` keeps its name and now covers the other failures of a push. `BackendStatus` keeps its shape: `email` and `name` are the hints of the push and `role` comes from livestream-backend. A refused refresh sets `error` to a text that sends the operator to the admin page. Regenerate the consumer types.
- v1 + monitor after account switch: a running monitor restarts the jobs of its backend channels that both accounts see. Response shapes are unchanged.
- v1 + monitor selection after account switch: once the new backend session's first sync has landed, the next pass removes the selected keys the channel list no longer has from `MonitorState.keys`. Response shapes are unchanged.
- v1 + session push order: the last `PUT` or `DELETE /backend/session` wins, also when an earlier push finishes its check later. `BackendSession` tokens must be printable ASCII without spaces, at most 4096 characters; `email` and `name` at most 256 (`400 BAD_REQUEST`). The OpenAPI document gains `maxLength` on those fields; the generated types do not change.
- v1 + live kind: `ShopRow` and the tiles of `LayoutSnapshot` and `Wall` gain `title`, `live_kind` and `live_kind_by`; the mpv window badges its tiles. Regenerate the consumer types.
- v1 + mpv IPC retry: while a player plays, a frame-count request that fails or times out is retried twice (5 s apart) before the run counts as lost frames, so a loaded machine or network no longer ends `live` early. Response shapes are unchanged.
- v1 + monitor restart: the monitor selection survives a service restart (Monitor). Response shapes are unchanged.
- v1 + monitor owns jobs: while the monitor runs, each pass stops every running job outside the selection, standalone ones included (a standalone start for a key outside the selection ends at the next pass). Response shapes are unchanged.
- v1 + live-only wall: `GET /wall` lists only live channels; `GET /settings/layout` and the desktop mpv window are unchanged. Response shapes are unchanged.
- v1 + live cart: `ShopRow` (so `ShopDetail`) gains `cart` (`Cart | null`, new schema `CartDto` (shown as `Cart` in Shapes), new enum `CartState`: `ok`, `empty`, `missing_items`, `unknown`) and the tiles of `GET /wall` gain `cart_state` and `pinned_item_name` (both nullable). The service polls the backend's session cart for Shopee Open API channels and for manual Shopee channels with a shop id while their job sees the live (every 90 s, empty only after 2 empty polls); `cart` is `null` for every other channel, manual Shopee rows without a shop id and TikTok rows included (Live cart). Until the polling lands every `cart`, `cart_state` and `pinned_item_name` is `null`. Regenerate the consumer types.
- v1 + audio level: `ShopRow` (so `ShopDetail`) gains `audio` (`Audio | null`, new schema `AudioDto` (shown as `Audio` in Shapes), new enum `AudioState`: `silent`, `ok`, `clipping`, `unknown`) and the tiles of `GET /wall` gain `audio_state` (nullable); `LayoutSettings` gains `audio_silent_mean_db` (default -60) and `audio_clipping_peak_db` (default -1). The service measures the sound of a live with the mpv or FFmpeg process the detector already runs (Audio level). Until the measurement lands every `audio` and `audio_state` is `null`. Regenerate the consumer types.
