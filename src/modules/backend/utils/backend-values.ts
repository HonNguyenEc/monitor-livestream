import { isPlainObject } from '../../../common/utils/is-plain-object';
import { BackendTokens, BackendUser } from '../models/backend-session.model';
import { textOf } from '../../../common/utils/text-of';

export function isFilledString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function toUser(value: unknown): BackendUser {
  const user = isPlainObject(value) ? value : {};
  return {
    id: typeof user.id === 'number' && Number.isSafeInteger(user.id) ? user.id : null,
    email: textOf(user.email),
    name: textOf(user.name),
    role: textOf(user.role),
  };
}

/** The token pair of a login or refresh answer, or null when either token is missing. */
export function readTokens(value: unknown): BackendTokens | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const { access_token, refresh_token } = value;
  return isFilledString(access_token) && isFilledString(refresh_token)
    ? { access_token, refresh_token }
    : null;
}

/** The account of a /auth/me/access answer, or null without an integer user_id and a role. */
export function readAccess(value: unknown): { id: number; role: string } | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const { user_id, role } = value;
  return Number.isSafeInteger(user_id) && isFilledString(role)
    ? { id: user_id as number, role }
    : null;
}
