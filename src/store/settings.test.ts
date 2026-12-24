import { describe, expect, it } from 'vitest';
import { migrateSettings } from './settings';

describe('migrateSettings', () => {
  it('moves the extended-hours quote below the change once, and keeps a later choice', () => {
    expect(migrateSettings({ extMode: 'column', extFormat: 'pct' }, 3)).toMatchObject({ extMode: 'inline', extFormat: 'pct' });
    expect(migrateSettings({ extMode: 'column' }, 4)).toMatchObject({ extMode: 'column' });
  });

  it('leaves a hidden extended-hours quote hidden', () => {
    expect(migrateSettings({ extMode: 'off' }, 3)).toMatchObject({ extMode: 'off' });
  });
});
