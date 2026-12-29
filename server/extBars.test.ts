import { describe, expect, it } from 'vitest';
import { cleanExtendedBars, doubtfulBars, holdToRange, type OhlcArrays } from './extBars.ts';

type Row = [open: number, high: number, low: number, close: number];
/** Bars `step` seconds apart. */
const bars = (rows: Row[], step = 60): OhlcArrays => ({
  t: rows.map((_, i) => i * step),
  o: rows.map((r) => r[0]),
  h: rows.map((r) => r[1]),
  l: rows.map((r) => r[2]),
  c: rows.map((r) => r[3]),
});
const row = (b: OhlcArrays, i: number): Row => [b.o[i], b.h[i], b.l[i], b.c[i]];
const cleaned = (rows: Row[], step = 60) => {
  const b = bars(rows, step);
  cleanExtendedBars(b, step, rows.map(() => true));
  return b;
};

// Real minutes from December 2026.

/** An ETF on a quiet evening, with late trades at old prices at 9, 10 and 15. */
const QUIET: Row[] = [
  [738.89, 738.9, 738.89, 738.9], [738.78, 738.78, 738.78, 738.78], [738.76, 738.77, 738.65, 738.74], [738.85, 738.85, 738.8, 738.8],
  [738.84, 738.84, 738.84, 738.84], [738.69, 738.69, 738.67, 738.67], [738.8, 738.8, 738.8, 738.8], [738.69, 738.69, 738.65, 738.65],
  [738.58, 738.66, 738.58, 738.66], [697.81, 697.81, 697.81, 697.81], [697.81, 697.81, 697.81, 697.81], [738.66, 738.66, 738.66, 738.66],
  [738.81, 738.85, 738.76, 738.85], [738.88, 738.88, 738.88, 738.88], [738.88, 738.88, 738.88, 738.88], [695.52, 695.52, 695.52, 695.52],
  [738.7, 738.7, 738.7, 738.7], [738.76, 738.79, 738.76, 738.79], [738.85, 738.85, 738.85, 738.85],
];

/** An earnings reaction from 4:00 PM: down 14% within a minute. Late trades at the 192.37 close print at 20 and 21. */
const EARNINGS: Row[] = [
  [192.08, 193.5, 192.01, 192.96], [190, 196.3, 165.55, 165.94], [165.92, 177, 165.92, 175.06], [175.7, 175.7, 172, 173.75],
  [173.97, 174.88, 170.77, 174.24], [173.78, 175, 172, 172.5], [172.69, 173.86, 171.18, 172.7], [173, 173, 170.01, 171],
  [171.27, 173.39, 171.26, 172.57], [172.18, 172.49, 170.44, 171], [171.37, 173, 171, 171.96], [171.96, 171.98, 169.5, 169.63],
  [169.61, 171.47, 168.74, 171], [170.5, 172, 169.72, 170.01], [170.13, 170.8, 170, 170.5], [170.6, 172.85, 170.5, 172.01],
  [172, 173, 171.8, 172.49], [172.11, 172.85, 171.5, 172.46], [172.8, 172.97, 171.26, 171.66], [171.5, 172.24, 171.49, 171.73],
  [192.37, 192.37, 171.5, 172.6], [172.6, 192.37, 171.75, 172.66], [172.65, 172.9, 172.1, 172.2], [172.22, 173, 171.76, 172.99],
  [173, 174.5, 172.73, 174.5], [174.38, 174.38, 173.58, 173.78], [173.55, 174.2, 173.55, 174], [174.04, 174.16, 173.4, 173.75],
];

/** A dive of 7% and back within two minutes, which hit the whole market. */
const DIVE: Row[] = [
  [133.56, 134.33, 130, 131.97], [131.8, 132.9, 131.8, 132.51], [132.35, 132.74, 132.07, 132.74], [132.77, 133.42, 132.69, 133.3],
  [133.3, 133.3, 132.7, 132.83], [132.8, 132.95, 132.56, 132.65], [132.71, 133.08, 132.6, 132.85], [132.9, 133.5, 123, 128.89],
  [128.69, 134.49, 128.19, 134.49], [133.56, 135.67, 132.43, 134.15], [134.25, 136.31, 133.66, 136.01], [136, 136.8, 135.04, 136.5],
  [136.34, 137, 133.9, 134.08], [134.37, 136, 133.95, 135.18], [135.12, 135.33, 134, 135], [135, 135.3, 134.5, 135],
];

/** The last minutes of an evening, then a pre-market that opens 7% lower (at 8). */
const GAP: Row[] = [
  [776.88, 777.17, 776.2, 776.69], [776.67, 777.5, 776.45, 777.5], [777.55, 777.55, 777, 777.42], [777.42, 777.48, 777, 777],
  [777, 777.37, 774.94, 775.98], [775.77, 776.84, 775.17, 776.02], [776.31, 776.83, 776.04, 776.5], [776.5, 777.09, 776.24, 776.76],
  [723.01, 731.23, 713.37, 729.42], [729.07, 731.5, 713.29, 726.41], [726.72, 728, 725.9, 727], [726.59, 727.5, 726, 726.02],
  [726.02, 727, 725.93, 726.4], [726.9, 727.04, 726, 726.51], [726, 727.3, 725.98, 727.23], [727, 727.49, 726.04, 726.1],
];

describe('cleanExtendedBars', () => {
  it('drops stray prints from a quiet evening, also two in a row', () => {
    const b = cleaned(QUIET);
    expect(Math.min(...b.l)).toBeGreaterThan(738.5);
    expect(Math.min(...b.c)).toBeGreaterThan(738.5);
  });

  it('leaves the ordinary minutes around them as they were', () => {
    const b = cleaned(QUIET);
    QUIET.forEach((r, i) => ![9, 10, 15].includes(i) && expect(row(b, i)).toEqual(r));
  });

  it('drops a lone wick back to the body', () => {
    const rows = [...QUIET.slice(0, 5), [738.8, 738.82, 692.14, 738.81] as Row, ...QUIET.slice(5, 9)];
    expect(row(cleaned(rows), 5)).toEqual([738.8, 738.82, 738.8, 738.81]);
  });

  it('keeps every minute of an earnings reaction but its stray prints', () => {
    const b = cleaned(EARNINGS);
    EARNINGS.forEach((r, i) => ![20, 21].includes(i) && expect(row(b, i)).toEqual(r));
    expect(b.h[20]).toBeLessThan(173);
    expect(b.h[21]).toBeLessThan(173);
  });

  it('keeps a real dive that is over within minutes', () => {
    const b = cleaned(DIVE);
    DIVE.forEach((r, i) => expect(row(b, i)).toEqual(r));
  });

  it('keeps the first prices after a gap', () => {
    const b = cleaned(GAP);
    GAP.forEach((r, i) => expect(row(b, i)).toEqual(r));
  });

  it('shows a move as it happens, minute by minute', () => {
    for (const rows of [EARNINGS.slice(0, 20), DIVE, GAP]) {
      for (let n = 1; n <= rows.length; n++) {
        const b = cleaned(rows.slice(0, n));
        expect(row(b, n - 1)).toEqual(rows[n - 1]);
      }
    }
  });

  it('only changes the bars it is told to', () => {
    const b = bars(QUIET);
    cleanExtendedBars(b, 60, QUIET.map(() => false));
    expect(b).toEqual(bars(QUIET));
  });

  describe('on hourly bars, with nothing shorter to go by', () => {
    it('keeps an evening that is back where it was by the morning', () => {
      const rows: Row[] = [
        [134.06, 135.04, 133.82, 134.61], [134.59, 134.67, 133.46, 134.22], [134.19, 134.59, 133.55, 133.66], [133.7, 134.38, 133.67, 133.95],
        [134.13, 136.07, 133.93, 136.03], [136, 139.99, 134.9, 137.71], [137.73, 139.99, 136, 137.61], [137.62, 138.19, 136, 136.6],
        [136.62, 136.75, 136.4, 136.65], [136.5, 137.09, 135.28, 135.52], [135.55, 135.88, 135.29, 135.5], [135.42, 135.88, 135.32, 135.48],
        [135.48, 135.75, 135.2, 135.42], [135.36, 135.53, 134.9, 135.15], [135.13, 135.15, 133.97, 134.07],
      ];
      const b = cleaned(rows, 3600);
      rows.forEach((r, i) => expect(row(b, i)).toEqual(r));
    });

    it('keeps an hour that went far both ways', () => {
      const rows: Row[] = [
        [97.93, 98.34, 97.54, 97.91], [97.97, 98.73, 97.72, 98.13], [98.15, 98.23, 97.63, 97.93], [97.95, 102.25, 92.8, 98.25],
        [98.28, 98.5, 96.14, 97.4], [97.5, 97.5, 96.82, 97], [97.75, 99.25, 97.75, 99], [99, 99.03, 98, 98.63],
      ];
      expect(row(cleaned(rows, 3600), 3)).toEqual(rows[3]);
    });

    it('drops lone wicks, also one on each side', () => {
      const rows: Row[] = [
        [1083.2, 1089.07, 1079.89, 1088.14], [1088.14, 1095.19, 1085, 1091.89], [1091.78, 1097.25, 1091.78, 1094.95], [1096.16, 1096.48, 1032.71, 1091.63],
        [1091.75, 1164.82, 747.35, 1091.4], [1091.3, 1095.54, 1091.25, 1094.83], [1095, 1098, 1093.51, 1097.63], [1097.97, 1099.75, 1091.7, 1095.5],
      ];
      const b = cleaned(rows, 3600);
      expect(row(b, 3)).toEqual([1096.16, 1096.48, 1091.63, 1091.63]);
      expect(row(b, 4)).toEqual([1091.75, 1091.75, 1091.4, 1091.4]);
      rows.forEach((r, i) => ![3, 4].includes(i) && expect(row(b, i)).toEqual(r));
    });
  });
});

describe('holdToRange', () => {
  const HOUR = 3600;
  /** What another source shows, in half hours. */
  const half = (...ranges: [low: number, high: number][]) => ({ t: ranges.map((_, i) => i * 1800), l: ranges.map((r) => r[0]), h: ranges.map((r) => r[1]), step: 1800 });
  const all = (b: OhlcArrays) => b.t.map(() => true);

  it('cuts a spike the other source does not have and keeps a move it has', () => {
    const b = bars([[735, 736, 692, 735.5], [735.5, 736, 700, 702], [702, 703, 701, 702]], HOUR);
    holdToRange(b, HOUR, all(b), half([734.8, 736], [735, 736], [715, 736], [700, 716], [701, 703], [701, 703]));
    expect(row(b, 0)).toEqual([735, 736, 734.8, 735.5]);
    expect(row(b, 1)).toEqual([735.5, 736, 700, 702]);
  });

  it('uses the body where the other range covers more time than the bar', () => {
    const b = bars([[735, 735.1, 692, 735.05], [735.05, 735.2, 735, 735.1]]);
    holdToRange(b, 60, all(b), half([731, 739]));
    expect(row(b, 0)).toEqual([735, 735.1, 735, 735.05]);
  });

  it('catches a small spike on a calm fund when told how closely prices should agree', () => {
    const rows: Row[] = [[728.7, 731.66, 728.7, 728.78], [728.78, 729.6, 728.6, 728.9]];
    const checked = (tolerance?: number) => {
      const b = bars(rows, 300);
      holdToRange(b, 300, all(b), half([728.2, 729.5]), tolerance);
      return [row(b, 0), row(b, 1)];
    };
    expect(checked()).toEqual(rows);
    expect(checked(0.0025)).toEqual([[728.7, 728.78, 728.7, 728.78], rows[1]]);
  });

  it('allows a cent either way on a cheap stock', () => {
    const b = bars([[1.52, 1.53, 1.52, 1.52]], 1800);
    holdToRange(b, 1800, all(b), half([1.51, 1.52]), 0.0025);
    expect(row(b, 0)).toEqual([1.52, 1.53, 1.52, 1.52]);
  });

  it('straightens out a bar made of one stray trade', () => {
    const b = bars([[240, 240.5, 239.5, 240], [225.64, 225.64, 225.64, 225.64], [240, 240.2, 239.9, 240]], 1800);
    holdToRange(b, 1800, all(b), half([239.5, 240.5], [239.8, 240.3], [239.9, 240.2]));
    expect(row(b, 1)).toEqual([239.8, 239.8, 239.8, 239.8]);
  });

  it('leaves small differences and uncovered bars alone, and says which were covered', () => {
    const rows: Row[] = [[100, 100.5, 99.6, 100], [100, 110, 99, 100], [100, 100, 100, 100]];
    const b = bars(rows, 1800);
    expect(holdToRange(b, 1800, all(b), half([99.9, 100.2]))).toEqual([true, false, false]);
    expect(b).toEqual(bars(rows, 1800));
  });

  it('never holds back the newest price', () => {
    const b = bars([[100, 100.1, 99.9, 100], [100, 112, 100, 112]], 1800);
    holdToRange(b, 1800, all(b), half([99.9, 100.1], [99.9, 100.1]));
    expect(row(b, 1)).toEqual([100, 112, 100, 112]);
  });

  it('ignores a source that disagrees about the regular session before', () => {
    // It has not applied a 2-for-1 split yet.
    const rows: Row[] = [[100, 101, 99, 100], [100, 100.5, 99.5, 100], [100, 100.5, 99.5, 100]];
    const b = bars(rows, 1800);
    holdToRange(b, 1800, [false, true, true], half([198, 202], [199, 201], [199, 201]));
    expect(b).toEqual(bars(rows, 1800));
  });
});

describe('doubtfulBars', () => {
  it('picks the marked bars that moved, also when only from the bar before', () => {
    const b = bars([[100, 100.1, 99.9, 100], [100, 100.1, 94, 100], [96, 96, 96, 96], [96, 96.1, 95.9, 96]]);
    expect(doubtfulBars(b, [true, true, true, true])).toEqual([60, 120]);
    expect(doubtfulBars(b, [true, false, true, true])).toEqual([120]);
  });
});
