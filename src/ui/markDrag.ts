// Carnet : peindre les marques en glissant (souris tout de suite, doigt après un appui long).
// La logique pure (cases traversées, nouvel état des marques) est séparée du geste pour être testée.

import { cellKey, type Cell } from '../engine';
import type { BoardPiece, BoardView } from './boardView';
import { buzz } from './dom';

export type Mark = 'x' | 'o' | '?';
export type MarkTool = Mark | 'erase';
/** poser la marque de l'outil, la retirer, ou tout effacer (marques + formes supposées). */
export type DragMode = 'set' | 'remove' | 'erase';

/** Durée d'appui avant que le doigt passe en mode peinture, et tolérance de mouvement pendant l'appui. */
export const LONG_PRESS_MS = 350;
export const LONG_PRESS_SLOP_PX = 8;

/** Fenêtre après un glisser où les clics sont ignorés. Au niveau du module : le plateau a pu être reconstruit entre-temps. */
const CLICK_GUARD_MS = 400;
let dragEndedAt = -Infinity;

/** La case est-elle dans une grille de `size` cases (et pas dans la marge) ? */
export const inGrid = (c: Cell, size: number): boolean => c.r >= 0 && c.c >= 0 && c.r < size && c.c < size;

/** Cases entre `a` (exclue) et `b` (incluse), en ligne droite : comble les cases sautées par un pointeur rapide. */
export function cellsBetween(a: Cell, b: Cell): Cell[] {
  const steps = Math.max(Math.abs(b.r - a.r), Math.abs(b.c - a.c));
  const out: Cell[] = [];
  for (let i = 1; i <= steps; i++) out.push({ r: Math.round(a.r + ((b.r - a.r) * i) / steps), c: Math.round(a.c + ((b.c - a.c) * i) / steps) });
  return out;
}

/** Le sens est décidé par la première case : déjà marquée par l'outil, on retire ; sinon on pose. */
export function dragMode(tool: MarkTool, startMark: Mark | undefined): DragMode {
  if (tool === 'erase') return 'erase';
  return startMark === tool ? 'remove' : 'set';
}

/** Nouvel état des marques après avoir peint la case `key`. */
export function paintCell<M extends string>(marks: Record<string, M>, key: string, tool: MarkTool, mode: DragMode): Record<string, M> {
  const next = { ...marks };
  if (mode === 'set') next[key] = tool as M;
  else if (mode === 'remove') {
    if (next[key] === tool) delete next[key];
  } else delete next[key];
  return next;
}

/** Ce que le glisser a fait : un delta à rejouer sur l'état courant (des notes ont pu arriver pendant le geste). */
export interface MarkDragResult {
  tool: MarkTool;
  mode: DragMode;
  /** Cases traversées, dans l'ordre. */
  cells: string[];
  /** Cases effacées (gomme seulement) : les formes supposées qui les couvrent doivent disparaître. */
  erased: ReadonlySet<string>;
}

/** Rejoue un glisser sur des marques (l'état courant au moment du relâchement). */
export function applyDrag<M extends string>(marks: Record<string, M>, r: MarkDragResult): Record<string, M> {
  let next = marks;
  for (const k of r.cells) next = paintCell(next, k, r.tool, r.mode);
  return next;
}

export interface MarkDragOptions {
  tool: MarkTool;
  marks: Record<string, Mark>;
  /** Pièces à afficher pendant une gomme (formes supposées déjà retirées sur les cases effacées). */
  piecesWithout?: (erased: ReadonlySet<string>) => BoardPiece[];
  setDragging(active: boolean): void;
  /** Appelé une seule fois, au relâchement du glisser. */
  onCommit(result: MarkDragResult): void;
}

/**
 * Branche le glisser sur un plateau de carnet. Un simple clic n'est pas touché (le `click` du plateau garde son rôle) :
 * souris, le glisser commence dès qu'on change de case ; doigt, il commence après un appui long, sans quoi la page défile.
 * Pendant le geste, seul l'affichage local change ; l'état n'est modifié qu'au relâchement.
 */
export function attachMarkDrag(board: BoardView, o: MarkDragOptions): void {
  const svg = board.svg;
  const size = board.size; // taille de la grille de la partie
  let pointerId = -1;
  let touch = false;
  let down: { cell: Cell; x: number; y: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let mode: DragMode = 'set';
  let last: Cell | null = null;
  let marks = o.marks;
  let erased = new Set<string>();
  let cells: string[] = [];

  const paint = (cell: Cell) => {
    if (!inGrid(cell, size)) return;
    const k = cellKey(cell);
    marks = paintCell(marks, k, o.tool, mode);
    cells.push(k);
    if (mode === 'erase') erased.add(k);
  };
  const show = () => {
    board.setMarks(marks);
    if (mode === 'erase' && o.piecesWithout) board.setPieces(o.piecesWithout(erased));
  };
  const start = (cell: Cell) => {
    active = true;
    mode = dragMode(o.tool, o.marks[cellKey(cell)]);
    marks = o.marks;
    erased = new Set();
    cells = [];
    last = cell;
    o.setDragging(true);
    try {
      svg.setPointerCapture(pointerId);
    } catch {
      /* le pointeur a pu disparaître entre-temps */
    }
    paint(cell);
    show();
  };
  const restore = () => {
    board.setMarks(o.marks);
    if (o.piecesWithout) board.setPieces(o.piecesWithout(new Set()));
  };
  const reset = () => {
    clearTimeout(timer);
    timer = undefined;
    down = null;
    active = false;
    last = null;
    pointerId = -1;
  };

  svg.addEventListener('pointerdown', (e) => {
    if (active || (e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) return;
    const cell = board.rawCellAt(e.clientX, e.clientY);
    if (!cell || !inGrid(cell, size)) return;
    reset();
    pointerId = e.pointerId;
    touch = e.pointerType === 'touch';
    down = { cell, x: e.clientX, y: e.clientY };
    if (touch)
      timer = setTimeout(() => {
        if (!down || !svg.isConnected) {
          reset();
          return;
        }
        start(down.cell);
        buzz(15);
      }, LONG_PRESS_MS);
  });

  svg.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId || !down) return;
    // Souris relâchée hors du plateau avant la capture : plus de peinture au simple survol.
    if (!touch && !(e.buttons & 1)) {
      if (active) end(false);
      else reset();
      return;
    }
    if (!active) {
      if (touch) {
        // Le doigt bouge avant l'appui long : c'est un défilement, on laisse faire.
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > LONG_PRESS_SLOP_PX) reset();
        return;
      }
      const cell = board.rawCellAt(e.clientX, e.clientY);
      if (!cell || !inGrid(cell, size) || (cell.r === down.cell.r && cell.c === down.cell.c)) return;
      start(down.cell);
    }
    const cell = board.rawCellAt(e.clientX, e.clientY);
    if (!cell) {
      last = null; // sorti du plateau : pas de trait entre la sortie et le retour
      return;
    }
    if (last) for (const c of cellsBetween(last, cell)) paint(c);
    else paint(cell);
    last = cell;
    show();
  });

  const end = (commit: boolean) => {
    const wasActive = active;
    clearTimeout(timer);
    if (!wasActive) {
      reset();
      return;
    }
    const result: MarkDragResult = { tool: o.tool, mode, cells, erased };
    reset();
    if (commit) {
      dragEndedAt = performance.now();
      try {
        o.onCommit(result);
      } finally {
        o.setDragging(false);
      }
    } else {
      restore();
      o.setDragging(false);
    }
  };
  svg.addEventListener('pointerup', (e) => {
    if (e.pointerId === pointerId) end(true);
  });
  // Annulé (le navigateur reprend la main, le plateau est remplacé...) : on ne valide rien.
  svg.addEventListener('pointercancel', (e) => {
    if (e.pointerId === pointerId) end(false);
  });
  svg.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === pointerId && active) end(false);
  });

  // Une fois le mode peinture lancé au doigt, la page ne doit plus défiler (écouteur non passif).
  svg.addEventListener(
    'touchmove',
    (e) => {
      if (active && e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  // Appui long : pas de menu contextuel pendant la peinture.
  svg.addEventListener('contextmenu', (e) => {
    if (active || timer !== undefined) e.preventDefault();
  });
  // Le clic qui suit un glisser ne doit pas rebasculer la case de départ.
  svg.addEventListener(
    'click',
    (e) => {
      if (performance.now() - dragEndedAt > CLICK_GUARD_MS) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
}
