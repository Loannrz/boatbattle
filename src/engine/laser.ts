/**
 * MOTEUR DU LASER (module pur, testé dans laser.test.ts)
 * =====================================================
 *
 * Règles implémentées (hypothèses validées avec les joueurs, voir src/config/rules.ts) :
 *
 *  1. Le laser entre par un bord de la grille et avance case par case en ligne droite.
 *  2. Case vide : il la traverse.
 *  3. Face plate (carré, barre, L, ou côté de l'angle droit d'un triangle) :
 *     il repart exactement en sens inverse. La pièce est "touchée".
 *  4. Diagonale d'une demi-case (miroir à 45°) : le laser tourne de 90° et ressort
 *     par l'autre côté ouvert de la demi-case. Un grand triangle est fait de cases
 *     pleines (faces plates) et de demi-cases le long de sa diagonale (miroirs) : le
 *     laser rebondit donc sur toute la diagonale. La pièce est "touchée" si
 *     rules.announceDeflections est vrai.
 *  5. Il peut enchaîner plusieurs rebonds/déviations. Il finit toujours par sortir
 *     de la grille (les trajets sont réversibles, donc pas de boucle infinie ;
 *     une limite de sécurité existe quand même).
 *  5bis. Case de pièce FANTÔME : traversée comme une case vide, sans déviation ni arrêt.
 *      Elle n'est jamais « touchée » (aucune couleur annoncée) ; le résultat indique
 *      seulement quels fantômes ont été traversés (`ghosts`).
 *  6. Résultat : bord de sortie + liste ORDONNÉE des pièces touchées (la première fois
 *     seulement si rules.countEachPieceOnce).
 *
 * Le trajet (`path`) est fourni pour l'affichage : liste de points en coordonnées
 * continues (x = colonne, y = ligne, la case (r,c) couvre [c, c+1] x [r, r+1]).
 */

import { RULES, type Rules } from '../config/rules';
import type { Grid } from './board';
import {
  DELTA,
  OPPOSITE,
  edgeOfExit,
  entryOf,
  inBounds,
  triangleLegs,
  triangleOpenSides,
  type Dir,
  type Edge,
} from './geometry';

export interface HitEvent {
  pieceId: string;
  /** 'face' = rebond sur une face plate, 'miroir' = déviation par l'hypoténuse. */
  kind: 'face' | 'miroir';
  r: number;
  c: number;
}

export interface LaserResult {
  exit: Edge;
  /** Pièces touchées, dans l'ordre (dédoublonnées selon les règles). */
  hits: string[];
  /** Tous les contacts, dans l'ordre, sans dédoublonnage (pour l'affichage). */
  events: HitEvent[];
  /** Points de passage du laser (entrée, chaque rebond, sortie). */
  path: { x: number; y: number }[];
  /** Pièces fantômes traversées (chacune une seule fois, dans l'ordre). Jamais leur couleur. */
  ghosts: string[];
}

/** Point au milieu du côté `side` de la case (r, c). */
function sidePoint(r: number, c: number, side: Dir): { x: number; y: number } {
  switch (side) {
    case 'N':
      return { x: c + 0.5, y: r };
    case 'S':
      return { x: c + 0.5, y: r + 1 };
    case 'W':
      return { x: c, y: r + 0.5 };
    case 'E':
      return { x: c + 1, y: r + 0.5 };
  }
}

export function traceLaser(grid: Grid, entry: Edge, rules: Rules = RULES): LaserResult {
  const size = grid.length; // grille carrée : la taille de la partie
  const start = entryOf(entry, size);
  let { r, c } = start.cell;
  let dir: Dir = start.dir;

  const path = [sidePoint(r, c, OPPOSITE[dir])];
  const events: HitEvent[] = [];
  const hits: string[] = [];
  const ghosts: string[] = [];

  const record = (pieceId: string, kind: HitEvent['kind']) => {
    events.push({ pieceId, kind, r, c });
    if (kind === 'miroir' && !rules.announceDeflections) return;
    if (rules.countEachPieceOnce && hits.includes(pieceId)) return;
    hits.push(pieceId);
  };

  const maxSteps = size * size * 8 + 16;
  for (let step = 0; step < maxSteps; step++) {
    if (!inBounds({ r, c }, size)) {
      // Le dernier point est sur le bord de sortie.
      const back = OPPOSITE[dir];
      path.push(sidePoint(r + DELTA[back].r, c + DELTA[back].c, dir));
      return { exit: edgeOfExit({ r, c }, size), hits, events, path, ghosts };
    }

    const occ = grid[r][c];
    const entrySide = OPPOSITE[dir]; // côté de la case par lequel le laser arrive

    if (occ === null) {
      // case vide : on continue tout droit
    } else if (occ.ghost) {
      // case fantôme : traversée comme une case vide (on note seulement le passage)
      if (!ghosts.includes(occ.pieceId)) ghosts.push(occ.pieceId);
    } else if (!occ.corner) {
      // Face plate : demi-tour, sans entrer dans la case.
      record(occ.pieceId, 'face');
      path.push(sidePoint(r, c, entrySide));
      dir = OPPOSITE[dir];
    } else {
      const legs = triangleLegs(occ.corner);
      if (legs.includes(entrySide)) {
        // Côté de l'angle droit = face plate.
        record(occ.pieceId, 'face');
        path.push(sidePoint(r, c, entrySide));
        dir = OPPOSITE[dir];
      } else {
        // Hypoténuse : le laser ressort par l'autre côté ouvert.
        record(occ.pieceId, 'miroir');
        const [a, b] = triangleOpenSides(occ.corner);
        const exitSide = a === entrySide ? b : a;
        path.push({ x: c + 0.5, y: r + 0.5 });
        dir = exitSide;
      }
    }
    r += DELTA[dir].r;
    c += DELTA[dir].c;
  }
  // Ne devrait jamais arriver (trajets réversibles). On sort au point d'entrée par sécurité.
  return { exit: entry, hits, events, path, ghosts };
}

// ---------------------------------------------------------------------------
// TIR DE FACE (sort « front ») : le laser avance en ligne droite depuis le bord
// choisi et S'ARRÊTE sur la PREMIÈRE case occupée par une pièce, quelle qu'elle
// soit (case pleine ou demi-case miroir) : aucun rebond, aucune déviation. Le
// résultat ne donne que la pièce et la distance en cases depuis le bord d'entrée
// (1 = première case de la ligne). Les pièces FANTÔMES sont traversées comme dans
// traceLaser (on note seulement leur passage). Sans pièce sur la ligne, le laser
// ressort en face. La grille fournie est déjà « filtrée » par l'appelant (pièces
// coulées retirées selon RULES.sunkPiecesAreRemoved, Brume = grille vide).
// ---------------------------------------------------------------------------

export interface FrontResult {
  /** Première pièce rencontrée (null = rien touché). `dist` : 1 = première case de la ligne. */
  hit: { pieceId: string; dist: number; r: number; c: number } | null;
  /** Bord de sortie (en face du bord d'entrée) quand rien n'est touché ; sinon le bord d'entrée. */
  exit: Edge;
  /** Pièces fantômes traversées avant l'arrêt (chacune une fois, jamais leur couleur). */
  ghosts: string[];
  /** Trajet pour l'affichage : du bord d'entrée au centre de la case touchée (ou jusqu'à la sortie). */
  path: { x: number; y: number }[];
}

export function traceFront(grid: Grid, entry: Edge): FrontResult {
  const size = grid.length;
  const start = entryOf(entry, size);
  const { r: r0, c: c0 } = start.cell;
  const dir = start.dir;
  const path = [sidePoint(r0, c0, OPPOSITE[dir])];
  const ghosts: string[] = [];
  let r = r0;
  let c = c0;
  for (let dist = 1; inBounds({ r, c }, size); dist++) {
    const occ = grid[r][c];
    if (occ && occ.ghost) {
      if (!ghosts.includes(occ.pieceId)) ghosts.push(occ.pieceId);
    } else if (occ) {
      path.push({ x: c + 0.5, y: r + 0.5 });
      return { hit: { pieceId: occ.pieceId, dist, r, c }, exit: entry, ghosts, path };
    }
    r += DELTA[dir].r;
    c += DELTA[dir].c;
  }
  const back = OPPOSITE[dir];
  path.push(sidePoint(r + DELTA[back].r, c + DELTA[back].c, dir));
  return { hit: null, exit: edgeOfExit({ r, c }, size), ghosts, path };
}

/** Case occupée à `dist` cases du bord `edge` (1 = première case de la ligne). */
export function frontCell(edge: Edge, dist: number, size: number): { r: number; c: number } {
  const { cell, dir } = entryOf(edge, size);
  return { r: cell.r + DELTA[dir].r * (dist - 1), c: cell.c + DELTA[dir].c * (dist - 1) };
}

// ---------------------------------------------------------------------------
// LASER PERÇANT (sort « pierce ») : le laser part du bord choisi en ligne droite
// et TRAVERSE toute la grille sans jamais rebondir ni être dévié (cases pleines et
// demi-cases miroirs comprises). Il ressort toujours par le bord d'en face. Le
// résultat donne, dans l'ordre de passage, les pièces traversées (chacune une
// fois, à sa première case). Les pièces FANTÔMES restent invisibles : comme pour
// traceLaser, on note seulement leur passage. La grille fournie est déjà filtrée
// par l'appelant (pièces coulées retirées, Brume = grille vide).
// ---------------------------------------------------------------------------

export interface PierceResult {
  /** Pièces traversées, dans l'ordre (chacune une fois). Jamais les fantômes. */
  hits: string[];
  /** Bord de sortie : toujours celui d'en face. */
  exit: Edge;
  /** Pièces fantômes traversées (chacune une fois, dans l'ordre). */
  ghosts: string[];
  /** Trajet pour l'affichage : une ligne droite d'un bord à l'autre. */
  path: { x: number; y: number }[];
}

export function tracePierce(grid: Grid, entry: Edge): PierceResult {
  const size = grid.length;
  const start = entryOf(entry, size);
  const dir = start.dir;
  let { r, c } = start.cell;
  const path = [sidePoint(r, c, OPPOSITE[dir])];
  const hits: string[] = [];
  const ghosts: string[] = [];
  while (inBounds({ r, c }, size)) {
    const occ = grid[r][c];
    if (occ && occ.ghost) {
      if (!ghosts.includes(occ.pieceId)) ghosts.push(occ.pieceId);
    } else if (occ && !hits.includes(occ.pieceId)) hits.push(occ.pieceId);
    r += DELTA[dir].r;
    c += DELTA[dir].c;
  }
  const back = OPPOSITE[dir];
  path.push(sidePoint(r + DELTA[back].r, c + DELTA[back].c, dir));
  return { hits, exit: edgeOfExit({ r, c }, size), ghosts, path };
}

/**
 * Longueur d'un trajet de laser (sort Télémètre), en cases traversées : une case traversée deux fois
 * compte deux fois, une face plate renvoie le laser sans qu'il entre dans la case, une demi-case
 * miroir compte pour une case (le laser y entre, tourne au milieu et ressort). Les segments du trajet
 * sont horizontaux ou verticaux : la longueur est la somme de leurs longueurs, en unités de case.
 */
export function pathLength(path: readonly { x: number; y: number }[]): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
  return Math.round(len);
}

/** Bord d'en face (sortie d'un laser qui traverse tout droit). */
export function oppositeEdge(edge: Edge): Edge {
  const side = edge.side === 'top' ? 'bottom' : edge.side === 'bottom' ? 'top' : edge.side === 'left' ? 'right' : 'left';
  return { side, index: edge.index };
}
