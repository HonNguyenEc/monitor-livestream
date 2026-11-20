export const ACCESS_TOKEN = Symbol('ACCESS_TOKEN');
export const ACCESS_TOKEN_FILE = 'access_token.json';
export const ACCESS_TOKEN_FILE_INDENT = 2;
export const ACCESS_TOKEN_BYTES = 32;
// 43 is the base64url length of ACCESS_TOKEN_BYTES; a shorter hand-edited value is too weak to keep.
export const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,}$/;
export const BEARER_HEADER = /^Bearer +(\S+) *$/i;
/** The name of the security scheme in the OpenAPI document. */
export const ACCESS_TOKEN_SECURITY = 'bearer';
export const PAIR_ORIGIN_PARAM = 'origin';
export const PAIR_MESSAGE_TYPE = 'monitor-livestream-token';
export const PAIR_NONCE_BYTES = 16;
export const PAIR_ORIGIN_REFUSED_TEXT =
  'Không ghép nối được: trang yêu cầu không nằm trong danh sách được phép (ALLOWED_ORIGINS).';
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
export const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8';
/** Nothing may cache, sniff or frame an answer that can carry the token. */
export const PAIR_COMMON_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};
export const pairPageCsp = (nonce: string): string =>
  `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
