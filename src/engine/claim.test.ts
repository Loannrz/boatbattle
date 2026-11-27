import { describe, expect, it } from 'vitest';
import { BUILTIN_SHAPES, CLASSIC_SET, TRIANGLES_SET } from '../config/pieces';
import { RULES } from '../config/rules';
import { placementParts, type Placement } from './board';
import { checkClaim, claimPieces, claimPosition, type Claim } from './claim';
import { rotateParts, type Rotation } from './geometry';
import { attackerAt } from './turns';
import { catalogOf } from './pieces';

const classic = catalogOf(CLASSIC_SET);
const board: Placement[] = [
  { pieceId: 'L3.mauve.1', r: 2, c: 2, rot: 0 }, // C3, C4, D4
  { pieceId: 'tri1.mauve.1', r: 7, c: 7, rot: 2 }, // H8, coin NE
  { pieceId: 'barre3.bleu.1', r: 0, c: 5, rot: 1 }, // F1, F2, F3
];
const none = new Set<string>();

describe('déclaration de pièce coulée', () => {
  it('exacte : couleur, forme et cases (ordre libre)', () => {
    expect(checkClaim(board, none, { color: 'mauve', shape: 'L3', cells: [{ r: 3, c: 3 }, { r: 2, c: 2 }, { r: 3, c: 2 }] }, classic)).toEqual({
      ok: true,
      pieceId: 'L3.mauve.1',
    });
  });

  it('fausse si une case est fausse, manque ou est en trop', () => {
    expect(checkClaim(board, none, { color: 'mauve', shape: 'L3', cells: [{ r: 2, c: 2 }, { r: 3, c: 2 }, { r: 3, c: 4 }] }, classic).ok).toBe(false);
    expect(checkClaim(board, none, { color: 'bleu', shape: 'barre3', cells: [{ r: 0, c: 5 }, { r: 1, c: 5 }] }, classic).ok).toBe(false);
    expect(
      checkClaim(board, none, { color: 'bleu', shape: 'barre3', cells: [{ r: 0, c: 5 }, { r: 1, c: 5 }, { r: 2, c: 5 }, { r: 3, c: 5 }] }, classic).ok,
    ).toBe(false);
  });

  it('cases en double refusées', () => {
    expect(checkClaim(board, none, { color: 'bleu', shape: 'barre3', cells: [{ r: 0, c: 5 }, { r: 0, c: 5 }, { r: 1, c: 5 }] }, classic).ok).toBe(false);
  });

  it('fausse si la couleur ou la forme ne correspond pas', () => {
    const cells = [{ r: 0, c: 5 }, { r: 1, c: 5 }, { r: 2, c: 5 }];
    expect(checkClaim(board, none, { color: 'vert', shape: 'barre3', cells }, classic).ok).toBe(false);
    expect(checkClaim(board, none, { color: 'bleu', shape: 'L3', cells }, classic).ok).toBe(false);
  });

  it('petit triangle : la case suffit par défaut, orientation exigée si la règle est activée', () => {
    expect(checkClaim(board, none, { color: 'mauve', shape: 'tri1', cells: [{ r: 7, c: 7, corner: 'SW' }] }, classic).ok).toBe(true);
    const rules = { ...RULES, claimNeedsOrientation: true };
    expect(checkClaim(board, none, { color: 'mauve', shape: 'tri1', cells: [{ r: 7, c: 7, corner: 'SW' }] }, classic, rules).ok).toBe(false);
    expect(checkClaim(board, none, { color: 'mauve', shape: 'tri1', cells: [{ r: 7, c: 7, corner: 'NE' }] }, classic, rules).ok).toBe(true);
  });

  it('grand triangle : toutes les cases exactes, orientation non exigée', () => {
    const cat = catalogOf(TRIANGLES_SET);
    const t3: Placement = { pieceId: 'tri3.bleu.1', r: 4, c: 4, rot: 1 };
    const cells = placementParts(t3, cat);
    expect(cells).toHaveLength(6);
    const plain = cells.map(({ r, c }) => ({ r, c }));
    expect(checkClaim([t3], none, { color: 'bleu', shape: 'tri3', cells: plain }, cat).ok).toBe(true);
    expect(checkClaim([t3], none, { color: 'bleu', shape: 'tri3', cells: plain.slice(1) }, cat).ok).toBe(false);
    // mêmes cases que la bonne orientation, mais en miroir : refusé (cases différentes)
    const mirrored = plain.map(({ r, c }) => ({ r, c: 4 + (6 - c) }));
    expect(checkClaim([t3], none, { color: 'bleu', shape: 'tri3', cells: mirrored }, cat).ok).toBe(false);
  });

  it('plusieurs exemplaires identiques : celui qui occupe les cases est coulé', () => {
    const cat = catalogOf({ id: 'x', name: 'x', shapes: CLASSIC_SET.shapes, entries: [{ shape: 'carre', color: 'rouge', count: 2 }] });
    const ps: Placement[] = [
      { pieceId: 'carre.rouge.1', r: 0, c: 0, rot: 0 },
      { pieceId: 'carre.rouge.2', r: 5, c: 5, rot: 0 },
    ];
    expect(checkClaim(ps, none, { color: 'rouge', shape: 'carre', cells: [{ r: 5, c: 5 }] }, cat)).toEqual({ ok: true, pieceId: 'carre.rouge.2' });
  });

  it('une pièce déjà coulée ne peut plus être déclarée ; déclaration vide refusée', () => {
    expect(checkClaim(board, new Set(['L3.mauve.1']), { color: 'mauve', shape: 'L3', cells: [{ r: 2, c: 2 }, { r: 3, c: 2 }, { r: 3, c: 3 }] }, classic).ok).toBe(false);
    expect(checkClaim(board, none, { color: 'mauve', shape: 'L3', cells: [] }, classic).ok).toBe(false);
  });
});

describe('ordre des tours', () => {
  const shot = { action: { kind: 'shot' }, result: { kind: 'shot' } };
  const good = { action: { kind: 'claim' }, result: { kind: 'claim', ok: true } };
  const bad = { action: { kind: 'claim' }, result: { kind: 'claim', ok: false } };
  it('par défaut, tout coup fait passer la main (déclaration juste comprise)', () => {
    const log = [{ by: 0 as const, target: 1 as const, ...shot }, { by: 1 as const, target: 0 as const, ...good }, { by: 0 as const, target: 1 as const, ...bad }];
    expect([0, 1, 2, 3].map((n) => attackerAt(0, log, n))).toEqual([0, 1, 0, 1]);
  });
  it('règle "rejouer après une déclaration juste"', () => {
    const rules = { ...RULES, correctClaimPassesTurn: false };
    const log = [{ by: 0 as const, target: 1 as const, ...good }, { by: 0 as const, target: 1 as const, ...bad }, { by: 1 as const, target: 0 as const, ...shot }];
    expect([0, 1, 2, 3].map((n) => attackerAt(0, log, n, rules))).toEqual([0, 0, 1, 0]);
  });

  it('une pièce à flot posée sur les cases d’une pièce coulée se déclare normalement', () => {
    // Y (barre bleue) occupe F1, F2, F3 ; X (L mauve) est coulée sur ses anciennes cases, que Y recouvre ensuite.
    const dead: Placement = { pieceId: 'L3.mauve.1', r: 0, c: 5, rot: 0 };
    const y: Placement = { pieceId: 'barre3.bleu.1', r: 0, c: 5, rot: 1 };
    const both = [dead, y];
    const sunk = new Set(['L3.mauve.1']);
    const claimY = { color: 'bleu', shape: 'barre3', cells: placementParts(y, classic) };
    expect(checkClaim(both, sunk, claimY, classic)).toEqual({ ok: true, pieceId: 'barre3.bleu.1' });
    // fausse au même endroit : mauvaise couleur, ou mauvaise forme
    expect(checkClaim(both, sunk, { ...claimY, color: 'vert' }, classic).ok).toBe(false);
    expect(checkClaim(both, sunk, { color: 'mauve', shape: 'L3', cells: placementParts(dead, classic) }, classic).ok).toBe(false); // déjà coulée
  });
});

describe('position d’une pièce déclarée (dessin de la pièce coulée)', () => {
  const ROTS: Rotation[] = [0, 1, 2, 3];
  const shapeOf = (id: string) => BUILTIN_SHAPES.find((s) => s.id === id)!;
  /** Déclaration faite comme dans le carnet : les parts de la forme posée, dans leur ordre. */
  const declared = (id: string, r: number, c: number, rot: Rotation): Claim => ({
    color: 'rouge',
    shape: id,
    cells: rotateParts(shapeOf(id).parts, rot).map((p) => ({ ...p, r: p.r + r, c: p.c + c })),
  });

  it('petit triangle : garde le coin déclaré dans les 4 orientations', () => {
    for (const rot of ROTS) expect(claimPosition(declared('tri1', 4, 6, rot), shapeOf('tri1'))).toEqual({ r: 4, c: 6, rot });
  });

  it('toutes formes, symétriques comprises (barre, grand carré, S) : garde la rotation déclarée, la lettre ne saute pas', () => {
    for (const id of ['barre3', 'carre2', 'S4', 'tri2', 'L4']) {
      for (const rot of ROTS) expect(claimPosition(declared(id, 2, 3, rot), shapeOf(id))).toEqual({ r: 2, c: 3, rot });
    }
  });

  it('parts dans le désordre : le coin décide de l’orientation', () => {
    const claim = declared('tri2', 0, 0, 3);
    const shuffled = { ...claim, cells: [...claim.cells].reverse() };
    const pos = claimPosition(shuffled, shapeOf('tri2'));
    expect(pos?.rot).toBe(3);
  });

  it('petit triangle sans coin (orientation non exigée) : placé quand même', () => {
    expect(claimPosition({ color: 'rouge', shape: 'tri1', cells: [{ r: 5, c: 5 }] }, shapeOf('tri1'))).toEqual({ r: 5, c: 5, rot: 0 });
  });

  it('cases qui ne forment pas la pièce : aucune position', () => {
    expect(claimPosition({ color: 'rouge', shape: 'barre3', cells: [{ r: 0, c: 0 }, { r: 1, c: 1 }, { r: 2, c: 2 }] }, shapeOf('barre3'))).toBeNull();
  });

  it('déclaration tirée du carnet (placementParts) : même rotation que la forme posée', () => {
    const p: Placement = { pieceId: 'tri1.rouge.1', r: 3, c: 3, rot: 2 };
    expect(claimPosition({ color: 'rouge', shape: 'tri1', cells: placementParts(p, classic) }, classic.shapes.tri1)).toEqual({ r: 3, c: 3, rot: 2 });
  });
});

describe('pièces identiques : laquelle est coulée (affichage du carnet)', () => {
  // 3 carrés rouges identiques et 2 barres de 2 bleues blindées
  const twins = catalogOf({
    ...CLASSIC_SET,
    entries: [
      { shape: 'carre', color: 'rouge', count: 3 },
      { shape: 'barre2', color: 'bleu', count: 2, armored: true },
    ],
  });
  const square = (r: number, c: number): Claim => ({ color: 'rouge', shape: 'carre', cells: [{ r, c }] });
  const guess = (n: number, r: number, c: number): Placement => ({ pieceId: `carre.rouge.${n}`, r, c, rot: 0 });
  const ids = (defs: ({ id: string } | undefined)[]) => defs.map((d) => d?.id ?? null);

  it('la pièce coulée est celle du carnet posée sur les cases déclarées : les autres ne bougent pas', () => {
    const guesses = [guess(1, 0, 0), guess(2, 5, 5), guess(3, 8, 8)];
    expect(ids(claimPieces([square(5, 5)], twins, guesses))).toEqual(['carre.rouge.2']);
    expect(ids(claimPieces([square(8, 8)], twins, guesses))).toEqual(['carre.rouge.3']);
  });

  it('déclaration sans forme du carnet à cet endroit : une pièce sans forme supposée, pas une déjà posée ailleurs', () => {
    expect(ids(claimPieces([square(2, 2)], twins, [guess(1, 0, 0), guess(2, 5, 5)]))).toEqual(['carre.rouge.3']);
  });

  it('une déclaration sans forme ne prend pas la pièce d’une déclaration faite depuis le carnet', () => {
    const guesses = [guess(1, 0, 0), guess(2, 5, 5), guess(3, 8, 8)];
    // la première déclaration n'a pas de forme à son emplacement ; la seconde vient de la forme n° 3
    expect(ids(claimPieces([square(2, 2), square(8, 8)], twins, guesses))).toEqual(['carre.rouge.1', 'carre.rouge.3']);
  });

  it('sans carnet : la première pièce libre, chacune une seule fois', () => {
    expect(ids(claimPieces([square(5, 5), square(1, 1)], twins))).toEqual(['carre.rouge.1', 'carre.rouge.2']);
    expect(ids(claimPieces([square(5, 5), square(1, 1), square(2, 2), square(3, 3)], twins))).toEqual(['carre.rouge.1', 'carre.rouge.2', 'carre.rouge.3', null]);
  });

  it('`eligible` restreint les pièces possibles (bouclier : pas une pièce déjà coulée)', () => {
    const bar: Claim = { color: 'bleu', shape: 'barre2', cells: [{ r: 0, c: 0 }, { r: 0, c: 1 }] };
    expect(ids(claimPieces([bar], twins, [], (p) => p.armored === true && p.id !== 'barre2.bleu.1'))).toEqual(['barre2.bleu.2']);
    // la forme du carnet posée là désigne la pièce, même blindée
    const onSpot: Placement = { pieceId: 'barre2.bleu.2', r: 0, c: 0, rot: 0 };
    expect(ids(claimPieces([bar], twins, [onSpot], (p) => p.armored === true))).toEqual(['barre2.bleu.2']);
  });
});
