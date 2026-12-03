import { describe, expect, it } from 'vitest';

import { computeVirtualWindow } from '../virtualWindow';

describe('computeVirtualWindow', () => {
  it('returns empty window for zero or negative counts', () => {
    expect(
      computeVirtualWindow({ totalCount: 0, scrollTop: 100, viewportHeight: 400, rowHeight: 40 }),
    ).toEqual({
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
      totalHeight: 0,
    });

    expect(
      computeVirtualWindow({ totalCount: -5, scrollTop: 0, viewportHeight: 400, rowHeight: 40 }),
    ).toEqual({
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
      totalHeight: 0,
    });
  });

  it('computes initial slice at scrollTop 0 with overscan', () => {
    const res = computeVirtualWindow({
      totalCount: 500,
      scrollTop: 0,
      viewportHeight: 400,
      rowHeight: 40,
      overscan: 5,
    });
    expect(res.startIndex).toBe(0);
    expect(res.endIndex).toBe(15);
    expect(res.paddingTop).toBe(0);
    expect(res.paddingBottom).toBe((500 - 15) * 40);
    expect(res.totalHeight).toBe(500 * 40);
  });

  it('computes middle slice and preserves totalHeight invariant', () => {
    const res = computeVirtualWindow({
      totalCount: 1000,
      scrollTop: 4000,
      viewportHeight: 400,
      rowHeight: 40,
      overscan: 4,
    });
    // rawStart = 100, rawEnd = 110 -> with overscan 4: [96, 114)
    expect(res.startIndex).toBe(96);
    expect(res.endIndex).toBe(114);
    expect(res.paddingTop).toBe(96 * 40);
    expect(res.paddingBottom).toBe((1000 - 114) * 40);
    expect(res.paddingTop + (res.endIndex - res.startIndex) * 40 + res.paddingBottom).toBe(res.totalHeight);
  });

  it('clamps endIndex and startIndex at bottom scroll and handles negative scrollTop', () => {
    const bottom = computeVirtualWindow({
      totalCount: 100,
      scrollTop: 99999,
      viewportHeight: 400,
      rowHeight: 40,
      overscan: 5,
    });
    expect(bottom.endIndex).toBe(100);
    expect(bottom.startIndex).toBe(85);
    expect(bottom.paddingBottom).toBe(0);
    expect(bottom.paddingTop + (bottom.endIndex - bottom.startIndex) * 40 + bottom.paddingBottom).toBe(
      bottom.totalHeight,
    );

    const shrunkAfterFilter = computeVirtualWindow({
      totalCount: 3,
      scrollTop: 4000,
      viewportHeight: 480,
      rowHeight: 40,
      overscan: 8,
    });
    expect(shrunkAfterFilter).toEqual({
      startIndex: 0,
      endIndex: 3,
      paddingTop: 0,
      paddingBottom: 0,
      totalHeight: 120,
    });

    const negScroll = computeVirtualWindow({
      totalCount: 20,
      scrollTop: -200,
      viewportHeight: 400,
      rowHeight: 40,
      overscan: 3,
    });
    expect(negScroll.startIndex).toBe(0);
    expect(negScroll.endIndex).toBe(13);
    expect(negScroll.paddingTop).toBe(0);
  });

  it('renders all rows without padding when list fits inside viewport', () => {
    const res = computeVirtualWindow({
      totalCount: 8,
      scrollTop: 0,
      viewportHeight: 500,
      rowHeight: 40,
      overscan: 4,
    });
    expect(res.startIndex).toBe(0);
    expect(res.endIndex).toBe(8);
    expect(res.paddingTop).toBe(0);
    expect(res.paddingBottom).toBe(0);
  });
});
