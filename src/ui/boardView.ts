/**
 * Rendu SVG façon papier : grille au crayon, pièces en papier coloré mat, fil rouge.
 * Unité : 10 par case. Avec gouttière, la grille est entourée d'une marge
 * (étiquettes A..J / 1..10 sur une grille de 10, ou bords cliquables pour viser).
 * La taille de la grille (6 à 14) vient du jeu de la partie : le viewBox suit, et la marge
 * grossit un peu sur les grandes grilles pour que lettres et bords restent lisibles au doigt.
 */

import { COLORS, type PatternId } from '../config/pieces';
import {
  COL_LABELS,
  DEFAULT_GRID_SIZE,
  cellKey,
  isGhostShape,
  pieceDef,
  placementParts,
  type Catalog,
  type Cell,
  type Edge,
  type Part,
  type Placement,
} from '../engine';
import type { NoteMark } from '../game/session';
import { h, s } from './dom';
import { fx } from './fx';
import { firstDraw, shardVectors } from './fxParticles';

const U = 10;

/**
 * Agrandissement de la marge (et de son contenu) sur une grille de plus de 10 cases : le plateau
 * garde la même largeur à l'écran, donc tout rétrécit ; la marge rétrécit ainsi moins que les cases.
 * 1 jusqu'à 10, ≈ 1,18 à 14.
 */
export function gutterScale(size: number): number {
  return size > DEFAULT_GRID_SIZE ? Math.sqrt(size / DEFAULT_GRID_SIZE) : 1;
}

export type PieceStyle = 'normal' | 'selected' | 'sunk' | 'guess' | 'ghost-ok' | 'ghost-bad';

export interface BoardPiece extends Placement {
  style?: PieceStyle;
  /** Pièce blindée dont le bouclier est brisé (fissure). Le blindage lui-même vient du jeu (`armored`). */
  cracked?: boolean;
  /**
   * Pièce tout juste découverte : l'animation d'apparition est déjà jouée depuis `elapsed` ms (elle reprend
   * là où elle en était après un nouveau rendu). `label` : petite bulle de texte (grilles agrandies seulement).
   */
  reveal?: { elapsed: number; label?: string };
  /** Bouclier tout juste touché : petit choc (secousse, étincelle, fissure) joué depuis `elapsed` ms. */
  shock?: { elapsed: number };
  /** Mode Amiral : mon vaisseau amiral (petite étoile dans son coin ; seulement sur ma propre grille). */
  admiral?: boolean;
}

/** Déclaration ratée : la forme déclarée (cases absolues) vacille et coule. Joue depuis `elapsed` ms. */
export interface SinkFx {
  cells: readonly Part[];
  color: string;
  elapsed: number;
  /** Petite bulle de texte (grilles agrandies seulement). */
  label?: string;
}

/** Aspect blindé d'une pièce : plaque renforcée, ou plaque fissurée si le bouclier est brisé. */
export type Armor = 'armored' | 'cracked';

export interface EdgeShade {
  edge: Edge;
  kind: 'in' | 'out' | 'in-last' | 'out-last' | 'both-last' | 'front' | 'front-last';
  /** Tir de face (`front`, `front-last`) : distance en cases affichée dans la marge (rien si le tir n'a rien touché). */
  dist?: number;
  /** Couleur du joueur auteur du tir (à 3 ou 4 joueurs, pour distinguer les tireurs). */
  color?: string;
}

/** Habillage visuel d'un sort sur la grille. */
export type Overlay =
  | { kind: 'cells'; cells: { r: number; c: number; fill?: string; text?: string }[]; tone: 'zone' | 'found' | 'empty' }
  | { kind: 'band'; axis: 'row' | 'col'; index: number; text?: string }
  | { kind: 'bars'; axis: 'row' | 'col'; counts: number[] }
  | { kind: 'caption'; text: string }
  | { kind: 'glyph'; text: string };

export interface BoardOptions {
  catalog: Catalog | null;
  /** Côté de la grille. Par défaut celui du jeu de la partie (catalog.size), 10 sans jeu (schémas des sorts). */
  size?: number;
  gutter: 'labels' | 'buttons' | 'none';
  pieces?: BoardPiece[];
  /** Déclarations ratées en cours d'animation (dessinées une fois, au-dessus des pièces). */
  sinks?: SinkFx[];
  marks?: Record<string, NoteMark>;
  paths?: { points: { x: number; y: number }[]; dim?: boolean }[];
  edgeShades?: EdgeShade[];
  overlays?: Overlay[];
  selectedEdge?: Edge | null;
  label: string;
  description?: string;
  className?: string;
}

export interface BoardView {
  root: HTMLElement;
  svg: SVGSVGElement;
  /** Côté de la grille affichée. */
  size: number;
  /** Case sous le doigt ; -1 ou `size` dans la marge ; null hors du plateau ou dans un coin. */
  rawCellAt(clientX: number, clientY: number): Cell | null;
  /** Redessine les marques du carnet sans reconstruire le plateau (aperçu pendant un glisser). */
  setMarks(marks: Record<string, string>): void;
  /** Redessine les pièces sans reconstruire le plateau. */
  setPieces(pieces: readonly BoardPiece[]): void;
  unitPx(): number;
  gridOrigin(): { left: number; top: number };
  setPreview(piece: BoardPiece | null): void;
}

// ---------- définitions partagées (motifs, ombre) ----------

export function installPatternDefs(): void {
  if (document.getElementById('bb-defs')) return;
  const ink = '#1c1a17';
  const sw = 0.45;
  const pat = (id: PatternId, size: number, ...children: SVGElement[]) =>
    s('pattern', { id: `pat-${id}`, patternUnits: 'userSpaceOnUse', width: size, height: size }, ...children);
  const defs = s(
    'defs',
    null,
    pat('stripes', 3, s('path', { d: 'M-1 1l2-2M0 3l3-3M2 4l2-2', stroke: ink, 'stroke-width': sw })),
    pat('dots', 3, s('circle', { cx: 1.5, cy: 1.5, r: 0.55, fill: ink })),
    pat('hlines', 3, s('path', { d: 'M0 1.5h3', stroke: ink, 'stroke-width': sw })),
    pat('grid', 3, s('path', { d: 'M0 1.5h3M1.5 0v3', stroke: ink, 'stroke-width': sw * 0.8 })),
    pat('vlines', 3, s('path', { d: 'M1.5 0v3', stroke: ink, 'stroke-width': sw })),
    pat('checker', 4, s('rect', { x: 0, y: 0, width: 2, height: 2, fill: ink }), s('rect', { x: 2, y: 2, width: 2, height: 2, fill: ink })),
    pat('cross', 3, s('path', { d: 'M0 0l3 3M3 0l-3 3', stroke: ink, 'stroke-width': sw * 0.8 })),
    pat('rings', 4, s('circle', { cx: 2, cy: 2, r: 1.1, fill: 'none', stroke: ink, 'stroke-width': sw * 0.8 })),
    // galbe d'une pièce : reflet en haut à gauche, ombre en bas à droite (variables de thème : --gloss, --bevel-lo)
    s(
      'linearGradient',
      { id: 'piece-sheen', x1: 0, y1: 0, x2: 0.7, y2: 1 },
      s('stop', { offset: 0, style: 'stop-color:var(--gloss)' }),
      s('stop', { offset: 0.5, 'stop-color': '#fff', 'stop-opacity': 0 }),
      s('stop', { offset: 1, style: 'stop-color:var(--bevel-lo)' }),
    ),
    // ombre portée très douce d'une pièce de papier posée sur la feuille
    s(
      'filter',
      { id: 'paper-shadow', x: '-20%', y: '-20%', width: '140%', height: '150%' },
      s('feDropShadow', { dx: 0.25, dy: 0.5, stdDeviation: 0.45, 'flood-color': '#3b2f20', 'flood-opacity': 0.28, style: 'flood-color:var(--shadow-ink,#3b2f20)' }),
    ),
    s(
      'filter',
      { id: 'paper-lift', x: '-30%', y: '-30%', width: '160%', height: '170%' },
      s('feDropShadow', { dx: 0.5, dy: 1.2, stdDeviation: 1, 'flood-color': '#3b2f20', 'flood-opacity': 0.3, style: 'flood-color:var(--shadow-ink,#3b2f20)' }),
    ),
  );
  const holder = s('svg', { id: 'bb-defs', width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' }, defs);
  document.body.prepend(holder);
}

// ---------- géométrie du contour ----------

type V = [number, number];

function partPolygon(p: Part): V[] {
  const { r, c } = p;
  switch (p.corner) {
    case 'SW':
      return [[c, r], [c + 1, r + 1], [c, r + 1]];
    case 'NW':
      return [[c, r], [c + 1, r], [c, r + 1]];
    case 'NE':
      return [[c, r], [c + 1, r], [c + 1, r + 1]];
    case 'SE':
      return [[c + 1, r], [c + 1, r + 1], [c, r + 1]];
    default:
      return [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]];
  }
}

/**
 * Contour de l'union des parts : on garde les arêtes non partagées (une arête
 * commune à deux parts apparaît dans les deux sens et s'annule), puis on les enchaîne.
 */
export function outlineLoops(parts: readonly Part[]): { loops: V[][]; diagonals: [V, V][] } {
  const edges = new Map<string, [V, V]>();
  const key = (a: V, b: V) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
  for (const p of parts) {
    const poly = partPolygon(p);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const rev = key(b, a);
      if (edges.has(rev)) edges.delete(rev);
      else edges.set(key(a, b), [a, b]);
    }
  }
  const diagonals = [...edges.values()].filter(([a, b]) => a[0] !== b[0] && a[1] !== b[1]);
  const from = new Map<string, [V, V][]>();
  for (const e of edges.values()) {
    const k = `${e[0][0]},${e[0][1]}`;
    if (!from.has(k)) from.set(k, []);
    from.get(k)!.push(e);
  }
  const loops: V[][] = [];
  const used = new Set<[V, V]>();
  for (const start of edges.values()) {
    if (used.has(start)) continue;
    const loop: V[] = [start[0]];
    let cur = start;
    for (let guard = 0; guard < 400; guard++) {
      used.add(cur);
      loop.push(cur[1]);
      const next = (from.get(`${cur[1][0]},${cur[1][1]}`) ?? []).find((e) => !used.has(e));
      if (!next) break;
      cur = next;
    }
    loops.push(loop);
  }
  return { loops, diagonals };
}

function darken(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * (1 - k));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Dessine des parts (coordonnées en cases) colorées dans un <g>, décalé de (ox, oy) unités. */
export function drawParts(parts: readonly Part[], colorId: string, style: PieceStyle, ox: number, oy: number, ghost = false, armor?: Armor): SVGGElement {
  const color = COLORS[colorId] ?? { hex: '#999', letter: '?', pattern: 'dots' as PatternId, name: '?' };
  const { loops, diagonals } = outlineLoops(parts);
  const d = loops.map((l) => 'M' + l.map(([x, y]) => `${ox + x * U} ${oy + y * U}`).join('L') + 'Z').join('');
  const g = s('g', { class: `piece piece-${style}${ghost ? ' piece-phantom' : ''}` });
  const body = s('g', { class: 'piece-body', filter: style === 'guess' ? undefined : style === 'selected' ? 'url(#paper-lift)' : 'url(#paper-shadow)' });
  // Rendu de la couleur : variable du thème (--piece-<couleur>), couleur d'origine du jeu en secours.
  // Les traits (contour, miroir) sont l'aplat mélangé à du noir ; sans color-mix, l'attribut `stroke` s'applique.
  const themed = Object.prototype.hasOwnProperty.call(COLORS, colorId);
  const tone = themed ? `var(--piece-${colorId},${color.hex})` : color.hex;
  const mix = (keep: string) => `stroke:color-mix(in srgb,${tone} var(${keep}),var(--edge-tone,#000))`;
  body.append(s('path', { d, fill: color.hex, style: themed ? `fill:${tone}` : undefined, class: 'piece-fill', 'fill-rule': 'nonzero' }));
  body.append(s('path', { d, fill: `url(#pat-${color.pattern})`, class: 'piece-pattern' }));
  body.append(s('path', { d, fill: 'url(#piece-sheen)', class: 'piece-sheen' })); // galbe (coupé par l'option « Relief des pièces »)
  g.append(body);
  g.append(s('path', { d, class: 'piece-edge', stroke: darken(color.hex, 0.35), style: themed ? mix('--edge-keep') : undefined }));
  g.append(s('path', { d, class: 'piece-sheen-edge' })); // fin liseré de lumière sur le bord (relief)
  if (diagonals.length) {
    const dd = diagonals.map(([a, b]) => `M${ox + a[0] * U} ${oy + a[1] * U}L${ox + b[0] * U} ${oy + b[1] * U}`).join('');
    g.append(s('path', { d: dd, class: 'piece-mirror', stroke: darken(color.hex, 0.5), style: themed ? mix('--mirror-keep') : undefined }));
  }
  // lettre : au centre de la première case pleine, sinon dans la première demi-case
  const full = parts.find((p) => !p.corner);
  let lx: number;
  let ly: number;
  let small = false;
  if (full) {
    lx = full.c + 0.5;
    ly = full.r + 0.5;
  } else {
    const poly = partPolygon(parts[0]);
    lx = poly.reduce((a, v) => a + v[0], 0) / poly.length;
    ly = poly.reduce((a, v) => a + v[1], 0) / poly.length;
    small = true;
  }
  if (armor) g.append(armorDecor(parts, ox, oy, armor === 'cracked', { x: lx, y: ly }));
  g.append(s('text', { x: ox + lx * U, y: oy + ly * U, class: `piece-letter${small ? ' small' : ''}` }, color.letter));
  return g;
}

// ---------- pièces blindées ----------

/** Couleurs du blindage : variables de thème (`--armor-ink`, `--armor-light`), avec le rendu Papier en repli. */
const ARMOR_INK = 'var(--armor-ink, #2a241c)';
const ARMOR_LIGHT = 'var(--armor-light, #f6f0e2)';

/** Point dans un polygone convexe (les parts sont des carrés ou des triangles). */
function insideParts(x: number, y: number, parts: readonly Part[]): boolean {
  return parts.some((p) => {
    const poly = partPolygon(p);
    let sign = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
      if (Math.abs(cross) < 1e-9) continue;
      const sg = cross > 0 ? 1 : -1;
      if (sign === 0) sign = sg;
      else if (sign !== sg) return false;
    }
    return true;
  });
}

/**
 * Blindage : bordure épaisse doublée d'un filet clair (double bordure), rivets aux coins
 * convexes. Bouclier brisé (`cracked`) : bordure en pointillés, rivets retirés et fissure
 * en zigzag au centre. Les traits sont en attributs (pas de feuille de style à charger) et
 * assez gros pour rester lisibles sur un téléphone.
 */
function armorDecor(parts: readonly Part[], ox: number, oy: number, cracked: boolean, centre: { x: number; y: number }): SVGGElement {
  const g = s('g', { class: `piece-armor${cracked ? ' cracked' : ''}`, 'pointer-events': 'none' });
  const { loops } = outlineLoops(parts);
  const d = loops.map((l) => 'M' + l.map(([x, y]) => `${ox + x * U} ${oy + y * U}`).join('L') + 'Z').join('');
  g.append(s('path', { d, class: 'armor-plate', fill: 'none', stroke: ARMOR_INK, 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-dasharray': cracked ? '3 1.6' : undefined }));
  g.append(s('path', { d, class: 'armor-rail', fill: 'none', stroke: ARMOR_LIGHT, 'stroke-width': 0.45, 'stroke-opacity': 0.9, 'stroke-dasharray': cracked ? '3 1.6' : undefined }));
  if (!cracked) {
    for (const loop of loops) {
      const pts = loop.slice(0, -1); // le dernier point reboucle sur le premier
      pts.forEach((v, i) => {
        const prev = pts[(i + pts.length - 1) % pts.length];
        const next = pts[(i + 1) % pts.length];
        const ax = prev[0] - v[0];
        const ay = prev[1] - v[1];
        const bx = next[0] - v[0];
        const by = next[1] - v[1];
        const la = Math.hypot(ax, ay) || 1;
        const lb = Math.hypot(bx, by) || 1;
        let dx = ax / la + bx / lb;
        let dy = ay / la + by / lb;
        const len = Math.hypot(dx, dy);
        if (len < 0.5) return; // bord droit : pas de rivet
        dx /= len;
        dy /= len;
        // rivet seulement dans un coin convexe d'angle assez ouvert (le point décalé est dans la forme)
        const off = 0.19;
        const px = v[0] + dx * off * 1.4;
        const py = v[1] + dy * off * 1.4;
        if (Math.abs(ax * by - ay * bx) / (la * lb) < 0.9) return; // coin aigu (triangle) : trop petit
        if (!insideParts(px, py, parts)) return;
        g.append(s('circle', { cx: ox + px * U, cy: oy + py * U, r: 0.75, fill: ARMOR_LIGHT, stroke: ARMOR_INK, 'stroke-width': 0.35 }));
      });
    }
  } else {
    const cx = ox + centre.x * U;
    const cy = oy + centre.y * U;
    const crack = `M${cx - 3.2} ${cy - 4.2}l2.2 2.6l-1.8 1.4l2.6 2.4l-1.2 1.6l2.4 2.2`;
    g.append(s('path', { d: crack, class: 'armor-crack-under', fill: 'none', stroke: ARMOR_LIGHT, 'stroke-width': 1.9, 'stroke-opacity': 0.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    g.append(s('path', { d: crack, class: 'armor-crack', fill: 'none', stroke: ARMOR_INK, 'stroke-width': 0.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }
  return g;
}

export function drawPiece(piece: BoardPiece, catalog: Catalog, ox: number, oy: number): SVGGElement {
  const def = pieceDef(piece.pieceId, catalog);
  if (!def) return s('g');
  const armor: Armor | undefined = def.armored === true ? (piece.cracked ? 'cracked' : 'armored') : undefined;
  const g = drawParts(placementParts(piece, catalog), def.color, piece.style ?? 'normal', ox, oy, isGhostShape(catalog.shapes[def.shape]), armor);
  if (piece.reveal) {
    // Rebond sans rotation (voir reveal.css). Le délai négatif fait reprendre l'animation là où elle en était.
    g.classList.add('piece-reveal');
    g.style.setProperty('--rv-t', `${-Math.round(piece.reveal.elapsed)}ms`);
  }
  if (piece.shock) {
    g.classList.add('piece-shock');
    g.style.setProperty('--rv-t', `${-Math.round(piece.shock.elapsed)}ms`);
  }
  if (piece.admiral) {
    // Étoile dans le coin haut droit de la case la plus en haut à gauche de la pièce (à côté de la lettre)
    const parts = placementParts(piece, catalog);
    const top = [...parts].sort((a, b) => a.r - b.r || a.c - b.c)[0];
    if (top) {
      g.classList.add('piece-admiral');
      g.append(s('text', { x: ox + top.c * U + 6.2, y: oy + top.r * U + 4.3, class: 'piece-admiral-mark', 'aria-hidden': 'true' }, '★'));
    }
  }
  return g;
}

/** Étincelle d'un bouclier touché : flash et petits traits qui jaillissent du centre de la pièce. Aucune rotation. */
export function drawShockFx(piece: BoardPiece, catalog: Catalog, ox: number, oy: number): SVGGElement | null {
  const sh = piece.shock;
  if (!sh) return null;
  const parts = placementParts(piece, catalog);
  if (!parts.length) return null;
  const cx = ox + ((Math.min(...parts.map((p) => p.c)) + Math.max(...parts.map((p) => p.c)) + 1) / 2) * U;
  const cy = oy + ((Math.min(...parts.map((p) => p.r)) + Math.max(...parts.map((p) => p.r)) + 1) / 2) * U;
  const g = s('g', { class: 'reveal-fx shock-fx', 'aria-hidden': 'true', 'pointer-events': 'none' });
  g.style.setProperty('--rv-t', `${-Math.round(sh.elapsed)}ms`);
  g.append(s('circle', { cx, cy, r: 4.5, class: 'sk-flash' }));
  const star = s('g', { class: 'sk-star' });
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 4) * i + Math.PI / 8;
    const r1 = i % 2 ? 5.4 : 7;
    const d = `M${(cx + Math.cos(a) * 3.2).toFixed(2)} ${(cy + Math.sin(a) * 3.2).toFixed(2)}L${(cx + Math.cos(a) * r1).toFixed(2)} ${(cy + Math.sin(a) * r1).toFixed(2)}`;
    star.append(s('path', { d, class: 'sk-ray-under' }), s('path', { d, class: 'sk-ray' }));
  }
  g.append(star);
  return g;
}

let sinkSeq = 0;

/**
 * Déclaration ratée : la forme déclarée, translucide, vacille, penche et s'enfonce sous une ligne d'eau
 * (découpe fixe : seul le groupe intérieur bouge), avec ondes et bulles. Retire son DOM une fois finie.
 */
export function drawSinkFx(fx: SinkFx, size: number, ox: number, oy: number): SVGGElement | null {
  const parts = fx.cells.filter((p) => Number.isInteger(p.r) && Number.isInteger(p.c) && p.r >= 0 && p.c >= 0 && p.r < size && p.c < size).slice(0, 64);
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p.c));
  const x1 = Math.max(...parts.map((p) => p.c)) + 1;
  const y0 = Math.min(...parts.map((p) => p.r));
  const y1 = Math.max(...parts.map((p) => p.r)) + 1;
  const cx = ox + ((x0 + x1) / 2) * U;
  const cy = oy + ((y0 + y1) / 2) * U;
  const waterY = oy + y1 * U + 1;
  const rx = ((x1 - x0) / 2) * U + 2;
  const id = `sk-clip-${sinkSeq++}`;
  const g = s('g', { class: 'sink-fx', 'aria-hidden': 'true', 'pointer-events': 'none' });
  g.style.setProperty('--rv-t', `${-Math.round(fx.elapsed)}ms`);
  g.style.setProperty('--sk-d', `${((y1 - y0) * U + 3).toFixed(0)}px`);
  g.append(s('clipPath', { id }, s('rect', { x: -1000, y: -1000, width: 4000, height: waterY + 1000 })));
  // la forme (couleur du jeu, translucide) : le groupe extérieur la découpe à la ligne d'eau, l'intérieur bouge
  const shape = s('g', { class: 'sk-shape' }, drawParts(parts, fx.color, 'sunk', ox, oy));
  const ghost = s('g', { class: 'sk-ghost', 'clip-path': `url(#${id})` }, shape);
  shape.addEventListener('animationend', () => g.remove()); // nettoyage : plus rien à voir
  g.append(ghost);
  g.append(s('path', { d: `M${(cx - rx).toFixed(1)} ${waterY}q${(rx / 2).toFixed(1)} -1.6 ${rx.toFixed(1)} 0t${rx.toFixed(1)} 0`, class: 'sk-wave' }));
  g.append(s('ellipse', { cx, cy: waterY, rx: rx + 1, ry: 2.4, class: 'sk-ring' }), s('ellipse', { cx, cy: waterY, rx: rx + 1, ry: 2.4, class: 'sk-ring sk-ring-2' }));
  for (let i = 0; i < 4; i++) {
    const b = s('circle', { cx: cx + (i - 1.5) * Math.min(5, rx * 0.5), cy: cy + 1 - (i % 2) * 2, r: 0.8 + (i % 3) * 0.35, class: 'sk-bubble' });
    b.style.setProperty('--bd', `${i * 80}ms`);
    g.append(b);
  }
  if (fx.label) {
    const w = fx.label.length * 2.5 + 6;
    const lx = Math.min(Math.max(cx, ox + w / 2 + 1), ox + size * U - w / 2 - 1);
    const ly = y0 === 0 ? Math.min(oy + y1 * U + 6, oy + size * U - 4) : oy + y0 * U - 4;
    g.append(
      s(
        'g',
        { class: 'sk-label', transform: `translate(${lx.toFixed(1)} ${ly.toFixed(1)})` },
        s('g', { class: 'sk-label-pop' }, s('rect', { x: -w / 2, y: -3.6, width: w, height: 7.2, rx: 3.6, class: 'rv-label-bg' }), s('text', { x: 0, y: 0.2, class: 'sk-label-text' }, fx.label)),
      ),
    );
  }
  return g;
}

/** Effets autour d'une pièce découverte : onde, gouttes, bulles et petite bulle de texte. Aucune rotation. */
export function drawRevealFx(piece: BoardPiece, catalog: Catalog, ox: number, oy: number): SVGGElement | null {
  const rv = piece.reveal;
  if (!rv) return null;
  const parts = placementParts(piece, catalog);
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p.c));
  const x1 = Math.max(...parts.map((p) => p.c)) + 1;
  const y0 = Math.min(...parts.map((p) => p.r));
  const y1 = Math.max(...parts.map((p) => p.r)) + 1;
  const cx = ox + ((x0 + x1) / 2) * U;
  const cy = oy + ((y0 + y1) / 2) * U;
  const rx = ((x1 - x0) / 2) * U + 3;
  const ry = ((y1 - y0) / 2) * U + 3;
  const g = s('g', { class: 'reveal-fx', 'aria-hidden': 'true', 'pointer-events': 'none' });
  g.style.setProperty('--rv-t', `${-Math.round(rv.elapsed)}ms`);
  g.append(s('ellipse', { cx, cy, rx, ry, class: 'rv-ring' }), s('ellipse', { cx, cy, rx, ry, class: 'rv-ring rv-ring-2' }));
  // gouttes : réparties sur un demi-cercle vers le haut, déterministes (pas de hasard : le rendu reste stable)
  const drops = 7;
  for (let i = 0; i < drops; i++) {
    const a = Math.PI * (0.12 + (0.76 * i) / (drops - 1));
    const reach = (i % 2 ? 0.8 : 1) * Math.max(rx, ry) * 0.9 + 4;
    const d = s('circle', { cx, cy, r: i % 3 === 0 ? 1.3 : 0.9, class: 'rv-drop' });
    // les gouttes restent dans la grille et sa marge (le SVG rogne au-delà)
    const room = Math.min(ox, 5);
    const lo = ox - room;
    const hi = ox + catalog.size * U + room;
    const dx = Math.min(Math.max(cx + Math.cos(a) * reach, lo), hi) - cx;
    const dy = Math.min(Math.max(cy - Math.sin(a) * reach, lo), hi) - cy;
    d.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    d.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    g.append(d);
  }
  // éclats : petits losanges lancés dans toutes les directions (option « Éclats de pièce coulée »)
  if (fx('sink-shards')) {
    shardVectors(8, Math.max(rx, ry) + 4, Math.round(cx * 31 + cy * 17)).forEach((sh) => {
      const e = s('rect', { x: cx - sh.size / 2, y: cy - sh.size / 2, width: sh.size, height: sh.size, class: 'rv-shard' });
      e.style.setProperty('--dx', `${sh.dx}px`);
      e.style.setProperty('--dy', `${sh.dy}px`);
      e.style.setProperty('--spin', `${sh.spin}deg`);
      g.append(e);
    });
  }
  for (let i = 0; i < 3; i++) {
    const b = s('circle', { cx: cx + (i - 1) * (rx * 0.6), cy: cy - ry * 0.2, r: 1 + (i % 2) * 0.5, class: 'rv-bubble' });
    b.style.setProperty('--bd', `${i * 90}ms`);
    g.append(b);
  }
  if (rv.label) {
    const size = (catalog.size ?? 10) * U;
    const w = rv.label.length * 2.5 + 6;
    const lx = Math.min(Math.max(cx, ox + w / 2 + 1), ox + size - w / 2 - 1);
    // au-dessus de la pièce ; sur la première ligne, juste dessous (sinon elle la masquerait)
    const ly = y0 === 0 ? Math.min(oy + y1 * U + 5, oy + size - 4) : oy + y0 * U - 4;
    g.append(
      s(
        'g',
        { class: 'rv-label', transform: `translate(${lx.toFixed(1)} ${ly.toFixed(1)})` },
        s('g', { class: 'rv-label-pop' }, s('rect', { x: -w / 2, y: -3.6, width: w, height: 7.2, rx: 3.6, class: 'rv-label-bg' }), s('text', { x: 0, y: 0.2, class: 'rv-label-text' }, rv.label)),
      ),
    );
  }
  return g;
}

/** Vignette SVG de parts, à échelle fixe (`cellPx` pixels par case). */
export function partsThumb(parts: readonly Part[], colorId: string, cellPx = 12, ghost = false, armored = false): SVGSVGElement {
  const w = Math.max(...parts.map((p) => p.c)) + 1;
  const hh = Math.max(...parts.map((p) => p.r)) + 1;
  const pad = 1.5;
  const svg = s('svg', {
    viewBox: `${-pad} ${-pad} ${w * U + 2 * pad} ${hh * U + 2 * pad}`,
    class: 'thumb',
    'aria-hidden': 'true',
    width: Math.round(w * cellPx + (2 * pad * cellPx) / U),
    height: Math.round(hh * cellPx + (2 * pad * cellPx) / U),
  });
  svg.append(drawParts(parts, colorId, 'normal', 0, 0, ghost, armored ? 'armored' : undefined));
  return svg;
}

export function pieceThumb(pieceId: string, catalog: Catalog, rot: 0 | 1 | 2 | 3 = 0): SVGSVGElement {
  const def = pieceDef(pieceId, catalog)!;
  return partsThumb(placementParts({ pieceId, r: 0, c: 0, rot }, catalog), def.color, 13, isGhostShape(catalog.shapes[def.shape]), def.armored === true);
}

// ---------- grille au crayon ----------

/** Pseudo-aléatoire fixe : le tremblé du crayon est identique à chaque affichage. */
function jitterFactory(seed: number) {
  let x = seed;
  return () => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    return (x / 4294967296 - 0.5) * 0.5;
  };
}

function pencilLine(x1: number, y1: number, x2: number, y2: number, j: () => number): string {
  const steps = 4;
  let d = `M${(x1 + j() * 0.6).toFixed(2)} ${(y1 + j() * 0.6).toFixed(2)}`;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t + (x1 === x2 ? j() : 0);
    const y = y1 + (y2 - y1) * t + (y1 === y2 ? j() : 0);
    d += `L${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

// ---------- plateau ----------

/** Bord de tir sous une case de la marge (-1 ou `size`), d'une grille de `size` cases. */
export function edgeAt(cell: Cell, size: number): Edge | null {
  const N = size;
  const { r, c } = cell;
  if (r === -1 && c >= 0 && c < N) return { side: 'top', index: c };
  if (r === N && c >= 0 && c < N) return { side: 'bottom', index: c };
  if (c === -1 && r >= 0 && r < N) return { side: 'left', index: r };
  if (c === N && r >= 0 && r < N) return { side: 'right', index: r };
  return null;
}

function drawOverlays(list: readonly Overlay[], G: number, N: number): SVGElement {
  const g = s('g', { class: 'overlays' });
  const total = N * U + 2 * G;
  for (const o of list) {
    if (o.kind === 'cells') {
      for (const cell of o.cells) {
        const x = G + cell.c * U;
        const y = G + cell.r * U;
        if (o.tone === 'empty') {
          g.append(s('circle', { cx: x + U / 2, cy: y + U / 2, r: 2.6, class: 'ov-empty' }));
        } else {
          g.append(s('rect', { x: x + 0.5, y: y + 0.5, width: U - 1, height: U - 1, rx: 1, class: `ov-cell ov-${o.tone}`, style: cell.fill ? `fill:${cell.fill}` : undefined }));
        }
        if (cell.text) g.append(s('text', { x: x + U / 2, y: y + U / 2, class: 'ov-text' }, cell.text));
      }
    } else if (o.kind === 'band') {
      const row = o.axis === 'row';
      g.append(s('rect', { x: row ? G : G + o.index * U, y: row ? G + o.index * U : G, width: row ? N * U : U, height: row ? U : N * U, class: 'ov-band' }));
      if (o.text) g.append(s('text', { x: row ? G + N * U - 3 : G + o.index * U + U / 2, y: row ? G + o.index * U + U / 2 : G + 4, class: 'ov-text ov-text-band' }, o.text));
    } else if (o.kind === 'bars') {
      const row = o.axis === 'row';
      o.counts.forEach((n, i) => {
        const len = Math.max(n, 0) * U * 0.9;
        g.append(
          s('rect', row ? { x: G + 0.5, y: G + i * U + 2, width: Math.max(len, 0.8), height: U - 4, rx: 1, class: 'ov-bar' } : { x: G + i * U + 2, y: G + 0.5, width: U - 4, height: Math.max(len, 0.8), rx: 1, class: 'ov-bar' }),
          s('text', row ? { x: G + len + 2.5, y: G + i * U + U / 2, class: 'ov-text ov-text-bar' } : { x: G + i * U + U / 2, y: G + len + 3.5, class: 'ov-text ov-text-bar' }, String(n)),
        );
      });
    } else if (o.kind === 'caption') {
      const want = o.text.length * 2.5 + 8;
      const w = Math.min(total - 4, want);
      // Petite grille (6 × 6) : une légende longue est resserrée pour tenir dans son cadre.
      const squeeze = want > total - 4 ? { textLength: w - 6, lengthAdjust: 'spacingAndGlyphs' } : {};
      g.append(s('rect', { x: total / 2 - w / 2, y: total / 2 - 5, width: w, height: 10, rx: 3, class: 'ov-caption-bg' }), s('text', { x: total / 2, y: total / 2, class: 'ov-caption', ...squeeze }, o.text));
    } else {
      g.append(s('text', { x: total / 2, y: total / 2, class: 'ov-glyph' }, o.text));
    }
  }
  return g;
}

/** Biseau des cases : un trait clair en haut et à gauche, un trait sombre en bas et à droite (deux tracés pour toute la grille). */
function bevelCells(N: number, G: number): SVGGElement {
  let hi = '';
  let lo = '';
  const o = 0.6;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const x = G + c * U;
      const y = G + r * U;
      hi += `M${x + o} ${y + U - o}V${y + o}H${x + U - o}`;
      lo += `M${x + o} ${y + U - o}H${x + U - o}V${y + o}`;
    }
  }
  return s('g', { class: 'cell-bevel', 'aria-hidden': 'true', 'pointer-events': 'none' }, s('path', { d: hi, class: 'cell-bevel-hi' }), s('path', { d: lo, class: 'cell-bevel-lo' }));
}

export function createBoard(opts: BoardOptions): BoardView {
  const N = opts.size ?? opts.catalog?.size ?? DEFAULT_GRID_SIZE;
  const k = gutterScale(N); // marge un peu plus grande sur les grandes grilles
  const G = (opts.gutter === 'none' ? 0 : opts.gutter === 'buttons' ? 1.35 * U : 0.9 * U) * k;
  const total = N * U + 2 * G;
  const descId = opts.description ? `d${Math.random().toString(36).slice(2)}` : undefined;
  const svg = s('svg', {
    viewBox: `0 0 ${total} ${total}`,
    class: `board ${opts.className ?? ''} gutter-${opts.gutter}`,
    style: k !== 1 ? `--gut-k:${k.toFixed(3)}` : undefined,
    'data-size': String(N),
    role: 'img',
    'aria-label': opts.label,
    'aria-describedby': descId,
  });

  // grille au crayon
  const j = jitterFactory(7);
  let d = '';
  for (let i = 1; i < N; i++) {
    d += pencilLine(G + i * U, G, G + i * U, G + N * U, j);
    d += pencilLine(G, G + i * U, G + N * U, G + i * U, j);
  }
  svg.append(bevelCells(N, G));
  svg.append(s('path', { d, class: 'gridlines' }));
  svg.append(
    s('path', {
      d: pencilLine(G, G, G + N * U, G, j) + pencilLine(G + N * U, G, G + N * U, G + N * U, j) + pencilLine(G + N * U, G + N * U, G, G + N * U, j) + pencilLine(G, G + N * U, G, G, j),
      class: 'gridframe',
    }),
  );

  // marge : étiquettes ou bords à viser
  if (G) {
    const gut = s('g', { class: 'gutter' });
    const shades = new Map<string, EdgeShade>();
    for (const sh of opts.edgeShades ?? []) {
      const k = `${sh.edge.side}${sh.edge.index}`;
      if (!shades.has(k) || sh.kind.endsWith('last')) shades.set(k, sh);
    }
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      for (let i = 0; i < N; i++) {
        const vertical = side === 'top' || side === 'bottom';
        const x = vertical ? G + i * U : side === 'left' ? 0 : G + N * U;
        const y = vertical ? (side === 'top' ? 0 : G + N * U) : G + i * U;
        const w = vertical ? U : G;
        const hh = vertical ? G : U;
        const sel = !!opts.selectedEdge && opts.selectedEdge.side === side && opts.selectedEdge.index === i;
        const label = vertical ? COL_LABELS[i] : String(i + 1);
        if (opts.gutter === 'buttons') gut.append(s('rect', { x: x + 0.6, y: y + 0.6, width: w - 1.2, height: hh - 1.2, rx: 1.4, class: `edge-btn${sel ? ' edge-selected' : ''}` }));
        // étiquette décalée vers l'extérieur, marqueur de tir côté grille
        const cx = x + w / 2;
        const cy = y + hh / 2;
        const toward = { top: [0, 1], bottom: [0, -1], left: [1, 0], right: [-1, 0] }[side];
        const off = (opts.gutter === 'buttons' ? 1.7 : 1.2) * k; // étiquette vers l'extérieur, marqueur côté grille
        gut.append(s('text', { x: cx - toward[0] * off, y: cy - toward[1] * off, class: `edge-label${sel ? ' sel' : ''}` }, label));
        const sh = shades.get(`${side}${i}`);
        if (sh) {
          const shade = sh.kind;
          const mx = cx + toward[0] * (w / 2 - 2.2 * k);
          const my = cy + toward[1] * (hh / 2 - 2.2 * k);
          const last = shade.endsWith('last');
          if (shade.startsWith('front')) {
            // Tir de face : pastille avec la distance et petite flèche vers la grille (entrée seulement, pas de sortie)
            const ax = toward[0];
            const ay = toward[1];
            const tipX = cx + ax * (w / 2 - 0.1);
            const tipY = cy + ay * (hh / 2 - 0.1);
            const bx = tipX - ax * 1.3 * k;
            const by = tipY - ay * 1.3 * k;
            const aw = 1.2 * k;
            const arrow = `${tipX},${tipY} ${bx + ay * aw},${by + ax * aw} ${bx - ay * aw},${by - ax * aw}`;
            const fill = sh.color && !last ? `fill:${sh.color}` : undefined;
            gut.append(s('polygon', { points: arrow, class: `mark-front${last ? ' last' : ''}`, style: fill }));
            gut.append(s('circle', { cx: mx - ax * 0.2, cy: my - ay * 0.2, r: 2 * k, class: `mark-front${last ? ' last' : ''}`, style: fill }));
            gut.append(s('text', { x: mx - ax * 0.2, y: my - ay * 0.2, class: 'mark-front-num' }, sh.dist ? String(sh.dist) : '–'));
            continue;
          }
          if (shade.startsWith('in') || shade === 'both-last') gut.append(s('circle', { cx: mx, cy: my, r: 1.1 * k, class: `mark-in${last ? ' last' : ''}`, style: sh.color && !last ? `fill:${sh.color}` : undefined }));
          if (shade.startsWith('out') || shade === 'both-last') gut.append(s('circle', { cx: mx, cy: my, r: 1.9 * k, class: `mark-out${last ? ' last' : ''}`, style: sh.color && !last ? `stroke:${sh.color}` : undefined }));
        }
      }
    }
    svg.append(gut);
  }

  // ligne de visée
  if (opts.selectedEdge && G) {
    const e = opts.selectedEdge;
    const p = G + e.index * U + U / 2;
    svg.append(
      e.side === 'top' || e.side === 'bottom'
        ? s('line', { x1: p, y1: G, x2: p, y2: G + N * U, class: 'aim' })
        : s('line', { x1: G, y1: p, x2: G + N * U, y2: p, class: 'aim' }),
    );
  }

  // marques du carnet (au crayon)
  const marks = s('g', { class: 'marks' });
  const drawMarks = (list: Record<string, string> | undefined) => {
    marks.replaceChildren();
    for (const [k, m] of Object.entries(list ?? {})) {
      const [r, c] = k.split(',').map(Number);
      const cx = G + c * U + U / 2;
      const cy = G + r * U + U / 2;
      if (m === 'x') marks.append(s('path', { d: `M${cx - 2.6} ${cy - 2.4}l5.3 4.9M${cx + 2.5} ${cy - 2.6}l-5.1 5.2`, class: 'mark-x' }));
      else if (m === 'o') marks.append(s('circle', { cx, cy, r: 2.5, class: 'mark-o' }));
      else marks.append(s('text', { x: cx, y: cy, class: 'mark-q' }, '?'));
    }
  };
  drawMarks(opts.marks);
  svg.append(marks);

  // pièces
  const pieces = s('g', { class: 'pieces' });
  const revealLayer = s('g', { class: 'reveal-layer' }); // effets des pièces découvertes, au-dessus de toutes les pièces
  const drawPieces = (list: readonly BoardPiece[] | undefined) => {
    pieces.replaceChildren();
    revealLayer.replaceChildren();
    if (!opts.catalog) return;
    for (const p of list ?? []) {
      pieces.append(drawPiece(p, opts.catalog, G, G));
      const fx = drawRevealFx(p, opts.catalog, G, G) ?? drawShockFx(p, opts.catalog, G, G);
      if (fx) revealLayer.append(fx);
    }
  };
  drawPieces(opts.pieces);
  // déclarations ratées : dessinées une seule fois (setPieces ne les rejoue pas), au-dessus de tout
  const sinkLayer = s('g', { class: 'sink-layer' });
  for (const sk of opts.sinks ?? []) {
    const fx = drawSinkFx(sk, N, G, G);
    if (fx) sinkLayer.append(fx);
  }
  svg.append(pieces, revealLayer, sinkLayer);

  // sorts : zones, lignes, barres, légendes
  if (opts.overlays?.length) svg.append(drawOverlays(opts.overlays, G, N));

  // trajets du laser : un fil rouge
  for (const path of opts.paths ?? []) {
    if (path.points.length < 2) continue;
    const pts = path.points.map((p) => `${G + p.x * U},${G + p.y * U}`).join(' ');
    // tracé animé une seule fois par trajet (l'écran est reconstruit à chaque changement d'état)
    const drawIt = fx('laser-draw') && firstDraw(`${total}|${path.dim ? 'd' : 'l'}|${pts}`);
    // halo : un second trait plus large et transparent sous le fil (sans filtre), pour que le trajet se lise sur tous les fonds
    svg.append(s('polyline', { points: pts, class: `laser-halo${path.dim ? ' dim' : ''}${drawIt ? ' laser-draw' : ''}`, pathLength: drawIt ? 100 : undefined }));
    svg.append(s('polyline', { points: pts, class: `laser${path.dim ? ' dim' : ''}${drawIt ? ' laser-draw' : ''}`, pathLength: drawIt ? 100 : undefined }));
    const [a] = path.points;
    svg.append(s('circle', { cx: G + a.x * U, cy: G + a.y * U, r: 1, class: `laser-dot${path.dim ? ' dim' : ''}` }));
  }

  const preview = s('g', { class: 'preview' });
  svg.append(preview);

  const root = h('div', { class: `board-wrap gutter-${opts.gutter}` }, svg, opts.description ? h('p', { id: descId, class: 'sr-only' }, opts.description) : null);

  const scale = () => svg.getBoundingClientRect().width / total;
  return {
    root,
    svg,
    size: N,
    unitPx: () => scale() * U,
    gridOrigin() {
      const rect = svg.getBoundingClientRect();
      return { left: rect.left + G * scale(), top: rect.top + G * scale() };
    },
    rawCellAt(x, y) {
      const rect = svg.getBoundingClientRect();
      if (x < rect.left || y < rect.top || x > rect.right || y > rect.bottom) return null;
      const k = scale();
      const gx = ((x - rect.left) / k - G) / U;
      const gy = ((y - rect.top) / k - G) / U;
      const c = gx < 0 ? -1 : gx >= N ? N : Math.floor(gx);
      const r = gy < 0 ? -1 : gy >= N ? N : Math.floor(gy);
      if ((r === -1 || r === N) && (c === -1 || c === N)) return null; // coin
      return { r, c };
    },
    setMarks: (list) => drawMarks(list),
    setPieces: (list) => drawPieces(list),
    setPreview(piece) {
      preview.replaceChildren();
      if (piece && opts.catalog) preview.append(drawPiece(piece, opts.catalog, G, G));
    },
  };
}

/** Description textuelle d'un plateau (lecteurs d'écran). */
export function describePieces(pieces: readonly Placement[], catalog: Catalog, sunk: ReadonlySet<string> = new Set()): string {
  if (pieces.length === 0) return 'Aucune pièce sur la grille.';
  return pieces
    .map((p) => {
      const def = pieceDef(p.pieceId, catalog);
      const cells = placementParts(p, catalog)
        .map((x) => `${COL_LABELS[x.c]}${x.r + 1}`)
        .join(' ');
      return `${def ? COLORS[def.color]?.name : '?'} ${def ? catalog.shapes[def.shape]?.name : ''} en ${cells}${sunk.has(p.pieceId) ? ' (coulée)' : ''}`;
    })
    .join(' ; ');
}

export { cellKey };
