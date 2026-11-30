import { HTTP_URL_PROTOCOLS } from '../constants/http.constants';

// A stream URL goes to mpv as a bare argument; anything that is not http(s), such as `--script=...`, would be read as an option.
export function isHttpUrl(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && HTTP_URL_PROTOCOLS.includes(url.protocol);
}
