/**
 * Puzzle du jour (module pur, sans DOM ni réseau).
 *
 * Une grille cachée par jour, la même pour tout le monde sans serveur : tout est tiré d'une
 * graine calculée avec la date locale (AAAA-MM-JJ) et d'un générateur déterministe
 * (mulberry32). Jamais de Math.random ici.
 *
 * Règles de génération :
 *  - 5 à 10 pièces (tiré de la graine) ;
 *  - chaque pièce a sa propre forme de 4 à 7 cases (cases pleines et demi-cases miroirs), qui
 *    n'existe ni dans le jeu Classique ni dans le jeu Triangles, et jamais en double ;
 *  - le total est plafonné à LIMITS.maxTotalCells (50) : si le tirage dépasse (10 pièces de
 *    7 cases = 70), on retire une case aux plus grosses pièces jusqu'à y arriver ;
 *  - couleurs de la palette, toutes distinctes tant qu'il y a moins de 8 pièces ;
 *  - placement valide (validatePlacement) ; si le tirage échoue, on retente avec une
 *    sous-graine dérivée de façon déterministe.
 */

import { BUILTIN_SETS, COLOR_IDS } from '../config/pieces';
import { RULES } from '../config/rules';
import {
  LIMITS,
  buildGrid,
  catalogOf,
  DEFAULT_GRID_SIZE,
  checkClaim,
  isValidEdge,
  pieceDef,
  pieceSetErrors,
  placementParts,
  traceLaser,
  tryRandomPlacement,
  validatePlacement,
  type Catalog,
  type Claim,
  type Edge,
  type PieceSet,
  type Placement,
  type ShapeDef,
} from '../engine';
import { hashSeed, mulberry32, randInt, randomShapeParts, shapeKey, shuffled } from '../engine/randomShape';
import { randomNames } from './puzzleNames';

/** À changer si la génération change : l'ancienne progression d'un jour est alors ignorée. */
export const GENERATOR_VERSION = 1;
export const PUZZLE_MIN_PIECES = 5;
export const PUZZLE_MAX_PIECES = 10;
/** Les puzzles se jouent toujours sur une grille de 10 × 10 (pas de réglage de taille). */
export const PUZZLE_GRID_SIZE = DEFAULT_GRID_SIZE;
export const PUZZLE_MIN_SIZE = 4;
export const PUZZLE_MAX_SIZE = 7;

export interface Puzzle {
  date: string;
  catalog: Catalog;
  /** Solution : une pose par pièce. */
  placements: Placement[];
}

// ---------- dates ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** Date locale au format AAAA-MM-JJ. */
export function dateKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isDateKey(x: unknown): x is string {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const [y, m, d] = x.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** Jour d'avant (ou `delta` jours plus tôt), en date locale. */
export function shiftDay(key: string, delta: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + delta));
}

/** Tolérance après minuit : un puzzle du jour d'hier, fini avant cette heure, compte encore (en heures). */
export const MIDNIGHT_GRACE_HOURS = 2;

/**
 * Le puzzle de `date` compte-t-il pour la série (« le jour même ») si on le résout à l'instant `now` ?
 * Oui le jour même, et jusqu'à 2 h après minuit pour un puzzle commencé la veille.
 * Tout est local au téléphone : changer l'horloge de l'appareil permet donc de tricher.
 */
export function countsForDay(date: string, now: Date = new Date()): boolean {
  return dateKey(now) === date || dateKey(new Date(now.getTime() - MIDNIGHT_GRACE_HOURS * 3_600_000)) === date;
}

/** « 18/11/2026 » */
export function displayDate(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}/${m}/${y}`;
}

// ---------- génération ----------

const baseShapeKeys = (): Set<string> => {
  const keys = new Set<string>();
  for (const set of BUILTIN_SETS) for (const s of set.shapes) keys.add(shapeKey(s.parts));
  return keys;
};
let cachedBase: Set<string> | null = null;

/** Tailles des pièces (une par pièce) : au plus LIMITS.maxTotalCells cases en tout. */
function drawSizes(rnd: () => number): number[] {
  const count = PUZZLE_MIN_PIECES + randInt(rnd, PUZZLE_MAX_PIECES - PUZZLE_MIN_PIECES + 1);
  const sizes = Array.from({ length: count }, () => PUZZLE_MIN_SIZE + randInt(rnd, PUZZLE_MAX_SIZE - PUZZLE_MIN_SIZE + 1));
  let total = sizes.reduce((a, b) => a + b, 0);
  while (total > LIMITS.maxTotalCells) {
    const max = Math.max(...sizes);
    const biggest = sizes.map((s, i) => (s === max ? i : -1)).filter((i) => i >= 0);
    sizes[biggest[randInt(rnd, biggest.length)]]--;
    total--;
  }
  return sizes;
}

function buildPuzzle(date: string, seed: number): Puzzle | null {
  cachedBase ??= baseShapeKeys();
  const taken = new Set(cachedBase);
  const rnd = mulberry32(seed);
  const sizes = drawSizes(rnd);
  const palette = shuffled(COLOR_IDS, rnd);
  const names = randomNames(rnd, sizes.length);

  const shapes: ShapeDef[] = [];
  for (let i = 0; i < sizes.length; i++) {
    let parts = null;
    for (let t = 0; t < 80 && !parts; t++) {
      const candidate = randomShapeParts(rnd, sizes[i]);
      const key = shapeKey(candidate);
      if (taken.has(key)) continue;
      taken.add(key);
      parts = candidate;
    }
    if (!parts) return null;
    shapes.push({ id: `f${i + 1}`, name: names[i], parts });
  }
  const set: PieceSet = {
    id: `puzzle-${date}`,
    name: `Puzzle ${date}`,
    shapes,
    entries: shapes.map((s, i) => ({ shape: s.id, color: palette[i % palette.length], count: 1 })),
    gridSize: PUZZLE_GRID_SIZE, // les puzzles se jouent toujours sur 10 × 10, sans réglage
  };
  // le placement est cherché plus bas : ici on valide seulement le jeu lui-même
  if (pieceSetErrors(set, COLOR_IDS, () => true).length) return null;
  const catalog = catalogOf(set);
  const placements = tryRandomPlacement(catalog, { random: rnd, attempts: 30 });
  if (!placements || validatePlacement(placements, catalog, { requireAll: true }).length) return null;
  return { date, catalog, placements };
}

/** Puzzle d'une date (AAAA-MM-JJ). Même date, même puzzle. */
export function generatePuzzle(date: string): Puzzle {
  const base = hashSeed(`boatbattle-puzzle-v${GENERATOR_VERSION}-${date}`);
  for (let attempt = 0; attempt < 200; attempt++) {
    // tentative 0 : la graine du jour ; ensuite, sous-graines dérivées
    const seed = attempt === 0 ? base : hashSeed(`${base}:${attempt}`);
    const puzzle = buildPuzzle(date, seed);
    if (puzzle) return puzzle;
  }
  throw new Error(`Puzzle impossible à générer pour ${date}`);
}

// ---------- partie ----------

export type PuzzleMark = 'x' | 'o' | '?';

export type PuzzleEvent =
  | { kind: 'shot'; edge: Edge; exit: Edge; colors: string[] }
  | { kind: 'claim'; claim: Claim; ok: boolean };

/** Ce qui est enregistré pendant la partie. */
export interface PuzzleProgress {
  log: PuzzleEvent[];
  /** Pièces coulées (identifiants du jeu). */
  sunk: string[];
  marks: Record<string, PuzzleMark>;
  guesses: Placement[];
  /** Temps de jeu cumulé (ms). */
  elapsedMs: number;
}

export const emptyProgress = (): PuzzleProgress => ({ log: [], sunk: [], marks: {}, guesses: [], elapsedMs: 0 });

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;

/** Nettoie une progression lue du stockage (données jamais fiables). */
export function sanitizeProgress(raw: unknown, puzzle: Puzzle): PuzzleProgress {
  const out = emptyProgress();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Partial<PuzzleProgress>;
  const cat = puzzle.catalog;
  if (isCount(r.elapsedMs)) out.elapsedMs = Math.min(r.elapsedMs, 1e9);
  if (Array.isArray(r.sunk)) out.sunk = [...new Set(r.sunk.filter((id): id is string => typeof id === 'string' && !!pieceDef(id, cat)))];
  if (Array.isArray(r.log)) {
    for (const e of r.log.slice(0, 2000)) {
      if (!e || typeof e !== 'object') continue;
      if (e.kind === 'shot' && isValidEdge(e.edge, PUZZLE_GRID_SIZE) && isValidEdge(e.exit, PUZZLE_GRID_SIZE) && Array.isArray(e.colors)) {
        out.log.push({ kind: 'shot', edge: { side: e.edge.side, index: e.edge.index }, exit: { side: e.exit.side, index: e.exit.index }, colors: e.colors.filter((c): c is string => typeof c === 'string').slice(0, 40) });
      } else if (e.kind === 'claim' && typeof e.ok === 'boolean' && e.claim && typeof e.claim.color === 'string' && typeof e.claim.shape === 'string' && Array.isArray(e.claim.cells)) {
        const cells = e.claim.cells.filter((c) => c && Number.isInteger(c.r) && Number.isInteger(c.c)).map((c) => (c.corner ? { r: c.r, c: c.c, corner: c.corner } : { r: c.r, c: c.c }));
        out.log.push({ kind: 'claim', ok: e.ok, claim: { color: e.claim.color, shape: e.claim.shape, cells } });
      }
    }
  }
  if (r.marks && typeof r.marks === 'object') {
    for (const [k, v] of Object.entries(r.marks)) if (/^\d{1,2},\d{1,2}$/.test(k) && (v === 'x' || v === 'o' || v === '?')) out.marks[k] = v;
  }
  if (Array.isArray(r.guesses)) {
    for (const g of r.guesses) {
      if (!g || typeof g.pieceId !== 'string' || !pieceDef(g.pieceId, cat) || !Number.isInteger(g.r) || !Number.isInteger(g.c) || ![0, 1, 2, 3].includes(g.rot)) continue;
      if (out.guesses.some((x) => x.pieceId === g.pieceId)) continue;
      out.guesses.push({ pieceId: g.pieceId, r: g.r, c: g.c, rot: g.rot });
    }
  }
  return out;
}

/** Une partie de puzzle : tirs, déclarations, score. */
export class PuzzleGame {
  private sunkIds: Set<string>;
  private log: PuzzleEvent[];
  marks: Record<string, PuzzleMark>;
  guesses: Placement[];
  elapsedMs: number;

  constructor(readonly puzzle: Puzzle, progress?: unknown) {
    const p = sanitizeProgress(progress, puzzle);
    this.sunkIds = new Set(p.sunk);
    this.log = p.log;
    this.marks = p.marks;
    this.guesses = p.guesses;
    this.elapsedMs = p.elapsedMs;
  }

  get events(): readonly PuzzleEvent[] {
    return this.log;
  }
  get sunk(): ReadonlySet<string> {
    return this.sunkIds;
  }
  get totalPieces(): number {
    return this.puzzle.catalog.pieces.length;
  }
  get shots(): number {
    return this.log.filter((e) => e.kind === 'shot').length;
  }
  /** Déclarations fausses (une pénalité chacune). */
  get wrongClaims(): number {
    return this.log.filter((e) => e.kind === 'claim' && !e.ok).length;
  }
  /** Score : tirs + déclarations fausses. Plus c'est bas, mieux c'est. */
  get score(): number {
    return this.shots + this.wrongClaims;
  }
  get solved(): boolean {
    return this.sunkIds.size >= this.totalPieces;
  }

  /** Tire un laser depuis un bord. Compte pour 1 au score. Null si la partie est finie. */
  shoot(edge: Edge): PuzzleEvent | null {
    if (this.solved || !isValidEdge(edge, PUZZLE_GRID_SIZE)) return null;
    const { catalog, placements } = this.puzzle;
    const removed = RULES.sunkPiecesAreRemoved ? this.sunkIds : new Set<string>();
    const res = traceLaser(buildGrid(placements, catalog, removed), edge);
    const colors = res.hits.map((id) => pieceDef(id, catalog)?.color ?? '?');
    const event: PuzzleEvent = { kind: 'shot', edge: { side: edge.side, index: edge.index }, exit: res.exit, colors };
    this.log.push(event);
    return event;
  }

  /** Déclare une pièce. Juste : la pièce est coulée. Fausse : +1 au score. */
  claim(claim: Claim): PuzzleEvent | null {
    if (this.solved) return null;
    const { catalog, placements } = this.puzzle;
    const check = checkClaim(placements, this.sunkIds, claim, catalog);
    if (check.ok && check.pieceId) {
      this.sunkIds.add(check.pieceId);
      this.guesses = this.guesses.filter((g) => g.pieceId !== check.pieceId);
    }
    const event: PuzzleEvent = { kind: 'claim', claim, ok: check.ok };
    this.log.push(event);
    return event;
  }

  /** Cases de la solution (pour l'affichage final). */
  solutionCells(pieceId: string) {
    const p = this.puzzle.placements.find((x) => x.pieceId === pieceId);
    return p ? placementParts(p, this.puzzle.catalog) : [];
  }

  progress(): PuzzleProgress {
    return { log: [...this.log], sunk: [...this.sunkIds], marks: { ...this.marks }, guesses: [...this.guesses], elapsedMs: this.elapsedMs };
  }
}

// ---------- partage ----------

/** « Boatbattle – Puzzle du 18/11/2026 – 7 pièces – 23 tirs, 1 erreur » (aucune position, aucun nom). */
export function shareText(date: string, pieces: number, shots: number, wrong: number): string {
  const errors = wrong === 0 ? 'sans erreur' : `${wrong} erreur${wrong > 1 ? 's' : ''}`;
  return `Boatbattle – Puzzle du ${displayDate(date)} – ${pieces} pièces – ${shots} tir${shots > 1 ? 's' : ''}, ${errors}`;
}

/** « 03:25 » ou « 1:02:03 » */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
