import { describe, expect, it } from 'vitest';
import { HISTORY_RECENT, myShotHistory } from './historyFilter';

const turn = (n: number, by: number, target: number) => ({ n, by, target });

describe('historique de l’onglet Tirer', () => {
  it('ne garde que mes coups, du plus récent au plus ancien', () => {
    const log = [turn(1, 0, 1), turn(2, 1, 0), turn(3, 0, 1), turn(4, 1, 0)];
    const { recent, older } = myShotHistory(log, 0, null);
    expect(recent.map((e) => e.n)).toEqual([3, 1]);
    expect(older).toEqual([]);
  });

  it('les coups de l’adversaire ne sont jamais dedans, même quand il me vise', () => {
    const log = [turn(1, 1, 0), turn(2, 1, 0)];
    expect(myShotHistory(log, 0, null).recent).toEqual([]);
  });

  it('grille ouverte : seulement mes coups sur cette grille (à 3-4 joueurs)', () => {
    const log = [turn(1, 0, 1), turn(2, 0, 2), turn(3, 2, 1), turn(4, 0, 1), turn(5, 0, 0)];
    expect(myShotHistory(log, 0, 1).recent.map((e) => e.n)).toEqual([4, 1]);
    expect(myShotHistory(log, 0, 2).recent.map((e) => e.n)).toEqual([2]);
    // sans grille ouverte : tous mes coups, sorts sur moi-même compris
    expect(myShotHistory(log, 0, null).recent.map((e) => e.n)).toEqual([5, 4, 2, 1]);
  });

  it('au-delà de la limite, les plus anciens sont repliés, sans perte ni doublon', () => {
    const log = Array.from({ length: HISTORY_RECENT + 5 }, (_, i) => turn(i + 1, 0, 1));
    const { recent, older } = myShotHistory(log, 0, null);
    expect(recent).toHaveLength(HISTORY_RECENT);
    expect(older).toHaveLength(5);
    expect(recent[0].n).toBe(HISTORY_RECENT + 5);
    expect(older[older.length - 1].n).toBe(1);
    expect(new Set([...recent, ...older].map((e) => e.n)).size).toBe(HISTORY_RECENT + 5);
  });

  it('journal vide : rien', () => {
    expect(myShotHistory([], 0, null)).toEqual({ recent: [], older: [] });
  });
});
