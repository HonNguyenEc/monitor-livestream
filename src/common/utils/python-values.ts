import { PYTHON_FALSE, PYTHON_NONE, PYTHON_TRUE } from '../constants/python.constants';

// Python truthiness (an empty list or object is falsy) and str() for None, booleans, integers and
// strings, as the cookie store of the Python tool keys and reads its values.
export function isPythonTruthy(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.keys(value).length > 0;
  }
  return Boolean(value);
}

export function pythonStr(value: unknown): string {
  if (value === undefined || value === null) {
    return PYTHON_NONE;
  }
  if (typeof value === 'boolean') {
    return value ? PYTHON_TRUE : PYTHON_FALSE;
  }
  return String(value);
}
