import { describe, expect, it } from 'vitest';
import { REVEAL_MS, RevealTracker, claimKey, revealLabel } from './reveal';

describe('claimKey', () => {
  it('distingue la partie et le tour', () => {
    expect(claimKey('g1', 4)).toBe(claimKey('g1', 4));
    expect(claimKey('g1', 4)).not.toBe(claimKey('g2', 4));
    expect(claimKey('g1', 4)).not.toBe(claimKey('g1', 5));
  });
});

describe('RevealTracker', () => {
  it('ne rejoue rien au premier rendu (rechargement, reconnexion)', () => {
    const t = new RevealTracker();
    t.sync(['a', 'b'], 1000);
    expect(t.elapsed('a', 1000)).toBeUndefined();
    expect(t.elapsed('b', 1100)).toBeUndefined();
  });
  it('anime une nouvelle déclaration, et reprend là où elle en était à chaque rendu', () => {
    const t = new RevealTracker();
    t.sync(['a'], 1000);
    t.sync(['a', 'c'], 5000);
    expect(t.elapsed('c', 5000)).toBe(0);
    t.sync(['a', 'c'], 5400);
    expect(t.elapsed('c', 5400)).toBe(400);
  });
  it('s’arrête à la fin, et ne repart pas', () => {
    const t = new RevealTracker();
    t.sync([], 0);
    t.sync(['c'], 100);
    expect(t.elapsed('c', 100 + REVEAL_MS - 1)).toBe(REVEAL_MS - 1);
    expect(t.elapsed('c', 100 + REVEAL_MS)).toBeUndefined();
    t.sync(['c'], 100 + REVEAL_MS + 50);
    expect(t.elapsed('c', 100 + REVEAL_MS + 50)).toBeUndefined();
  });
  it('une pièce découverte pendant qu’on regarde ailleurs est déjà passée', () => {
    const t = new RevealTracker();
    t.sync([], 0);
    t.sync(['c'], 100);
    expect(t.elapsed('c', 100 + 5000)).toBeUndefined();
  });
  it('inconnu : rien', () => {
    expect(new RevealTracker().elapsed('x', 0)).toBeUndefined();
  });
});

describe('revealLabel', () => {
  it('est stable pour une clé donnée', () => {
    expect(revealLabel('k')).toBe(revealLabel('k'));
    expect(revealLabel('k').length).toBeGreaterThan(0);
  });
});
