// Minimal protobuf decoder for Yahoo's streamer "PricingData" message. Shared by the server and the browser.
import type { Tick } from './types.ts';

// field number -> [name, kind]
const FIELDS: Record<number, [string, 'string' | 'float' | 'sint64' | 'int' | 'double']> = {
  1: ['id', 'string'],
  2: ['price', 'float'],
  3: ['time', 'sint64'],
  4: ['currency', 'string'],
  5: ['exchange', 'string'],
  6: ['quoteType', 'int'],
  7: ['marketHours', 'int'],
  8: ['changePercent', 'float'],
  9: ['dayVolume', 'sint64'],
  10: ['dayHigh', 'float'],
  11: ['dayLow', 'float'],
  12: ['change', 'float'],
  13: ['shortName', 'string'],
  14: ['expireDate', 'sint64'],
  15: ['openPrice', 'float'],
  16: ['previousClose', 'float'],
  17: ['strikePrice', 'float'],
  18: ['underlyingSymbol', 'string'],
  19: ['openInterest', 'sint64'],
  20: ['optionsType', 'int'],
  21: ['miniOption', 'sint64'],
  22: ['lastSize', 'sint64'],
  23: ['bid', 'float'],
  24: ['bidSize', 'sint64'],
  25: ['ask', 'float'],
  26: ['askSize', 'sint64'],
  27: ['priceHint', 'sint64'],
  28: ['vol24hr', 'sint64'],
  29: ['volAllCurrencies', 'sint64'],
  30: ['fromCurrency', 'string'],
  31: ['lastMarket', 'string'],
  32: ['circulatingSupply', 'double'],
  33: ['marketCap', 'double'],
};

export function decodePricingData(buf: Uint8Array): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;
  const varint = (): number => {
    let result = 0;
    let mul = 1;
    for (;;) {
      const b = buf[pos++];
      result += (b & 0x7f) * mul;
      if (!(b & 0x80)) break;
      mul *= 128;
      if (pos > buf.length) throw new Error('bad varint');
    }
    return result;
  };
  while (pos < buf.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    const def = FIELDS[field];
    let value: string | number | undefined;
    if (wire === 0) {
      const raw = varint();
      if (def?.[1] === 'sint64') value = raw % 2 === 0 ? raw / 2 : -(raw + 1) / 2;
      else value = raw;
    } else if (wire === 1) {
      value = view.getFloat64(pos, true);
      pos += 8;
    } else if (wire === 5) {
      value = view.getFloat32(pos, true);
      pos += 4;
    } else if (wire === 2) {
      const len = varint();
      value = new TextDecoder().decode(buf.subarray(pos, pos + len));
      pos += len;
    } else {
      break; // unsupported wire type
    }
    if (def && value !== undefined) out[def[0]] = value;
  }
  return out;
}

const round = (n: unknown, d = 6) => (typeof n === 'number' ? Math.round(n * 10 ** d) / 10 ** d : undefined);

export function pricingToTick(m: Record<string, string | number>): Tick | null {
  if (typeof m.id !== 'string' || typeof m.price !== 'number') return null;
  let t = typeof m.time === 'number' ? m.time : Date.now();
  if (t < 1e11) t *= 1000; // seconds -> ms
  else if (t > 1e14) t = Math.floor(t / 1000); // micro -> ms
  const tick: Tick = { s: m.id, p: round(m.price)!, t };
  if (typeof m.change === 'number') tick.c = round(m.change);
  if (typeof m.changePercent === 'number') tick.cp = round(m.changePercent, 4);
  if (typeof m.dayVolume === 'number' && m.dayVolume > 0) tick.v = m.dayVolume;
  if (typeof m.dayHigh === 'number' && m.dayHigh > 0) tick.h = round(m.dayHigh);
  if (typeof m.dayLow === 'number' && m.dayLow > 0) tick.l = round(m.dayLow);
  if (typeof m.openPrice === 'number' && m.openPrice > 0) tick.o = round(m.openPrice);
  if (typeof m.previousClose === 'number' && m.previousClose > 0) tick.pc = round(m.previousClose);
  if (typeof m.bid === 'number' && m.bid > 0) tick.b = round(m.bid);
  if (typeof m.ask === 'number' && m.ask > 0) tick.a = round(m.ask);
  if (typeof m.bidSize === 'number') tick.bs = m.bidSize;
  if (typeof m.askSize === 'number') tick.as = m.askSize;
  if (typeof m.lastSize === 'number') tick.ls = m.lastSize;
  if (typeof m.marketHours === 'number') tick.mh = m.marketHours;
  return tick;
}
