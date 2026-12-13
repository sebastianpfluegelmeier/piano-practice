import { it, expect } from 'vitest';
import { articles } from '../src/wiki';
import { FAMILIES } from '../src/engine';

it('the guide has every exercise type, and scale fingering for all 24 keys (melodic minor: two tables each)', () => {
  const all = articles();
  for (const f of FAMILIES) expect(all.some((a) => a.id === `family-${f.id}`), f.id).toBe(true);
  const scales = all.find((a) => a.id === 'scale-fingering')!;
  expect((scales.html.match(/class="fing-table"/g) ?? []).length).toBe(48);
  // C major: RH 1 2 3 1 2 3 4 5 in the table.
  expect(scales.html).toContain('C major');
  const arps = all.find((a) => a.id === 'arpeggio-fingering')!;
  expect(arps.html).toContain('RH 4-1-2-4');
});
