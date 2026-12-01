import { MpvLaunch, mpvLaunchArgs } from './mpv-launch-args';

const launch = (overrides: Partial<MpvLaunch> = {}): MpvLaunch => ({
  player: { path: 'C:\\Program Files\\MPV Player\\mpv.exe', supportsMediaControlsFlag: true },
  configDir: 'C:\\data\\runtime\\mpv-config\\k',
  pipePath: '\\\\.\\pipe\\live-qc-abcd1234-k',
  hidden: true,
  title: 'Livestream Shop',
  url: 'https://cdn.example/live.flv',
  ...overrides,
});

describe('mpvLaunchArgs', () => {
  it('hidden mpv has no video or audio output and no media controls, and the URL comes last', () => {
    const args = mpvLaunchArgs(launch());

    expect(args).toEqual([
      '--config-dir=C:\\data\\runtime\\mpv-config\\k',
      '--no-terminal',
      '--vo=null',
      '--ao=null',
      '--media-controls=no',
      '--af=@lvl:lavfi=[astats=metadata=1:reset=100]',
      '--input-ipc-server=\\\\.\\pipe\\live-qc-abcd1234-k',
      '--keep-open=no',
      '--title=Livestream Shop',
      'https://cdn.example/live.flv',
    ]);
    expect(args).not.toContain('--force-window=yes');
  });

  it('leaves out --media-controls for a build that does not know it', () => {
    const args = mpvLaunchArgs(
      launch({ player: { path: 'C:\\mpv\\mpv.exe', supportsMediaControlsFlag: false } }),
    );

    expect(args).not.toContain('--media-controls=no');
    expect(args).toContain('--vo=null');
  });

  it('a visible mpv forces its window and keeps its output', () => {
    const args = mpvLaunchArgs(launch({ hidden: false }));

    expect(args).toContain('--force-window=yes');
    expect(args).not.toContain('--vo=null');
    expect(args).not.toContain('--ao=null');
    expect(args).toContain('--af=@lvl:lavfi=[astats=metadata=1:reset=100]');
  });

  it('a visible mpv with a tile draws into it instead of opening its own window', () => {
    const args = mpvLaunchArgs(launch({ hidden: false, wid: 4242 }));

    expect(args).toContain('--wid=4242');
    expect(args).not.toContain('--force-window=yes');
    expect(args).not.toContain('--vo=null');
  });

  it('only a player drawing into a tile adds the meter filter after the level filter', () => {
    expect(mpvLaunchArgs(launch({ hidden: false, wid: 4242 }))).toContain(
      '--af=@lvl:lavfi=[astats=metadata=1:reset=100],@meter:lavfi=[astats=metadata=1:reset=4]',
    );
    for (const args of [mpvLaunchArgs(launch()), mpvLaunchArgs(launch({ hidden: false }))]) {
      expect(args.some((arg) => arg.includes('@meter'))).toBe(false);
    }
  });

  it('mpv.net runs as its own instance, and hidden it is only muted', () => {
    const args = mpvLaunchArgs(
      launch({
        player: { path: 'C:\\Apps\\mpvnet.exe', supportsMediaControlsFlag: false },
      }),
    );

    expect(args).toContain('--process-instance=multi');
    expect(args).toContain('--mute=yes');
    expect(args).not.toContain('--vo=null');
    expect(args).not.toContain('--no-terminal');
  });
});
