import {
  FATAL_EXIT_CODE,
  PORT_IN_USE_ERROR_CODE,
  PORT_IN_USE_EXIT_CODE,
} from '../constants/app.constants';

export function exitCodeFor(error: unknown): number {
  return (error as NodeJS.ErrnoException | undefined)?.code === PORT_IN_USE_ERROR_CODE
    ? PORT_IN_USE_EXIT_CODE
    : FATAL_EXIT_CODE;
}
