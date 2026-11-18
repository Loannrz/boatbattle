/**
 * Formes aléatoires déterministes (module pur), pour le puzzle du jour.
 *
 * Tout vient d'une graine : jamais de Math.random. Les formes respectent les contraintes de
 * l'éditeur (src/engine/pieces.ts, shapeError) : d'un seul tenant, dans 5 × 5, cases pleines
 * et demi-cases en diagonale (miroirs), normalisées.
 */

import { DELTA, normalizeParts, partsSignature, rotateParts, type Dir, type Part, type Rotation } from './geometry';
import { LIMITS, isConnected, shapeError } from './pieces';

/** Générateur pseudo-aléatoire mulberry32 : renvoie des nombres dans [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Graine 32 bits à partir d'un texte (FNV-1a). */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Entier de 0 à n - 1. */
export function randInt(rnd: () => number, n: number): number {
  return Math.floor(rnd() * n);
}

/** Mélange de Fisher-Yates (copie). */
export function shuffled<T>(items: readonly T[], rnd: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(rnd, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Clé d'une forme à rotation près (deux formes qui ne diffèrent que par la rotation sont égales). */
export function shapeKey(parts: readonly Part[]): string {
  let best = '';
  for (let rot = 0; rot < 4; rot++) {
    const sig = partsSignature(rotateParts(parts, rot as Rotation));
    if (best === '' || sig < best) best = sig;
  }
  return best;
}

const DIRS: Dir[] = ['N', 'E', 'S', 'W'];
const CORNER_LIST = ['SW', 'NW', 'NE', 'SE'] as const;
const SPAN = LIMITS.maxShapeSpan;

/** Nombre de demi-cases voulu : 0 à 3, plus souvent 1 ou 2. */
function halfTarget(rnd: () => number, size: number): number {
  const x = rnd();
  const n = x < 0.2 ? 0 : x < 0.55 ? 1 : x < 0.85 ? 2 : 3;
  return Math.min(n, Math.floor(size / 2));
}

/**
 * Forme de `size` cases (une demi-case compte pour une case), d'un seul tenant, avec 0 à 3
 * demi-cases. La forme est valide pour `shapeError`. Lève une erreur si aucune n'est trouvée
 * (ne devrait jamais arriver pour 1 à 12 cases).
 */
export function randomShapeParts(rnd: () => number, size: number): Part[] {
  for (let attempt = 0; attempt < 200; attempt++) {
    // 1. cases pleines d'un seul tenant, dans une boîte de 5 × 5
    const cells = [{ r: 2, c: 2 }];
    const has = (r: number, c: number) => cells.some((x) => x.r === r && x.c === c);
    for (let guard = 0; cells.length < size && guard < 400; guard++) {
      const base = cells[randInt(rnd, cells.length)];
      const d = DELTA[DIRS[randInt(rnd, 4)]];
      const r = base.r + d.r;
      const c = base.c + d.c;
      if (r < 0 || c < 0 || r >= SPAN || c >= SPAN || has(r, c)) continue;
      cells.push({ r, c });
    }
    if (cells.length < size) continue;

    // 2. quelques cases deviennent des demi-cases (si la forme reste d'un seul tenant)
    let parts: Part[] = cells.map((x) => ({ ...x }));
    let halves = 0;
    const want = halfTarget(rnd, size);
    for (const idx of shuffled(parts.map((_, i) => i), rnd)) {
      if (halves >= want) break;
      for (const corner of shuffled(CORNER_LIST, rnd)) {
        const candidate = parts.map((p, i) => (i === idx ? { r: p.r, c: p.c, corner } : p));
        if (isConnected(candidate)) {
          parts = candidate;
          halves++;
          break;
        }
      }
    }

    const shape = normalizeParts(parts);
    if (shapeError({ id: 'x', name: 'x', parts: shape }) === null) return shape;
  }
  throw new Error(`Impossible de générer une forme de ${size} cases`);
}
