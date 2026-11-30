import { ChildProcess } from 'node:child_process';
import { Logger } from '@nestjs/common';

import { FATAL_EXIT_CODE, PORT_IN_USE_EXIT_CODE } from '../constants/app.constants';
import {
  CRASH_WINDOW_MS,
  MAX_CRASHES,
  PROCESS_SUCCESS_EXIT_CODE,
  SUPERVISED_SIGNALS,
  SUPERVISOR_LOG_CONTEXT,
  WORKER_RESTART_DELAY_MS,
} from './process.constants';

/** Keeps one worker running: restarts it after a crash, ends with it on a clean exit, a taken port or a stop signal. */
export function superviseWorker(
  start: () => ChildProcess,
  exit: (code: number) => void,
  signals: NodeJS.EventEmitter = process,
  now: () => number = Date.now,
): void {
  const logger = new Logger(SUPERVISOR_LOG_CONTEXT);
  const crashes: number[] = [];
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;
  let portRetried = false;

  const launch = (): void => {
    let worker: ChildProcess;
    try {
      worker = start();
    } catch (error) {
      logger.error('Cannot start the worker', error instanceof Error ? error.stack : String(error));
      onWorkerEnd(null, null);
      return;
    }
    child = worker;
    let ended = false;
    const onEnd = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (ended) return;
      ended = true;
      child = undefined;
      onWorkerEnd(code, signal);
    };
    worker.once('exit', onEnd);
    // A worker that cannot start emits only 'error'.
    worker.once('error', () => onEnd(null, null));
  };

  const onWorkerEnd = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (stopping || code === PROCESS_SUCCESS_EXIT_CODE) return exit(PROCESS_SUCCESS_EXIT_CODE);
    if (code === PORT_IN_USE_EXIT_CODE) {
      // The holder may be an orphan worker of a killed supervisor that is about to exit: retry once.
      if (portRetried) {
        logger.warn('The port is still taken by another instance; not restarting');
        return exit(PROCESS_SUCCESS_EXIT_CODE);
      }
      portRetried = true;
      logger.warn(`The port is taken; retrying once in ${WORKER_RESTART_DELAY_MS} ms`);
      timer = setTimeout(launch, WORKER_RESTART_DELAY_MS);
      return;
    }
    portRetried = false;
    const at = now();
    crashes.push(at);
    while (crashes.length > 0 && at - crashes[0] > CRASH_WINDOW_MS) crashes.shift();
    if (crashes.length > MAX_CRASHES) {
      logger.error(`Worker crashed ${crashes.length} times in a short time; giving up`);
      return exit(FATAL_EXIT_CODE);
    }
    logger.warn(
      `Worker ended (code ${code}, signal ${signal}); restarting in ${WORKER_RESTART_DELAY_MS} ms`,
    );
    timer = setTimeout(launch, WORKER_RESTART_DELAY_MS);
  };

  for (const signal of SUPERVISED_SIGNALS) {
    signals.on(signal, () => {
      stopping = true;
      if (child) child.kill(signal);
      else {
        clearTimeout(timer);
        exit(PROCESS_SUCCESS_EXIT_CODE);
      }
    });
  }
  launch();
}
