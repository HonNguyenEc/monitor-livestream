import {
  PARENT_CHECK_INTERVAL_MS,
  PROCESS_NOT_FOUND_ERRNO as PARENT_GONE_ERRNO,
} from './process.constants';

const defaultProbe = (pid: number): void => {
  process.kill(pid, 0);
};

/** Ends the worker when its supervisor is gone, so a supervisor killed alone leaves no unsupervised service. */
export function exitWhenParentGone(
  exit: (code: number) => void,
  parentPid: number = process.ppid,
  probe: (pid: number) => void = defaultProbe,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      probe(parentPid);
    } catch (error) {
      // EPERM means the parent exists but is not ours to signal.
      if ((error as NodeJS.ErrnoException).code === PARENT_GONE_ERRNO) exit(0);
    }
  }, PARENT_CHECK_INTERVAL_MS);
  timer.unref();
  return timer;
}
