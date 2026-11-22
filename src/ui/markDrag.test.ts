import { describe, expect, it } from 'vitest';
import { applyDrag, cellsBetween, dragMode, paintCell } from './markDrag';

describe('glisser dans le carnet', () => {
  it('comble les cases sautées en ligne droite', () => {
    expect(cellsBetween({ r: 2, c: 2 }, { r: 2, c: 5 })).toEqual([
      { r: 2, c: 3 },
      { r: 2, c: 4 },
      { r: 2, c: 5 },
    ]);
    expect(cellsBetween({ r: 0, c: 0 }, { r: 3, c: 3 }).at(-1)).toEqual({ r: 3, c: 3 });
    expect(cellsBetween({ r: 4, c: 4 }, { r: 4, c: 4 })).toEqual([]);
    expect(cellsBetween({ r: 5, c: 5 }, { r: 3, c: 4 })).toHaveLength(2);
  });

  it('décide le sens avec la première case', () => {
    expect(dragMode('x', 'x')).toBe('remove');
    expect(dragMode('x', undefined)).toBe('set');
    expect(dragMode('x', 'o')).toBe('set');
    expect(dragMode('erase', 'x')).toBe('erase');
  });

  it('pose, retire ou efface', () => {
    const base = { '0,0': 'x', '0,1': 'o' } as const;
    expect(paintCell(base, '0,1', 'x', 'set')).toEqual({ '0,0': 'x', '0,1': 'x' });
    expect(paintCell(base, '0,0', 'x', 'remove')).toEqual({ '0,1': 'o' });
    expect(paintCell(base, '0,1', 'x', 'remove')).toEqual(base); // une autre marque n'est pas retirée
    expect(paintCell(base, '0,0', 'erase', 'erase')).toEqual({ '0,1': 'o' });
    expect(base).toEqual({ '0,0': 'x', '0,1': 'o' }); // pas de mutation
  });

  it('rejoue le glisser sur l\'état courant sans perdre les notes arrivées entre-temps', () => {
    const courant = { '0,0': 'x', '5,5': '?' } as const; // '5,5' est arrivée pendant le geste
    const r = { tool: 'o', mode: 'set', cells: ['0,0', '0,1'], erased: new Set<string>() } as const;
    expect(applyDrag(courant, { ...r, cells: [...r.cells] })).toEqual({ '0,0': 'o', '0,1': 'o', '5,5': '?' });
  });
});
