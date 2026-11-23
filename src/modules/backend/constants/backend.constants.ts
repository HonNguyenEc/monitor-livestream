export const BACKEND_URL_ENV = 'AUTO_LIVES_BACKEND_URL';
export const DEFAULT_BACKEND_URL = 'http://localhost:8000';
export const BACKEND_API_PREFIX = '/api/v1';
export const TRAILING_SLASHES = /\/+$/;
export const HTTPS_PROTOCOL = 'https:';
/** URL.hostname values of this machine; URL parsing already turns 127.1 or 0x7f.0.0.1 into dotted form. */
export const LOOPBACK_HOSTNAMES: readonly string[] = ['localhost', '[::1]'];
export const LOOPBACK_IPV4 = /^127(\.\d{1,3}){3}$/;

export const ME_ACCESS_PATH = '/auth/me/access';
export const REFRESH_PATH = '/auth/refresh';

/** BackendRequestError.status when no HTTP answer exists: the backend did not answer, or no request was sent. */
export const NO_HTTP_STATUS = 0;

export const SESSION_FILE = 'backend_session.json';
export const CHANNELS_FILE = 'channels.json';
export const CHANNELS_FILE_INDENT = 2;
// Indentation of backend_session.json, kept readable by hand.
export const SESSION_FILE_INDENT = 2;

// Also the budget of one authenticated read: its first try, a token refresh it waits for, and its retry together.
export const BACKEND_TIMEOUT_MS = 25_000;
// The window of BackendStatus.api_calls_5m.
export const API_CALLS_WINDOW_MS = 5 * 60_000;
export const MAX_REMOTE_MESSAGE_LENGTH = 300;
/** Far above any real answer (the board of a day is the biggest, a few hundred rows); only stops a runaway body. */
export const MAX_BACKEND_RESPONSE_BYTES = 8 * 1024 * 1024;
// Messages of the errors this module throws; the user sees backendErrorText, never these.
export const MSG_NOT_LOGGED_IN = 'Not logged in to the backend';
export const MSG_REFRESH_REFUSED = 'Backend refused the refresh token';
export const MSG_REFRESH_ANSWER = 'Backend refresh answer has no token pair';
export const MSG_BACKEND_ANSWER_TOO_LARGE = 'Backend answer is too large';

export const JSON_CONTENT_TYPE = 'application/json';
export const ACCEPT_JSON_HEADERS = { accept: JSON_CONTENT_TYPE } as const;
export const CONTENT_TYPE_HEADER = 'content-type';
export const AUTHORIZATION_HEADER = 'authorization';
export const BEARER_SCHEME = 'Bearer';
export const RETRY_AFTER_HEADER = 'retry-after';

export const BRANDS_PATH = '/brands';
export const BOARD_PATH = '/live-monitor/board';
export const CHANNELS_PATH = '/live-qc/channels';
export const BOARD_DATE_PARAM = 'date';
export const PLAY_URL_SESSION_PARAM = 'session_id';
export const playUrlPath = (brandId: string): string =>
  `/brands/${encodeURIComponent(brandId)}/livestream/play_url`;

export const sessionCartPath = (brandId: string): string =>
  `/brands/${encodeURIComponent(brandId)}/livestream/session_cart`;
export const SHOP_SESSION_CART_PATH = '/live-qc/session_cart';
export const SHOP_ID_PARAM = 'shop_id';

// Shown on the shop detail: which session the last play_url answer was about.
export const SESSION_SOURCE_SCHEDULE = 'theo lịch';
export const SESSION_SOURCE_CURRENT = 'phiên hiện tại của shop';

export const VALIDATION_SEPARATOR = '; ';

// A token goes into an Authorization header, so only visible ASCII; the backend's JWTs are far shorter than the cap.
export const SESSION_TOKEN_PATTERN = /^[!-~]+$/;
export const SESSION_TOKEN_MAX_LENGTH = 4096;
export const SESSION_HINT_MAX_LENGTH = 256;

export const MSG_BRANDS = 'Brands answer is not a list of objects';
export const MSG_BRAND_ID = 'Brand without an id';
export const MSG_CHANNELS = 'Channels answer is not an object with a list of rows';
export const MSG_BOARD = 'Board answer is not an object with a list of rows';
export const MSG_PLAY_URL = 'play_url answer is not an object';
export const MSG_SESSION_CART = 'session_cart answer is not an object';

// For the log only: an installed operator has no .env to edit, a developer does.
export const MSG_LOG_BACKEND_URL_INVALID = `${BACKEND_URL_ENV} in the data folder .env is not an http(s) URL`;
export const MSG_LOG_BACKEND_URL_NOT_SECURE = `${BACKEND_URL_ENV} in the data folder .env is plain http to another machine; use https`;
export const MSG_LOG_CHECK_BACKEND_URL = `check ${BACKEND_URL_ENV} in the data folder .env`;

export const MSG_NO_ANSWER = 'Backend did not answer';
