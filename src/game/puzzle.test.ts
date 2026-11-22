import { describe, expect, it } from 'vitest';
import { BUILTIN_SETS, CLASSIC_SET, COLOR_IDS } from '../config/pieces';
import {
  DEFAULT_GRID_SIZE,
  LIMITS,
  buildGrid,
  pieceDef,
  placementParts,
  rotationCount,
  shapeError,
  traceLaser,
  validatePlacement,
  type Edge,
} from '../engine';
import { mulberry32, randomShapeParts, shapeKey } from '../engine/randomShape';
import { randomNames } from './puzzleNames';
import {
  PuzzleGame,
  dateKey,
  displayDate,
  formatTime,
  generatePuzzle,
  isDateKey,
  shareText,
  shiftDay,
  type Puzzle,
} from './puzzle';
import { PUZZLE_KEY, loadPuzzleSave, puzzleStats, savePuzzleDay } from './puzzleStore';
import type { KeyValueStore } from './session';

/** Plusieurs centaines de dates consécutives à partir d'une date de départ. */
function dates(count: number, from = '2026-01-01'): string[] {
  return Array.from({ length: count }, (_, i) => shiftDay(from, i));
}

const memoryStore = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

describe('dates', () => {
  it('formate et décale en date locale', () => {
    expect(dateKey(new Date(2026, 10, 18))).toBe('2026-11-18');
    expect(displayDate('2026-11-18')).toBe('18/11/2026');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(isDateKey('2026-02-30')).toBe(false);
    expect(isDateKey('2026-11-18')).toBe(true);
  });
});

describe('formes aléatoires', () => {
  it('sont valides, de la bonne taille et déterministes', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const size = 4 + (seed % 4);
      const parts = randomShapeParts(mulberry32(seed), size);
      expect(parts).toHaveLength(size);
      expect(shapeError({ id: 'x', name: 'x', parts })).toBeNull();
      expect(randomShapeParts(mulberry32(seed), size)).toEqual(parts);
    }
  });

  it('produisent des demi-cases dans une bonne part des cas', () => {
    let withMirror = 0;
    for (let seed = 1; seed <= 200; seed++) if (randomShapeParts(mulberry32(seed), 5).some((p) => p.corner)) withMirror++;
    expect(withMirror).toBeGreaterThan(80);
    expect(withMirror).toBeLessThan(200);
  });

  it('la clé d’une forme ignore la rotation', () => {
    const l = [{ r: 0, c: 0 }, { r: 1, c: 0 }, { r: 1, c: 1 }];
    const l2 = [{ r: 0, c: 1 }, { r: 0, c: 0 }, { r: 1, c: 0 }];
    expect(shapeKey(l)).toBe(shapeKey(l2));
  });
});

describe('noms', () => {
  it('sont courts, différents et déterministes', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const names = randomNames(mulberry32(seed), 10);
      expect(new Set(names).size).toBe(10);
      for (const n of names) {
        expect(n.length).toBeGreaterThan(0);
        expect(n.length).toBeLessThanOrEqual(LIMITS.maxName);
      }
      expect(randomNames(mulberry32(seed), 10)).toEqual(names);
    }
  });
});

describe('puzzle du jour : génération', () => {
  it('même date, même puzzle (formes, noms, couleurs, positions)', () => {
    for (const d of ['2026-11-18', '2026-01-01', '2027-02-28']) {
      expect(generatePuzzle(d)).toEqual(generatePuzzle(d));
    }
  });

  it('des dates différentes donnent des puzzles différents', () => {
    const signature = (p: Puzzle) => JSON.stringify([p.catalog.set.shapes, p.catalog.set.entries, p.placements]);
    const seen = new Set(dates(120).map((d) => signature(generatePuzzle(d))));
    expect(seen.size).toBe(120);
  });

  it('sur 400 dates : tout est valide, jamais de forme de base, vite', () => {
    const base = new Set<string>();
    for (const set of BUILTIN_SETS) for (const s of set.shapes) base.add(shapeKey(s.parts));
    const started = Date.now();
    const counts = new Set<number>();
    for (const d of dates(400)) {
      const p = generatePuzzle(d);
      const { catalog, placements } = p;
      counts.add(catalog.pieces.length);
      expect(catalog.pieces.length).toBeGreaterThanOrEqual(5);
      expect(catalog.pieces.length).toBeLessThanOrEqual(10);
      let cells = 0;
      const keys = new Set<string>();
      const names = new Set<string>();
      for (const def of catalog.pieces) {
        const shape = catalog.shapes[def.shape];
        expect(shape.parts.length).toBeGreaterThanOrEqual(4);
        expect(shape.parts.length).toBeLessThanOrEqual(7);
        expect(shapeError(shape)).toBeNull();
        expect(COLOR_IDS).toContain(def.color);
        const key = shapeKey(shape.parts);
        expect(base.has(key)).toBe(false);
        expect(keys.has(key)).toBe(false);
        keys.add(key);
        expect(names.has(shape.name)).toBe(false);
        names.add(shape.name);
        expect(rotationCount(shape.parts)).toBeGreaterThanOrEqual(1);
        cells += shape.parts.length;
      }
      expect(cells).toBeLessThanOrEqual(LIMITS.maxTotalCells);
      // une couleur distincte par pièce tant qu'il y en a assez dans la palette
      const colors = catalog.pieces.map((x) => x.color);
      expect(new Set(colors).size).toBe(Math.min(colors.length, COLOR_IDS.length));
      expect(placements).toHaveLength(catalog.pieces.length);
      expect(validatePlacement(placements, catalog, { requireAll: true })).toEqual([]);
    }
    // les 6 nombres de pièces possibles sortent
    expect([...counts].sort((a, b) => a - b)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(Date.now() - started).toBeLessThan(15000);
  });

  it('aucune forme du jeu Classique', () => {
    const classic = new Set(CLASSIC_SET.shapes.map((s) => shapeKey(s.parts)));
    for (const d of dates(100)) for (const s of generatePuzzle(d).catalog.set.shapes) expect(classic.has(shapeKey(s.parts))).toBe(false);
  });

  it('une génération prend quelques millisecondes en moyenne', () => {
    const t = Date.now();
    for (const d of dates(100, '2030-01-01')) generatePuzzle(d);
    expect((Date.now() - t) / 100).toBeLessThan(150);
  });
});

describe('puzzle du jour : partie et score', () => {
  const puzzle = generatePuzzle('2026-11-18');
  const claimOf = (id: string) => {
    const def = pieceDef(id, puzzle.catalog)!;
    const p = puzzle.placements.find((x) => x.pieceId === id)!;
    return { color: def.color, shape: def.shape, cells: placementParts(p, puzzle.catalog) };
  };

  it('un tir est calculé par le vrai moteur et compte pour 1', () => {
    const game = new PuzzleGame(puzzle);
    const edge: Edge = { side: 'left', index: 4 };
    const event = game.shoot(edge)!;
    const expected = traceLaser(buildGrid(puzzle.placements, puzzle.catalog), edge);
    expect(event.kind === 'shot' && event.exit).toEqual(expected.exit);
    expect(game.shots).toBe(1);
    expect(game.score).toBe(1);
    expect(game.shoot({ side: 'left', index: DEFAULT_GRID_SIZE })).toBeNull();
    expect(game.shots).toBe(1);
  });

  it('une déclaration fausse ajoute 1 au score', () => {
    const game = new PuzzleGame(puzzle);
    const bad = claimOf(puzzle.catalog.pieces[0].id);
    bad.cells = bad.cells.map((c) => ({ ...c, r: (c.r + 5) % DEFAULT_GRID_SIZE }));
    const first = game.claim(bad)!;
    expect(first.kind === 'claim' && first.ok).toBe(false);
    game.claim(bad);
    expect(game.wrongClaims).toBe(2);
    expect(game.score).toBe(2);
    expect(game.sunk.size).toBe(0);
  });

  it('score = tirs + déclarations fausses ; victoire quand tout est coulé', () => {
    const game = new PuzzleGame(puzzle);
    game.shoot({ side: 'top', index: 0 });
    game.shoot({ side: 'top', index: 1 });
    const wrong = claimOf(puzzle.catalog.pieces[0].id);
    wrong.cells = [{ r: 0, c: 0 }];
    game.claim(wrong);
    expect(game.score).toBe(3);
    expect(game.solved).toBe(false);
    for (const def of puzzle.catalog.pieces) {
      expect(game.solved).toBe(false);
      const ev = game.claim(claimOf(def.id))!;
      expect(ev.kind === 'claim' && ev.ok).toBe(true);
    }
    expect(game.solved).toBe(true);
    expect(game.sunk.size).toBe(puzzle.catalog.pieces.length);
    expect(game.score).toBe(3); // les déclarations justes ne coûtent rien
    expect(game.shoot({ side: 'top', index: 2 })).toBeNull(); // partie finie
    expect(game.claim(claimOf(puzzle.catalog.pieces[0].id))).toBeNull();
  });

  it('une pièce coulée disparaît de la grille : le laser passe au travers', () => {
    const game = new PuzzleGame(puzzle);
    const first = puzzle.placements[0];
    const cell = placementParts(first, puzzle.catalog)[0];
    const edge: Edge = { side: 'left', index: cell.r };
    const before = game.shoot(edge)!;
    expect(before.kind === 'shot' && before.colors.length).toBeGreaterThan(0);
    game.claim(claimOf(first.pieceId));
    expect(game.sunk.has(first.pieceId)).toBe(true);
    const after = game.shoot(edge)!;
    const grid = buildGrid(puzzle.placements, puzzle.catalog, new Set([first.pieceId]));
    expect(after.kind === 'shot' && after.exit).toEqual(traceLaser(grid, edge).exit);
  });

  it('la progression se reprend telle quelle (et les données abîmées sont écartées)', () => {
    const game = new PuzzleGame(puzzle);
    game.shoot({ side: 'bottom', index: 3 });
    game.claim(claimOf(puzzle.catalog.pieces[1].id));
    game.marks['2,3'] = 'x';
    game.guesses = [{ pieceId: puzzle.catalog.pieces[0].id, r: 1, c: 1, rot: 0 }];
    game.elapsedMs = 4200;
    const copy = new PuzzleGame(puzzle, JSON.parse(JSON.stringify(game.progress())));
    expect(copy.progress()).toEqual(game.progress());
    expect(copy.score).toBe(game.score);

    const junk = new PuzzleGame(puzzle, {
      log: [{ kind: 'shot', edge: { side: 'nord', index: 99 } }, 12, { kind: 'claim' }],
      sunk: ['inconnue', 3],
      marks: { '2,3': 'z', abc: 'x' },
      guesses: [{ pieceId: 'inconnue', r: 0, c: 0, rot: 0 }],
      elapsedMs: -5,
    });
    expect(junk.progress()).toEqual({ log: [], sunk: [], marks: {}, guesses: [], elapsedMs: 0 });
    expect(new PuzzleGame(puzzle, 'nimporte quoi').score).toBe(0);
  });
});

describe('partage', () => {
  it('texte court, sans position ni nom', () => {
    expect(shareText('2026-11-18', 7, 23, 1)).toBe('Boatbattle – Puzzle du 18/11/2026 – 7 pièces – 23 tirs, 1 erreur');
    expect(shareText('2026-11-18', 5, 1, 0)).toBe('Boatbattle – Puzzle du 18/11/2026 – 5 pièces – 1 tir, sans erreur');
    expect(shareText('2026-11-18', 9, 30, 3)).toContain('3 erreurs');
  });
  it('durée', () => {
    expect(formatTime(205000)).toBe('03:25');
    expect(formatTime(3723000)).toBe('1:02:03');
  });
});

describe('progression enregistrée, série et meilleur score', () => {
  const result = (score: number) => ({ shots: score, wrong: 0, score, ms: 1000, pieces: 6 });
  const solved = (counted: boolean, score: number) => ({ gen: 1, counted, result: result(score) });

  it('sauvegarde et relecture', () => {
    const store = memoryStore();
    savePuzzleDay(store, '2026-11-18', { gen: 1, counted: true, progress: new PuzzleGame(generatePuzzle('2026-11-18')).progress() }, '2026-11-18');
    const save = loadPuzzleSave(store);
    expect(save.v).toBe(1);
    expect(save.days['2026-11-18'].counted).toBe(true);
    expect(save.days['2026-11-18'].progress).toBeDefined();
  });

  it('sauvegarde absente, abîmée ou d’une autre version : vide, sans erreur', () => {
    const store = memoryStore();
    expect(loadPuzzleSave(store).days).toEqual({});
    store.setItem(PUZZLE_KEY, '{pas du json');
    expect(loadPuzzleSave(store).days).toEqual({});
    store.setItem(PUZZLE_KEY, JSON.stringify({ v: 99, days: { '2026-11-18': solved(true, 5) } }));
    expect(loadPuzzleSave(store).days).toEqual({});
    const broken: KeyValueStore = { getItem: () => { throw new Error('bloqué'); }, setItem: () => { throw new Error('bloqué'); }, removeItem: () => undefined };
    expect(loadPuzzleSave(broken).days).toEqual({});
    expect(() => savePuzzleDay(broken, '2026-11-18', solved(true, 5), '2026-11-18')).not.toThrow();
  });

  it('série : jours résolus d’affilée, jusqu’à aujourd’hui ou hier', () => {
    const days = { '2026-11-18': solved(true, 12), '2026-11-17': solved(true, 9), '2026-11-16': solved(true, 20), '2026-11-14': solved(true, 4) };
    expect(puzzleStats({ v: 1, days }, '2026-11-18')).toEqual({ streak: 3, best: 4 });
    // aujourd'hui pas encore résolu : la série d'hier continue
    expect(puzzleStats({ v: 1, days }, '2026-11-19').streak).toBe(3);
    // un jour manquant casse la série
    expect(puzzleStats({ v: 1, days }, '2026-11-20').streak).toBe(0);
  });

  it('rejouer un jour passé n’a aucun effet sur la série ni sur le meilleur score', () => {
    const days = { '2026-11-18': solved(true, 12), '2026-11-17': solved(false, 1), '2026-11-16': solved(true, 8) };
    expect(puzzleStats({ v: 1, days }, '2026-11-18')).toEqual({ streak: 1, best: 8 });
  });

  it('une partie non terminée très ancienne est oubliée, un résultat reste', () => {
    const store = memoryStore();
    const progress = new PuzzleGame(generatePuzzle('2026-01-01')).progress();
    savePuzzleDay(store, '2026-01-01', { gen: 1, counted: true, progress }, '2026-01-02');
    savePuzzleDay(store, '2026-01-02', solved(true, 7), '2026-01-02');
    savePuzzleDay(store, '2026-06-01', { gen: 1, counted: true, progress }, '2026-06-01');
    const days = loadPuzzleSave(store).days;
    expect(days['2026-01-01']).toBeUndefined();
    expect(days['2026-01-02'].result?.score).toBe(7);
    expect(days['2026-06-01']).toBeDefined();
  });
});
