import { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

import { isPlainObject } from '../../../common/utils/is-plain-object';
import { FromWindow, ToWindow } from '../models/cluster-window-messages';

/** The running window helper, spoken to in JSON lines over its stdin and stdout. */
export interface ClusterWindowProcess {
  send(message: ToWindow): void;
  onMessage(listener: (message: FromWindow) => void): void;
  /** Settles when the helper is gone, or never started. */
  exited: Promise<void>;
  /** Closing stdin makes the helper close its window and exit. */
  stop(): void;
  /** For a helper that does not answer, so may not read its input either. */
  kill(): void;
}

export type ClusterWindowLauncher = () => ClusterWindowProcess;
export const CLUSTER_WINDOW_LAUNCHER = Symbol('CLUSTER_WINDOW_LAUNCHER');

export function clusterWindowProcess(child: ChildProcess): ClusterWindowProcess {
  const listeners: Array<(message: FromWindow) => void> = [];
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  // A write racing the helper's exit fails with EPIPE; the exit is handled through `exited`.
  child.stdin?.on('error', () => undefined);
  if (child.stdout) {
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      // A listener throwing inside the readline handler would take the whole service down.
      if (!isPlainObject(message) || typeof message.type !== 'string') return;
      for (const listener of listeners) listener(message as unknown as FromWindow);
    });
  }
  return {
    send: (message) => {
      if (child.stdin?.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
    },
    onMessage: (listener) => listeners.push(listener),
    exited,
    stop: () => child.stdin?.end(),
    kill: () => child.kill(),
  };
}
