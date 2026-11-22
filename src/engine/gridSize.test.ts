// Taille de grille réglable (6 à 14) : jeu de pièces, empreinte, placement, laser, zones des sorts, munitions.
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET, COLOR_IDS } from '../config/pieces';
import { buildGrid, catalogFits, randomPlacement, seededRandom, tryRandomPlacement, validatePlacement, type Grid } from './board';
import { DEFAULT_GRID_SIZE, MAX_GRID_SIZE, MIN_GRID_SIZE, colLabels, edgeLabel, inBounds, isGridSize, isValidEdge, type Corner, type Edge, type Side } from './geometry';
import { frontCell, traceFront, traceLaser } from './laser';
import { ammoFor, ammoLeft, outcomeOf } from './modes';
import { catalogOf, gridSizeOf, maxCellsFor, pieceSetErrors, setHash, type PieceSet } from './pieces';
import { blockCells, centerCells, centerSpan, diagCells, halfCells, lineCells, randomSpot, ringCells, zoneCells } from './spells';

const E = (side: Side, index: number): Edge => ({ side, index });
const sized = (set: PieceSet, gridSize: unknown): PieceSet => ({ ...set, gridSize } as PieceSet);
const errorsOf = (set: unknown) => pieceSetErrors(set, COLOR_IDS, (c) => catalogFits(c));

/** Petit jeu : deux carrés et une barre de 3 (11 cases), qui tient même sur 6 × 6. */
const SMALL: PieceSet = {
  id: 'petit',
  name: 'Petit',
  shapes: CLASSIC_SET.shapes.filter((s) => s.id === 'carre' || s.id === 'barre3'),
  entries: [
    { shape: 'carre', color: 'rouge', count: 2 },
    { shape: 'barre3', color: 'bleu', count: 1 },
  ],
};

function emptyGrid(size: number): Grid {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

describe('taille de grille : constantes et jeu de pièces', () => {
  it('bornes 6 à 14, 10 par défaut ; lettres de colonnes jusqu’à N', () => {
    expect([MIN_GRID_SIZE, DEFAULT_GRID_SIZE, MAX_GRID_SIZE]).toEqual([6, 10, 14]);
    expect(colLabels(14).join('')).toBe('ABCDEFGHIJKLMN');
    expect(colLabels(6).join('')).toBe('ABCDEF');
    expect(edgeLabel(E('top', 13))).toBe('N haut');
    expect(edgeLabel(E('left', 13))).toBe('14 gauche');
    for (const ok of [6, 7, 10, 13, 14]) expect(isGridSize(ok)).toBe(true);
    for (const bad of [5, 15, 0, -10, 10.5, '12', NaN, Infinity, null, undefined]) expect(isGridSize(bad)).toBe(false);
  });

  it('un jeu sans gridSize (prédéfini, ancien jeu enregistré) se joue en 10', () => {
    expect(CLASSIC_SET.gridSize).toBeUndefined();
    expect(gridSizeOf(CLASSIC_SET)).toBe(10);
    expect(catalogOf(CLASSIC_SET).size).toBe(10);
    expect(gridSizeOf(null)).toBe(10);
    const old = JSON.parse(JSON.stringify({ id: 'vieux', name: 'Vieux', shapes: SMALL.shapes, entries: SMALL.entries })) as PieceSet;
    expect(errorsOf(old)).toEqual([]);
    expect(catalogOf(old).size).toBe(10);
    expect(catalogOf(sized(SMALL, 12)).size).toBe(12);
  });

  it('pieceSetErrors refuse 5, 15 et les valeurs non entières ; accepte 6 et 14', () => {
    for (const bad of [5, 15, 0, 10.5, 6.0001, '12', NaN, null, true, [12]]) {
      const errs = errorsOf(sized(SMALL, bad));
      expect(errs.length, String(bad)).toBeGreaterThan(0);
      expect(errs.join(' '), String(bad)).toMatch(/Taille de grille invalide/);
    }
    expect(errorsOf(sized(SMALL, 6))).toEqual([]);
    expect(errorsOf(sized(SMALL, 14))).toEqual([]);
    expect(errorsOf(sized(CLASSIC_SET, 14))).toEqual([]);
  });

  it('limite de cases : la moitié de la grille (50 sur 10 × 10)', () => {
    expect(maxCellsFor(10)).toBe(50);
    expect(maxCellsFor(6)).toBe(18);
    expect(maxCellsFor(7)).toBe(24);
    expect(maxCellsFor(14)).toBe(98);
    // Classique : 18 cases, tout juste admis sur 6 × 6 ; avec une barre de 3 en plus (21), refusé.
    expect(errorsOf(sized(CLASSIC_SET, 6))).toEqual([]);
    const bigger: PieceSet = { ...sized(CLASSIC_SET, 6), entries: CLASSIC_SET.entries.map((e) => (e.shape === 'barre3' ? { ...e, count: 2 } : e)) };
    expect(errorsOf(bigger).join(' ')).toContain('au plus 18 sur 36');
    expect(errorsOf({ ...bigger, gridSize: 7 })).toEqual([]);
  });

  it('catalogFits teste le placement à la taille du jeu', () => {
    // 8 barres de 5 (40 cases) : impossible sur 6 × 6 (36 cases), possible sur 10 × 10 et 14 × 14.
    const bar5 = { id: 'b5', name: 'Barre 5', parts: [0, 1, 2, 3, 4].map((c) => ({ r: 0, c })) };
    const bars: PieceSet = { id: 'barres', name: 'Barres', shapes: [bar5], entries: ['rouge', 'bleu'].map((color) => ({ shape: 'b5', color, count: 4 })) };
    expect(catalogFits(catalogOf(sized(bars, 6)))).toBe(false);
    expect(catalogFits(catalogOf(bars))).toBe(true);
    expect(catalogFits(catalogOf(sized(bars, 14)))).toBe(true);
    expect(catalogFits(catalogOf(sized(SMALL, 6)))).toBe(true);
    // le message d'échec donne la taille du jeu
    expect(pieceSetErrors(sized(SMALL, 6), COLOR_IDS, () => false)).toEqual(['Impossible de placer toutes ces pièces sur une grille de 6 × 6.']);
    expect(pieceSetErrors(SMALL, COLOR_IDS, () => false)).toEqual(['Impossible de placer toutes ces pièces sur une grille de 10 × 10.']);
  });

  it('empreinte : sans taille = taille 10 ; une autre taille change l’empreinte', () => {
    expect(setHash(sized(CLASSIC_SET, 10))).toBe(setHash(CLASSIC_SET));
    expect(setHash(sized(CLASSIC_SET, 12))).not.toBe(setHash(CLASSIC_SET));
    expect(setHash(sized(CLASSIC_SET, 12))).not.toBe(setHash(sized(CLASSIC_SET, 14)));
    expect(setHash(sized(SMALL, 6))).not.toBe(setHash(SMALL));
  });
});

describe('taille de grille : placement', () => {
  it('validatePlacement et buildGrid suivent la taille du jeu', () => {
    const cat6 = catalogOf(sized(SMALL, 6));
    const cat14 = catalogOf(sized(SMALL, 14));
    const bar = cat6.pieces.find((p) => p.shape === 'barre3')!.id;
    // barre horizontale de 3 en colonne 4 : déborde sur 6 × 6 (colonnes 4..6), tient sur 14 × 14
    expect(validatePlacement([{ pieceId: bar, r: 0, c: 4, rot: 0 }], cat6).map((e) => e.kind)).toEqual(['out-of-bounds']);
    expect(validatePlacement([{ pieceId: bar, r: 0, c: 3, rot: 0 }], cat6)).toEqual([]);
    expect(validatePlacement([{ pieceId: bar, r: 13, c: 11, rot: 0 }], cat14)).toEqual([]);
    expect(validatePlacement([{ pieceId: bar, r: 13, c: 12, rot: 0 }], cat14).map((e) => e.kind)).toEqual(['out-of-bounds']);
    expect(buildGrid([], cat6).length).toBe(6);
    expect(buildGrid([], cat14).length).toBe(14);
    expect(buildGrid([], cat14)[13].length).toBe(14);
  });

  it('placement au hasard : toujours dans la grille, et utilise toute la grille de 14', () => {
    for (const size of [6, 14]) {
      const cat = catalogOf(sized(SMALL, size));
      let maxRow = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const ps = randomPlacement(cat, { random: seededRandom(seed) });
        expect(validatePlacement(ps, cat, { requireAll: true })).toEqual([]);
        for (const p of ps) maxRow = Math.max(maxRow, p.r);
      }
      if (size === 14) expect(maxRow).toBeGreaterThan(9);
    }
    // randomSpot (Tempête, Déménagement, Résurrection) : à la taille du jeu
    const cat6 = catalogOf(sized(SMALL, 6));
    const bar = cat6.pieces.find((p) => p.shape === 'barre3')!.id;
    for (let seed = 1; seed <= 20; seed++) {
      const spot = randomSpot([], cat6, bar, seededRandom(seed))!;
      expect(validatePlacement([spot], cat6)).toEqual([]);
    }
    expect(tryRandomPlacement(catalogOf(sized(CLASSIC_SET, 14)), { random: seededRandom(3) })).not.toBeNull();
  });
});

describe('taille de grille : laser et rebonds sur les bords', () => {
  it('grille vide : le laser ressort en face, au bon index, à 6 et à 14', () => {
    for (const size of [6, 14]) {
      const last = size - 1;
      expect(traceLaser(emptyGrid(size), E('top', last)).exit).toEqual(E('bottom', last));
      expect(traceLaser(emptyGrid(size), E('left', last)).exit).toEqual(E('right', last));
      expect(traceLaser(emptyGrid(size), E('bottom', 0)).exit).toEqual(E('top', 0));
      expect(traceLaser(emptyGrid(size), E('right', 0)).path.at(-1)).toEqual({ x: 0, y: 0.5 });
      expect(traceLaser(emptyGrid(size), E('top', last)).path.at(-1)).toEqual({ x: last + 0.5, y: size });
    }
  });

  it('face plate dans le coin opposé : retour au point d’entrée', () => {
    for (const size of [6, 14]) {
      const g = emptyGrid(size);
      g[size - 1][size - 1] = { pieceId: 'p' };
      const res = traceLaser(g, E('right', size - 1));
      expect(res.exit).toEqual(E('right', size - 1));
      expect(res.hits).toEqual(['p']);
      const far = traceLaser(g, E('left', size - 1)); // traverse toute la ligne avant de rebondir
      expect(far.exit).toEqual(E('left', size - 1));
      expect(far.path[1]).toEqual({ x: size - 1, y: size - 0.5 });
    }
  });

  it('miroir dans le coin haut-droit : le laser tourne et sort par le bas de la dernière colonne', () => {
    for (const size of [6, 14]) {
      const g = emptyGrid(size);
      g[0][size - 1] = { pieceId: 'm', corner: 'NE' as Corner }; // côtés ouverts : bas et gauche
      const res = traceLaser(g, E('left', 0));
      expect(res.exit).toEqual(E('bottom', size - 1));
      expect(res.hits).toEqual(['m']);
      // trajet réversible
      expect(traceLaser(g, E('bottom', size - 1)).exit).toEqual(E('left', 0));
    }
  });

  it('tir de face : distance jusqu’à 14, case retrouvée par frontCell', () => {
    const g = emptyGrid(14);
    g[7][13] = { pieceId: 'f' };
    const res = traceFront(g, E('left', 7));
    expect(res.hit).toMatchObject({ pieceId: 'f', dist: 14, r: 7, c: 13 });
    expect(frontCell(E('left', 7), 14, 14)).toEqual({ r: 7, c: 13 });
    expect(traceFront(emptyGrid(6), E('top', 5)).exit).toEqual(E('bottom', 5));
    expect(frontCell(E('bottom', 2), 6, 6)).toEqual({ r: 0, c: 2 });
  });

  it('bords valides selon la taille', () => {
    expect(isValidEdge(E('top', 13), 14)).toBe(true);
    expect(isValidEdge(E('top', 13), 10)).toBe(false);
    expect(isValidEdge(E('right', 6), 6)).toBe(false);
    expect(isValidEdge(E('right', 5), 6)).toBe(true);
    expect(inBounds({ r: 13, c: 13 }, 14)).toBe(true);
    expect(inBounds({ r: 6, c: 0 }, 6)).toBe(false);
  });
});

describe('taille de grille : zones des sorts', () => {
  it('lignes, diagonales, contour, bloc et voisinage à 6 et à 14', () => {
    expect(lineCells('row', 13, 14)).toHaveLength(14);
    expect(lineCells('col', 5, 6).at(-1)).toEqual({ r: 5, c: 5 });
    expect(diagCells('anti', 14).at(-1)).toEqual({ r: 13, c: 0 });
    expect(diagCells('main', 6)).toHaveLength(6);
    expect(ringCells(6)).toHaveLength(20);
    expect(ringCells(10)).toHaveLength(36);
    expect(ringCells(14)).toHaveLength(52);
    expect(blockCells(13, 13, 14)).toEqual([{ r: 12, c: 12 }, { r: 12, c: 13 }, { r: 13, c: 12 }, { r: 13, c: 13 }]);
    expect(blockCells(5, 5, 6)[0]).toEqual({ r: 4, c: 4 });
    expect(zoneCells(13, 13, 14)).toHaveLength(4);
    expect(zoneCells(6, 6, 14)).toHaveLength(9);
  });

  it('moitiés : même taille des deux côtés, la ligne du milieu exclue sur une grille impaire', () => {
    expect(halfCells('top', 10)).toHaveLength(50);
    expect(halfCells('top', 10).every((c) => c.r < 5)).toBe(true);
    expect(halfCells('bottom', 10).every((c) => c.r >= 5)).toBe(true);
    for (const size of [6, 7, 13, 14]) {
      const k = Math.floor(size / 2);
      for (const half of ['top', 'bottom', 'left', 'right'] as const) expect(halfCells(half, size)).toHaveLength(k * size);
    }
    expect(halfCells('bottom', 7).some((c) => c.r === 3)).toBe(false);
    expect(halfCells('top', 7).some((c) => c.r === 3)).toBe(false);
  });

  it('centre : 4 × 4 sur 10, proportionnel et centré aux autres tailles', () => {
    expect(centerCells(10)).toEqual(Array.from({ length: 16 }, (_, i) => ({ r: 3 + Math.floor(i / 4), c: 3 + (i % 4) })));
    const spans = [6, 7, 8, 9, 10, 11, 12, 13, 14].map(centerSpan);
    expect(spans).toEqual([2, 3, 4, 3, 4, 5, 4, 5, 6]);
    for (const size of [6, 7, 13, 14]) {
      const cells = centerCells(size);
      const span = centerSpan(size);
      expect(cells).toHaveLength(span * span);
      const min = Math.min(...cells.map((c) => c.r));
      const max = Math.max(...cells.map((c) => c.c));
      expect(min).toBe(size - 1 - max); // marge égale des deux côtés
    }
  });
});

describe('taille de grille : munitions limitées', () => {
  it('15 tirs sur 10 × 10, proportionnel au côté de la grille', () => {
    expect(ammoFor(10)).toBe(15);
    expect(ammoFor(6)).toBe(9);
    expect(ammoFor(14)).toBe(21);
    expect(ammoLeft([], 0)).toBe(15); // sans taille : 10 (anciennes parties)
    expect(ammoLeft([], 0, 14)).toBe(21);
    const shot = (by: 0 | 1) => ({ by, target: (1 - by) as 0 | 1, action: { kind: 'shot' }, result: { kind: 'shot' } });
    const pass = (by: 0 | 1) => ({ by, target: by, action: { kind: 'spell', spell: 'self', opt: 'pass' }, result: { kind: 'spell' } });
    // 9 tirs chacun puis un passage : partie finie sur 6 × 6, pas sur 10 × 10
    const log = [...Array.from({ length: 9 }, () => [shot(0), shot(1)]).flat(), pass(0), pass(1)];
    expect(outcomeOf('ammo', log, 2, 6).over).toBe(true);
    expect(outcomeOf('ammo', log, 2, 10).over).toBe(false);
  });
});

describe('placement au hasard : repli à graine fixe', () => {
  it('ne lève pas d’erreur quand le tirage normal échoue sur un jeu validé par catalogFits', () => {
    const cat = catalogOf(sized(SMALL, 6));
    expect(catalogFits(cat)).toBe(true);
    // Un hasard « bloqué » qui vise toujours le même endroit : le tirage normal échoue.
    const stuck = () => 0;
    expect(tryRandomPlacement(cat, { random: stuck, attempts: 5 })).toBeNull();
    const ps = randomPlacement(cat, { random: stuck, attempts: 5 });
    expect(ps).toHaveLength(cat.pieces.length);
    expect(validatePlacement(ps, cat)).toEqual([]);
  });
});
