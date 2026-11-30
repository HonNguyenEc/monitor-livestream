import { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';

import { FATAL_EXIT_CODE, PORT_IN_USE_EXIT_CODE } from '../constants/app.constants';
import { CRASH_WINDOW_MS, MAX_CRASHES, WORKER_RESTART_DELAY_MS } from './process.constants';
import { superviseWorker } from './supervisor';

class FakeWorker extends EventEmitter {
  kill = jest.fn();
}

describe('superviseWorker', () => {
  let workers: FakeWorker[];
  let signals: EventEmitter;
  let exit: jest.Mock;
  const start = (): ChildProcess => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as ChildProcess;
  };
  const last = (): FakeWorker => workers[workers.length - 1];

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    workers = [];
    signals = new EventEmitter();
    exit = jest.fn();
    superviseWorker(start, exit, signals);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('exits 0 without restarting after a clean exit', () => {
    last().emit('exit', 0, null);
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS * 2);
    expect(exit).toHaveBeenCalledWith(0);
    expect(workers).toHaveLength(1);
  });

  it('retries once after a taken port and exits 0 on the second one in a row', () => {
    last().emit('exit', PORT_IN_USE_EXIT_CODE, null);
    expect(exit).not.toHaveBeenCalled();
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(workers).toHaveLength(2);
    last().emit('exit', PORT_IN_USE_EXIT_CODE, null);
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS * 2);
    expect(exit).toHaveBeenCalledWith(0);
    expect(workers).toHaveLength(2);
  });

  it('allows a new port retry after the worker ran and crashed', () => {
    last().emit('exit', PORT_IN_USE_EXIT_CODE, null);
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    last().emit('exit', 1, null);
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    last().emit('exit', PORT_IN_USE_EXIT_CODE, null);
    expect(exit).not.toHaveBeenCalled();
  });

  it('restarts after the delay when the worker exits non-zero or by a signal', () => {
    last().emit('exit', 1, null);
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS - 1);
    expect(workers).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(workers).toHaveLength(2);
    last().emit('exit', null, 'SIGKILL');
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(workers).toHaveLength(3);
    expect(exit).not.toHaveBeenCalled();
  });

  it('counts a synchronous spawn throw as a crash', () => {
    const failing = jest.fn(() => {
      throw new Error('spawn');
    });
    superviseWorker(failing, exit, new EventEmitter());
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('restarts when the worker cannot start', () => {
    last().emit('error', new Error('ENOENT'));
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(workers).toHaveLength(2);
  });

  it('gives up with a non-zero exit after too many crashes in the window', () => {
    for (let crash = 0; crash <= MAX_CRASHES; crash += 1) {
      last().emit('exit', 1, null);
      jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    }
    expect(exit).toHaveBeenCalledWith(FATAL_EXIT_CODE);
    expect(workers).toHaveLength(MAX_CRASHES + 1);
  });

  it('forgets crashes older than the window', () => {
    for (let crash = 0; crash < MAX_CRASHES; crash += 1) {
      last().emit('exit', 1, null);
      jest.advanceTimersByTime(CRASH_WINDOW_MS);
    }
    last().emit('exit', 1, null);
    expect(exit).not.toHaveBeenCalled();
  });

  it('forwards a stop signal to the worker and exits 0 once it is gone', () => {
    signals.emit('SIGTERM');
    expect(last().kill).toHaveBeenCalledWith('SIGTERM');
    last().emit('exit', null, 'SIGTERM');
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(exit).toHaveBeenCalledWith(0);
    expect(workers).toHaveLength(1);
  });

  it('exits at once on a stop signal while waiting to restart', () => {
    last().emit('exit', 1, null);
    signals.emit('SIGINT');
    jest.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(exit).toHaveBeenCalledWith(0);
    expect(workers).toHaveLength(1);
  });
});
