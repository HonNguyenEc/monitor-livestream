import { exitWhenParentGone } from './parent-watch';
import { PARENT_CHECK_INTERVAL_MS } from './process.constants';

describe('exitWhenParentGone', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps running while the parent answers and exits 0 once it is gone', () => {
    const exit = jest.fn();
    const probe = jest.fn();
    exitWhenParentGone(exit, 42, probe);
    jest.advanceTimersByTime(PARENT_CHECK_INTERVAL_MS * 2);
    expect(probe).toHaveBeenCalledWith(42);
    expect(exit).not.toHaveBeenCalled();
    probe.mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    });
    jest.advanceTimersByTime(PARENT_CHECK_INTERVAL_MS);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('stays when the probe is refused, since the parent then exists', () => {
    const exit = jest.fn();
    exitWhenParentGone(exit, 42, () => {
      throw Object.assign(new Error('denied'), { code: 'EPERM' });
    });
    jest.advanceTimersByTime(PARENT_CHECK_INTERVAL_MS * 3);
    expect(exit).not.toHaveBeenCalled();
  });
});
