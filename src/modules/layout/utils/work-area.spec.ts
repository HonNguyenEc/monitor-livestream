import { parseWorkArea } from './work-area';

describe('parseWorkArea', () => {
  it('reads the area the query printed', () => {
    expect(parseWorkArea('{"y":0,"width":1920,"height":1032,"x":0}\r\n')).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1032,
    });
  });

  it('keeps a negative origin of a screen left of or above the main one', () => {
    expect(parseWorkArea('{"x":-1280,"y":-40,"width":1280,"height":984}')).toEqual({
      x: -1280,
      y: -40,
      width: 1280,
      height: 984,
    });
  });

  it.each([
    ['', 'nothing printed'],
    ['not json', 'not JSON'],
    ['[1,2]', 'not an object'],
    ['{"x":0,"y":0,"width":1920}', 'a missing side'],
    ['{"x":0,"y":0,"width":0,"height":1032}', 'an empty width'],
    ['{"x":0,"y":0,"width":1920.5,"height":1032}', 'a fraction'],
  ])('is null for %j (%s)', (output) => {
    expect(parseWorkArea(output)).toBeNull();
  });
});
