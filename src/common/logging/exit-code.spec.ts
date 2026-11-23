import { FATAL_EXIT_CODE, PORT_IN_USE_EXIT_CODE } from '../constants/app.constants';
import { exitCodeFor } from './exit-code';

describe('exitCodeFor', () => {
  it('maps a taken port to its own code', () => {
    expect(exitCodeFor(Object.assign(new Error('listen'), { code: 'EADDRINUSE' }))).toBe(
      PORT_IN_USE_EXIT_CODE,
    );
  });

  it.each([[new Error('boom')], [undefined], [null], ['text']])(
    'uses the fatal code for %p',
    (e) => {
      expect(exitCodeFor(e)).toBe(FATAL_EXIT_CODE);
    },
  );
});
