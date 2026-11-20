import { AspectRatio } from '../../../common/enums/aspect-ratio.enum';
import { LayoutSettings } from '../models/layout-settings.model';
import { gridDimensions } from './grid-dimensions';

type GridSettings = Pick<LayoutSettings, 'rows' | 'columns' | 'gap' | 'aspect'>;

const auto = (aspect: AspectRatio): GridSettings => ({ rows: 0, columns: 0, gap: 4, aspect });

describe('gridDimensions', () => {
  it('keeps both sides when both are set, whatever the count', () => {
    expect(
      gridDimensions(30, { ...auto(AspectRatio.PORTRAIT), rows: 2, columns: 3 }, 1920, 1032),
    ).toEqual({ rows: 2, columns: 3 });
  });

  it('grows the side left at 0 to fit the count', () => {
    expect(gridDimensions(7, { ...auto(AspectRatio.PORTRAIT), columns: 3 }, 1920, 1032)).toEqual({
      rows: 3,
      columns: 3,
    });
    expect(gridDimensions(7, { ...auto(AspectRatio.PORTRAIT), rows: 2 }, 1920, 1032)).toEqual({
      rows: 2,
      columns: 4,
    });
  });

  it('counts no tile as one', () => {
    expect(gridDimensions(0, auto(AspectRatio.PORTRAIT), 1920, 1032)).toEqual({
      rows: 1,
      columns: 1,
    });
    expect(gridDimensions(0, { ...auto(AspectRatio.PORTRAIT), rows: 2 }, 1920, 1032)).toEqual({
      rows: 2,
      columns: 1,
    });
  });

  // Expected values come from dimensions() of livestream_qc/mpv_layout.py.
  it.each([
    [1, AspectRatio.PORTRAIT, 1920, 1032, 1, 1],
    [6, AspectRatio.PORTRAIT, 1920, 1032, 1, 6],
    [12, AspectRatio.PORTRAIT, 1920, 1032, 2, 6],
    [30, AspectRatio.PORTRAIT, 1920, 1032, 3, 10],
    [6, AspectRatio.LANDSCAPE, 1920, 1032, 2, 3],
    [4, AspectRatio.SQUARE, 1000, 1000, 2, 2],
    [9, AspectRatio.CLASSIC, 1280, 720, 2, 5],
    [2, AspectRatio.SQUARE, 100, 100, 1, 2],
  ])(
    'auto: %i tiles of %s in %ix%i is %i x %i, as in Python',
    (count, aspect, width, height, rows, columns) => {
      expect(gridDimensions(count, auto(aspect), width, height)).toEqual({ rows, columns });
    },
  );

  it('takes the fewest columns on a tie', () => {
    // 1 column: min(100, 144 / 2 - 22) = 50; 2 columns: min(50, 144 - 22) = 50.
    expect(gridDimensions(2, { ...auto(AspectRatio.SQUARE), gap: 0 }, 100, 144)).toEqual({
      rows: 2,
      columns: 1,
    });
  });
});
