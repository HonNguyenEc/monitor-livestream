import { timingSafeEqual } from 'node:crypto';

import { BEARER_HEADER } from '../constants/auth.constants';

/** Compares in constant time, so response timing does not reveal how much of a guess was right. */
export function bearerTokenMatches(header: string | undefined, expected: string): boolean {
  const given = BEARER_HEADER.exec(header ?? '')?.[1];
  if (!given) {
    return false;
  }
  const givenBytes = Buffer.from(given);
  const expectedBytes = Buffer.from(expected);
  return givenBytes.length === expectedBytes.length && timingSafeEqual(givenBytes, expectedBytes);
}
