import { beforeEach, describe, expect, it } from 'vitest';
import { MATCH_HEADER, PIN_HEADER, dynamicItems, useWatchlists, type DynamicSpec } from './watchlists';
import { blankSpec } from '../lib/dynamicLists';

const st = () => useWatchlists.getState();
const list = () => st().lists.find((l) => l.id === st().activeId)!;

function make(patch: Partial<DynamicSpec> = {}) {
  return st().createDynamic('Gainers', blankSpec({ results: ['AAA', 'BBB', 'CCC', 'DDD'], limit: 3, ...patch }));
}

describe('dynamic watchlists', () => {
  beforeEach(() => useWatchlists.setState({ lists: [{ id: 'default', name: 'W', items: ['AAPL'] }], activeId: 'default' }));

  it('builds items from pinned symbols and matches, up to the limit', () => {
    make({ pinned: ['TSLA'] });
    expect(list().items).toEqual([PIN_HEADER, 'TSLA', MATCH_HEADER, 'AAA', 'BBB', 'CCC']);
  });

  it('leaves out the pinned header when nothing is pinned', () => {
    expect(dynamicItems(blankSpec({ results: ['X'] }))).toEqual([MATCH_HEADER, 'X']);
  });

  it('adding a symbol pins it; a pinned match is not listed twice', () => {
    make();
    st().addSymbol('BBB');
    expect(list().dynamic!.pinned).toEqual(['BBB']);
    expect(list().items).toEqual([PIN_HEADER, 'BBB', MATCH_HEADER, 'AAA', 'CCC', 'DDD']);
  });

  it('removing a match hides it, removing a pin unpins it', () => {
    make({ pinned: ['TSLA'] });
    st().removeSymbol('AAA');
    expect(list().dynamic!.hidden).toEqual(['AAA']);
    expect(list().items).toEqual([PIN_HEADER, 'TSLA', MATCH_HEADER, 'BBB', 'CCC', 'DDD']);
    st().removeSymbol('TSLA');
    expect(list().dynamic!.pinned).toEqual([]);
    expect(list().dynamic!.hidden).toEqual(['AAA']);
  });

  it('dragging a match above the matches header pins it', () => {
    make({ pinned: ['TSLA'] });
    const items = list().items;
    st().moveItem(items.indexOf('CCC'), 1);
    expect(list().dynamic!.pinned).toEqual(['CCC', 'TSLA']);
    expect(list().dynamic!.hidden).toEqual([]);
  });

  it('reordering matches snaps back to the screen order', () => {
    make();
    const items = list().items;
    st().moveItem(items.indexOf('CCC'), items.indexOf('AAA'));
    expect(list().items).toEqual([MATCH_HEADER, 'AAA', 'BBB', 'CCC']);
  });

  it('unchanged results do not bump updatedAt', () => {
    const id = make();
    const before = st().updatedAt;
    st().setDynamicResults(id, ['AAA', 'BBB', 'CCC', 'DDD']);
    expect(st().updatedAt).toBe(before);
    expect(list().dynamic!.refreshed).toBeGreaterThan(0);
    st().setDynamicResults(id, ['ZZZ']);
    expect(list().items).toEqual([MATCH_HEADER, 'ZZZ']);
  });

  it('sections cannot be added; freezing keeps the current symbols', () => {
    const id = make({ pinned: ['TSLA'] });
    st().addSection('Foo');
    expect(list().items.filter((i) => i.startsWith('###'))).toEqual([PIN_HEADER, MATCH_HEADER]);
    st().freezeList(id);
    expect(list()).toEqual({ id, name: 'Gainers', items: ['TSLA', 'AAA', 'BBB', 'CCC'] });
  });

  it('a copy of a dynamic list stays dynamic and deep-clones its spec', () => {
    const id = make();
    st().duplicateList(id);
    const copy = list();
    expect(copy.dynamic?.results).toEqual(['AAA', 'BBB', 'CCC', 'DDD']);
    expect(copy.id).not.toBe(id);
    st().pin('NVDA', true, copy.id);
    expect(st().lists.find((l) => l.id === id)!.dynamic!.pinned).toEqual([]);
  });

  it('importText preserves multi-word section headers and moveItem guards bounds', () => {
    st().importText('Imported', '###BIG TECH,AAPL,MSFT,###SEMIS,NVDA');
    expect(list().items).toEqual(['###BIG TECH', 'AAPL', 'MSFT', '###SEMIS', 'NVDA']);
    st().moveItem(99, 0);
    expect(list().items).toEqual(['###BIG TECH', 'AAPL', 'MSFT', '###SEMIS', 'NVDA']);
  });
});
