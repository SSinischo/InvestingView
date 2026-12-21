import { describe, expect, it } from 'vitest';
import { decodePricingData, pricingToTick } from './yahooStream.ts';
import { tzOffset } from './tz.ts';
import { defaultNotifyPrefs, normalizeNotifyPrefs } from './notify.ts';
import { parseInterval } from '../src/lib/intervals.ts';

describe('yahooStream protobuf decoder & tick normalization', () => {
  it('throws cleanly on a truncated varint instead of returning corrupt data', () => {
    // 0x80 continuation bit set on final byte -> truncated varint
    expect(() => decodePricingData(new Uint8Array([0x08, 0x80]))).toThrow('bad varint');
  });

  it('decodes valid PricingData fields and stops cleanly on truncated fixed fields', () => {
    // field 1 (string "AAPL") + truncated field 2 (float32 needing 4 bytes, only 2 present)
    const buf = new Uint8Array([0x0a, 0x04, 65, 65, 80, 76, 0x15, 0x00, 0x00]);
    const decoded = decodePricingData(buf);
    expect(decoded.id).toBe('AAPL');
    expect(decoded.price).toBeUndefined();
  });

  it('rejects zero, negative, NaN and Infinity prices in pricingToTick', () => {
    expect(pricingToTick({ id: 'AAPL', price: 0 })).toBeNull();
    expect(pricingToTick({ id: 'AAPL', price: -5 })).toBeNull();
    expect(pricingToTick({ id: 'AAPL', price: NaN })).toBeNull();
    expect(pricingToTick({ id: 'AAPL', price: Infinity })).toBeNull();
  });

  it('preserves precision for sub-$0.0001 crypto and falls back on non-positive timestamps', () => {
    const tick = pricingToTick({ id: 'PEPE-USD', price: 0.00000842, time: 0, change: 0.00000031, changePercent: 3.82 });
    expect(tick).not.toBeNull();
    expect(tick!.p).toBeCloseTo(0.00000842, 10);
    expect(tick!.c).toBeCloseTo(0.00000031, 10);
    expect(tick!.t).toBeGreaterThan(1_700_000_000_000);
  });
});

describe('tzOffset', () => {
  it('returns 0 for non-finite timestamps instead of throwing', () => {
    expect(tzOffset(NaN, 'America/New_York')).toBe(0);
    expect(tzOffset(Infinity, 'America/New_York')).toBe(0);
    expect(tzOffset(-Infinity, 'Europe/London')).toBe(0);
  });

  it('handles half-hour DST offset zones accurately', () => {
    // Australia/Lord_Howe switches between UTC+10:30 (winter) and UTC+11:00 (summer)
    const winter = Date.UTC(2026, 6, 1, 0, 0) / 1000;
    const summer = Date.UTC(2026, 0, 1, 0, 0) / 1000;
    expect(tzOffset(winter, 'Australia/Lord_Howe')).toBe(10.5 * 3600);
    expect(tzOffset(summer, 'Australia/Lord_Howe')).toBe(11 * 3600);
  });
});

describe('normalizeNotifyPrefs numeric coercion', () => {
  it('ignores null, empty strings, and booleans instead of coercing them to 0 or 1', () => {
    const def = defaultNotifyPrefs();
    const p = normalizeNotifyPrefs({
      maxPerDay: null,
      moves: [{ id: 'r1', threshold: '', step: false, scope: 'market', minCapB: null }],
      volume: { enabled: true, lists: 'all', multiple: '' },
    });
    expect(p.maxPerDay).toBe(def.maxPerDay);
    expect(p.moves[0].threshold).toBe(5);
    expect(p.moves[0].step).toBe(0);
    expect(p.moves[0].minCapB).toBe(10);
    expect(p.volume.multiple).toBe(3);
  });
});

describe('parseInterval case normalization', () => {
  it('normalizes 2d, 3w, 4H while preserving m (minute) vs M (month)', () => {
    expect(parseInterval('2d').id).toBe('2D');
    expect(parseInterval('3w').id).toBe('3W');
    expect(parseInterval('4H').id).toBe('4h');
    expect(parseInterval('5m').kind).toBe('intraday');
    expect(parseInterval('5M').kind).toBe('monthly');
  });
});
