import { ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { POWERSHELL_EXE } from '../../../common/process/process.constants';
import {
  CLUSTER_WINDOW_ARGS,
  CLUSTER_WINDOW_READY_TIMEOUT_MS,
} from '../constants/cluster-window.constants';
import { FromWindow } from '../models/cluster-window-messages';
import { clusterWindowProcess } from './cluster-window.process';

// Runs the real helper, never shown: a slip in the C# source or the encoded command shows only when PowerShell compiles it.
const itOnWindows = process.platform === 'win32' ? it : it.skip;

describe('clusterWindowProcess', () => {
  it('passes on only JSON objects with a type, so a stray line cannot throw in a listener', async () => {
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdout, stdin: new PassThrough() });
    const window = clusterWindowProcess(child as unknown as ChildProcess);
    const messages: FromWindow[] = [];
    window.onMessage((message) => messages.push(message));

    stdout.end(
      ['null', '5', '"x"', '{"no":"type"}', 'not json', '{"type":"ready"}', ''].join('\n'),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(messages).toEqual([{ type: 'ready' }]);
  });
});

describe('the mpv window helper', () => {
  itOnWindows(
    'starts, hands out a tile handle and exits when its input closes',
    async () => {
      const window = clusterWindowProcess(
        spawn(POWERSHELL_EXE, CLUSTER_WINDOW_ARGS, {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        }),
      );
      const messages: FromWindow[] = [];
      const next = (type: FromWindow['type']): Promise<FromWindow> =>
        new Promise((resolve) => {
          window.onMessage((message) => {
            messages.push(message);
            if (message.type === type) resolve(message);
          });
        });

      await next('ready');
      const wid = next('wid');
      window.send({ type: 'tile', key: 'a' });

      expect(await wid).toMatchObject({ type: 'wid', key: 'a', wid: expect.any(Number) });
      window.send({ type: 'remove', key: 'a' });
      window.stop();
      await window.exited;
      expect(messages.filter((m) => m.type === 'error')).toEqual([]);
    },
    CLUSTER_WINDOW_READY_TIMEOUT_MS,
  );
});
