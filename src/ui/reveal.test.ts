import { describe, expect, it } from 'vitest';
import revealCss from './reveal.css?raw';
import boardViewSrc from './boardView.ts?raw';
import { REVEAL_MS, SHOCK_MS, SINK_MS, RevealTracker, claimFxOn, claimKey, revealLabel, sinkLabel, type ClaimLogTurn } from './reveal';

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

describe('sinkLabel', () => {
  it('est stable et non vide', () => {
    expect(sinkLabel('g#3')).toBe(sinkLabel('g#3'));
    expect(sinkLabel('g#3').length).toBeGreaterThan(0);
  });
});

describe('durées des animations', () => {
  it('la déclaration ratée dure un peu moins de 1,6 s et se joue une seule fois', () => {
    expect(SINK_MS).toBeGreaterThanOrEqual(1200);
    expect(SINK_MS).toBeLessThanOrEqual(1600);
    const t = new RevealTracker();
    t.sync([], 0);
    t.sync(['x'], 100);
    expect(t.elapsed('x', 100, SINK_MS)).toBe(0);
    expect(t.elapsed('x', 100 + SINK_MS - 1, SINK_MS)).toBe(SINK_MS - 1);
    expect(t.elapsed('x', 100 + SINK_MS, SINK_MS)).toBeUndefined();
    t.sync(['x'], 100 + SINK_MS + 10); // revenir sur l'onglet : pas rejoué
    expect(t.elapsed('x', 100 + SINK_MS + 10, SINK_MS)).toBeUndefined();
  });
  it('le choc de bouclier est plus court que la déclaration ratée', () => {
    expect(SHOCK_MS).toBeLessThan(SINK_MS);
    const t = new RevealTracker();
    t.sync([], 0);
    t.sync(['s'], 0);
    expect(t.elapsed('s', SHOCK_MS - 1, SHOCK_MS)).toBe(SHOCK_MS - 1);
    expect(t.elapsed('s', SHOCK_MS, SHOCK_MS)).toBeUndefined();
  });
  it('rien n’est joué au premier rendu (rechargement)', () => {
    const t = new RevealTracker();
    t.sync(['x'], 500);
    expect(t.elapsed('x', 500, SINK_MS)).toBeUndefined();
  });
});

describe('claimFxOn : qui voit quoi', () => {
  const claim = (id: string) => ({ id });
  const turn = (n: number, by: number, target: number, result: ClaimLogTurn['result'], kind = 'claim'): ClaimLogTurn => ({
    n,
    by,
    target,
    action: { kind, claim: claim(`c${n}`) },
    result,
  });
  const log: ClaimLogTurn[] = [
    turn(0, 0, 1, { kind: 'claim', ok: false }), // raté de 0 sur la grille de 1
    turn(1, 2, 1, { kind: 'claim', ok: false }), // raté de 2 sur la grille de 1
    turn(2, 0, 1, { kind: 'claim', ok: true, shield: true }), // bouclier touché par 0
    turn(3, 2, 1, { kind: 'claim', ok: true }), // juste : animation « pièce découverte », pas la nôtre
    turn(4, 0, 2, { kind: 'claim', ok: false }), // autre grille
    turn(5, 0, 1, { kind: 'shot' }, 'shot'),
  ];
  it('Standard : tout le monde voit les déclarations ratées et les boucliers touchés de la grille', () => {
    const forZero = claimFxOn<{ id: string }>(log, 'g', 1, 0, false);
    expect(forZero.map((f) => [f.key, f.kind])).toEqual([
      [claimKey('g', 0), 'sink'],
      [claimKey('g', 1), 'sink'],
      [claimKey('g', 2), 'shield'],
    ]);
    expect(forZero[0].claim).toEqual({ id: 'c0' });
    // un troisième joueur, qui n'a rien déclaré, voit la même chose
    expect(claimFxOn(log, 'g', 1, 3, false)).toEqual(forZero);
  });
  it('ne montre rien sur une autre grille, ni les déclarations justes, ni les tirs', () => {
    expect(claimFxOn(log, 'g', 2, 0, false).map((f) => f.key)).toEqual([claimKey('g', 4)]);
    expect(claimFxOn(log, 'g', 3, 0, false)).toEqual([]);
  });
  it('Brouillard : seulement mes propres déclarations (aucune fuite des coups des autres)', () => {
    expect(claimFxOn(log, 'g', 1, 0, true).map((f) => f.key)).toEqual([claimKey('g', 0), claimKey('g', 2)]);
    expect(claimFxOn(log, 'g', 1, 2, true).map((f) => f.key)).toEqual([claimKey('g', 1)]);
    expect(claimFxOn(log, 'g', 1, 3, true)).toEqual([]);
  });
  it('un joueur ne voit pas d’animation pour ce qui vise sa propre grille depuis lui-même', () => {
    expect(claimFxOn([turn(9, 1, 1, { kind: 'claim', ok: false })], 'g', 1, 1, false)).toEqual([]);
  });
  it('un Camouflage (juste affiché comme raté) joue la même animation qu’un vrai raté', () => {
    // le journal public ne distingue pas les deux : { ok: false }
    const camo = [turn(7, 0, 1, { kind: 'claim', ok: false })];
    expect(claimFxOn(camo, 'g', 1, 0, false)).toEqual(claimFxOn([turn(7, 0, 1, { kind: 'claim', ok: false })], 'g', 1, 0, false));
    expect(claimFxOn(camo, 'g', 1, 0, false)[0].kind).toBe('sink');
  });
});

describe('« la pièce coule » : le CSS finit avant SINK_MS', () => {
  it('chaque animation sk-* (délai + --bd max + durée) se termine au plus tard à SINK_MS', () => {
    const css = revealCss;
    const board = boardViewSrc;
    const step = Number(/'--bd',\s*`\$\{i \* (\d+)\}ms`/.exec(board.slice(board.indexOf('sk-bubble')))![1]);
    const bdMax = step * 3; // 4 bulles, i = 0..3
    const rules = [...css.matchAll(/^\.(sink-fx \.sk-shape|sk-wave|sk-ring|sk-bubble|sk-label-pop)\s*\{[^}]*?animation:\s*([^;]*);/gm)];
    expect(rules.length).toBe(5);
    const end = (decl: string, extra = 0) => Number(/\s(\d+)ms/.exec(decl)![1]) + Number(/\+ (\d+)ms/.exec(decl)?.[1] ?? 0) + extra;
    for (const [, name, decl] of rules) expect(end(decl, decl.includes('--bd') ? bdMax : 0), name).toBeLessThanOrEqual(SINK_MS);
    const ring = rules.find((r) => r[1] === 'sk-ring')![2];
    const ring2 = Number(/\.sk-ring-2\s*\{[^}]*animation-delay:\s*calc\(var\(--rv-t, 0ms\) \+ (\d+)ms\)/.exec(css)![1]);
    expect(ring2 + Number(/\s(\d+)ms/.exec(ring)![1])).toBeLessThanOrEqual(SINK_MS);
  });
});
