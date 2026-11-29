/**
 * Tutoriel interactif : écran autonome (comme les Réglages), qui se redessine lui-même.
 * Il utilise le VRAI rendu (createBoard, marges de tirs, createPieceEditor) et le VRAI moteur
 * (via src/game/tutorial.ts). Aucune session réseau : un petit état local à l'écran.
 */

import './tutorial.css';
import { COLORS } from '../../config/pieces';
import { cellKey, cellLabel, edgeLabel, pieceDef, placementParts, sameEdge, spellDef, type Cell, type Edge, type Placement, type Side } from '../../engine';
import {
  FLAT_STEPS,
  LESSONS,
  TUTORIAL_CATALOG,
  TUTORIAL_GRID_SIZE,
  aimHint,
  applyMark,
  castReveal,
  claimFailText,
  claimGuess,
  defaultProgress,
  fire,
  finalRating,
  homeLabel,
  initialLab,
  loadProgress,
  moveCount,
  revealSummary,
  saveProgress,
  shotSummary,
  shouldOfferTutorial,
  stepDone,
  type LabState,
  type Mark,
  type ShotRecord,
  type Step,
  type TutorialProgress,
} from '../../game/tutorial';
import { loadHistory } from '../../game/history';
import type { App } from '../app';
import { createBoard, edgeAt, type BoardPiece, type EdgeShade, type Overlay } from '../boardView';
import { applyDrag, attachMarkDrag } from '../markDrag';
import { confirmBox, h, icon, toast } from '../dom';
import { ICONS, icon3d } from '../icons';
import { pieceColorCss } from '../themes';
import { createPieceEditor, pieceName } from '../pieceEditor';
import { demoOverlays } from '../spellVisual';
import { store } from '../storage';
import { headIcon } from '../headIcon';

type Tool = Mark | 'erase' | 'shapes';
interface Note {
  kind: 'ok' | 'warn' | 'info';
  title?: string;
  text?: string;
}

const CAT = TUTORIAL_CATALOG;
const SIDES: { side: Side; label: string }[] = [
  { side: 'top', label: 'Haut' },
  { side: 'right', label: 'Droite' },
  { side: 'bottom', label: 'Bas' },
  { side: 'left', label: 'Gauche' },
];
const TOOLS: { id: Tool; label: string; ic: string }[] = [
  { id: 'x', label: 'Croix', ic: ICONS.cross },
  { id: 'o', label: 'Vide', ic: ICONS.circle },
  { id: '?', label: 'Doute', ic: ICONS.question },
  { id: 'erase', label: 'Gomme', ic: ICONS.eraser },
  { id: 'shapes', label: 'Formes', ic: ICONS.shapes },
];

function stepEdge(e: Edge | null, delta: number): Edge {
  if (!e) return { side: 'top', index: 0 };
  return { side: e.side, index: (e.index + delta + TUTORIAL_GRID_SIZE) % TUTORIAL_GRID_SIZE };
}

/** Marges de tirs comme dans le jeu : point = entrée, rond = sortie, en rouge pour le dernier tir. */
function shotShades(shots: readonly ShotRecord[]): EdgeShade[] {
  const out: EdgeShade[] = [];
  shots.forEach((s, i) => {
    const last = i === shots.length - 1;
    if (sameEdge(s.edge, s.exit)) {
      out.push({ edge: s.edge, kind: last ? 'both-last' : 'in' });
      if (!last) out.push({ edge: s.edge, kind: 'out' });
      return;
    }
    out.push({ edge: s.edge, kind: last ? 'in-last' : 'in' }, { edge: s.exit, kind: last ? 'out-last' : 'out' });
  });
  return out;
}

// ---------- écran ----------

export function renderTutorial(onExit: () => void): HTMLElement {
  const root = h('div', { class: 'screen tuto' });
  const saved = loadProgress(store);
  const wasDone = saved?.done === true;
  let progress: TutorialProgress = { ...(saved ?? defaultProgress()), started: true };
  saveProgress(store, progress);

  const reached = new Set<string>();
  const markReached = (upTo: number) => {
    for (const f of FLAT_STEPS) if (f.li < upTo) reached.add(f.step.id);
  };
  if (wasDone) markReached(LESSONS.length);
  else markReached(progress.lesson);

  let li = -1;
  let si = 0;
  let lab: LabState = initialLab(LESSONS[0]);
  let edge: Edge | null = null;
  let cell: Cell | null = null;
  let tool: Tool = 'x';
  let selectedPiece: string | null = null;
  let note: Note | null = null;
  let misses = 0;
  let mode: 'shoot' | 'notes' = 'shoot';
  let recap = false;
  let dragging = false;
  let pendingRender = false;
  let lastKey = '';

  const lesson = () => LESSONS[li];
  const step = (): Step => lesson().steps[si];
  const isReached = (s: Step) => s.kind === 'read' || reached.has(s.id) || stepDone(s, lab);

  function persist(patch: Partial<TutorialProgress> = {}) {
    progress = { ...progress, ...patch };
    saveProgress(store, progress);
  }

  function enterStep(nextLi: number, nextSi: number) {
    if (nextLi !== li) {
      li = nextLi;
      lab = initialLab(lesson());
      mode = 'shoot';
      if (li > progress.lesson) persist({ lesson: li });
    }
    si = nextSi;
    edge = null;
    cell = null;
    selectedPiece = null;
    note = null;
    misses = 0;
    recap = false;
    const k = step().kind;
    tool = k === 'guess' || k === 'claim' ? 'shapes' : 'x';
    render();
  }

  /** Enregistre la réussite d'une étape (une seule fois). */
  function settle() {
    const s = step();
    if (!reached.has(s.id) && stepDone(s, lab)) reached.add(s.id);
  }

  // ---------- pièces et plateau ----------

  const sunkPieces = (): BoardPiece[] => lesson().placements.filter((p) => lab.sunk.includes(p.pieceId)).map((p) => ({ ...p, style: 'sunk' as const }));
  const guessPieces = (): BoardPiece[] => lab.guesses.filter((g) => !lab.sunk.includes(g.pieceId) && pieceDef(g.pieceId, CAT)).map((g) => ({ ...g, style: 'guess' as const }));

  function boardPieces(): BoardPiece[] {
    // Leçons 1 à 3 : on voit les pièces (en vraie partie, jamais). Ensuite elles restent cachées.
    if (lesson().reveal) return lesson().placements.map((p) => ({ ...p }));
    return [...sunkPieces(), ...guessPieces()];
  }

  const threads = () => (lesson().reveal ? lab.shots.map((s, i) => ({ points: s.path, dim: i < lab.shots.length - 1 })) : []);

  // ---------- zone de tir ----------

  function shootArea(): HTMLElement[] {
    const s = step();
    const board = createBoard({ size: TUTORIAL_GRID_SIZE,
      catalog: CAT,
      gutter: 'buttons',
      label: 'Grille du tutoriel : touche un bord pour viser. Au clavier : flèches pour choisir, Entrée pour tirer.',
      className: 'target',
      pieces: boardPieces(),
      marks: lesson().reveal ? {} : lab.marks,
      edgeShades: shotShades(lab.shots),
      selectedEdge: edge,
      paths: threads(),
    });
    board.svg.setAttribute('tabindex', '0');
    board.svg.addEventListener('click', (ev) => {
      const c = board.rawCellAt(ev.clientX, ev.clientY);
      const picked = c && edgeAt(c, TUTORIAL_GRID_SIZE);
      if (!picked) return;
      edge = picked;
      render();
    });
    board.svg.addEventListener('keydown', (ev) => {
      const map: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (ev.key in map) {
        ev.preventDefault();
        edge = edge ? stepEdge(edge, map[ev.key]) : { side: 'top', index: 0 };
        render();
        requestAnimationFrame(() => root.querySelector<SVGElement>('svg.target')?.focus());
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        shoot();
      }
    });

    const aim = h(
      'div',
      { class: 'aim-panel' },
      h(
        'div',
        { class: 'segmented sides', role: 'radiogroup', 'aria-label': 'Côté du tir' },
        ...SIDES.map(({ side, label }) =>
          h(
            'button',
            {
              class: `seg${edge?.side === side ? ' active' : ''}`,
              role: 'radio',
              'aria-checked': edge?.side === side ? 'true' : 'false',
              onclick: () => {
                edge = { side, index: edge?.index ?? 0 };
                render();
              },
            },
            label,
          ),
        ),
      ),
      h(
        'div',
        { class: 'aimbar' },
        h('button', { class: 'icon-btn big', 'aria-label': 'Position précédente', onclick: () => ((edge = stepEdge(edge, -1)), render()) }, icon(ICONS.chevronLeft)),
        h('div', { class: 'aim-label', 'aria-live': 'polite' }, edge ? edgeLabel(edge) : 'Choisis un bord'),
        h('button', { class: 'icon-btn big', 'aria-label': 'Position suivante', onclick: () => ((edge = stepEdge(edge, 1)), render()) }, icon(ICONS.chevronRight)),
        h('button', { class: 'btn btn-primary btn-fire', disabled: !edge, onclick: shoot }, 'Tirer'),
      ),
    );
    const parts: HTMLElement[] = [board.root, aim];
    if (s.kind === 'aim' || s.kind === 'claim') parts.push(hintButton());
    return parts;
  }

  function shoot() {
    if (!edge) return;
    const s = step();
    const res = fire(lesson(), lab, edge);
    lab = res.lab;
    edge = null;
    shotNote(s, res.shot);
    settle();
    render();
  }

  function shotNote(s: Step, shot: ShotRecord) {
    const title = shotSummary(shot);
    if (s.kind === 'shoot') {
      note = sameEdge(shot.edge, s.expect.edge) ? { kind: 'ok', title, text: s.after } : { kind: 'info', title, text: `Regarde le résultat, puis tire depuis « ${edgeLabel(s.expect.edge)} » pour continuer.` };
    } else if (s.kind === 'aim') {
      if (sameEdge(shot.exit, s.target)) note = { kind: 'ok', title, text: s.after };
      else {
        misses++;
        note = { kind: 'warn', title, text: aimHint(s, shot, misses) };
      }
    } else {
      note = { kind: 'info', title };
    }
  }

  function hintButton(): HTMLElement {
    return h(
      'button',
      {
        class: 'btn btn-ghost btn-sm tuto-hint',
        onclick: () => {
          const s = step();
          if (s.kind === 'claim') note = { kind: 'info', title: 'Indice', text: s.hint };
          else if (s.kind === 'aim') note = { kind: 'info', title: 'Indice', text: s.hints[Math.min(misses, s.hints.length - 1)] };
          render();
        },
      },
      'Un indice ?',
    );
  }

  // ---------- carnet ----------

  function notesArea(tools: Tool[], canDeclare: boolean): HTMLElement[] {
    const s = step();
    const toolbar = h(
      'div',
      { class: 'toolbar tuto-tools', role: 'toolbar', 'aria-label': 'Outils du carnet', style: { gridTemplateColumns: `repeat(${tools.length}, 1fr)` } },
      ...TOOLS.filter((t) => tools.includes(t.id)).map((t) =>
        h(
          'button',
          {
            class: `tool ${tool === t.id ? 'active' : ''}`,
            'aria-pressed': tool === t.id ? 'true' : 'false',
            onclick: () => {
              tool = t.id;
              selectedPiece = null;
              render();
            },
          },
          icon(t.ic),
          h('span', null, t.label),
        ),
      ),
    );
    const showToolbar = tools.length > 1;
    let boardEl: HTMLElement;
    if (tool === 'shapes' && tools.includes('shapes')) {
      const trayIds = lesson().placements.map((p) => p.pieceId).filter((id) => !lab.sunk.includes(id));
      boardEl = createPieceEditor({
        key: `tuto-${lesson().id}`,
        catalog: CAT,
        board: { gutter: 'labels', label: 'Carnet du tutoriel : formes supposées', marks: lab.marks, edgeShades: shotShades(lab.shots) },
        placements: lab.guesses.filter((g) => !lab.sunk.includes(g.pieceId)),
        fixed: sunkPieces(),
        editableStyle: 'guess',
        trayIds,
        trayTitle: 'Pièces cachées',
        selectedId: selectedPiece,
        isValid: (ps: Placement[]) => {
          const seen = new Set<string>();
          for (const p of ps)
            for (const c of placementParts(p, CAT)) {
              const k = cellKey(c);
              if (seen.has(k)) return false;
              seen.add(k);
            }
          return true;
        },
        onCommit: (ps: Placement[]) => {
          lab = { ...lab, guesses: ps };
          guessNote(s);
          settle();
          render();
        },
        onSelect: (id) => {
          selectedPiece = id;
          render();
        },
        setDragging: (d) => {
          dragging = d;
          if (!d && pendingRender) {
            pendingRender = false;
            render();
          }
        },
        extraActions: (id, placed) => {
          if (!placed || !canDeclare) return [];
          const g = lab.guesses.find((x) => x.pieceId === id);
          return g ? [h('button', { class: 'btn btn-primary btn-sm', onclick: () => declare(g) }, icon(ICONS.flag), 'Déclarer')] : [];
        },
      });
    } else {
      const board = createBoard({ size: TUTORIAL_GRID_SIZE,
        catalog: CAT,
        gutter: 'labels',
        label: 'Carnet du tutoriel : touche une case pour la marquer',
        className: 'notes-board',
        pieces: [...sunkPieces(), ...guessPieces()],
        marks: lab.marks,
        edgeShades: shotShades(lab.shots),
      });
      if (tool !== 'shapes') {
        const covered = (g: Placement, erased: ReadonlySet<string>) => placementParts(g, CAT).some((c) => erased.has(cellKey(c)));
        attachMarkDrag(board, {
          tool,
          marks: lab.marks,
          piecesWithout: (erased) => [...sunkPieces(), ...guessPieces().filter((g) => !covered(g, erased))],
          setDragging: (d) => {
            dragging = d;
            if (!d && pendingRender) {
              pendingRender = false;
              render();
            }
          },
          onCommit: (r) => {
            lab = { ...lab, marks: applyDrag(lab.marks, r), guesses: r.erased.size ? lab.guesses.filter((g) => !covered(g, r.erased)) : lab.guesses };
            if (s.kind === 'mark' && stepDone(s, lab) && !reached.has(s.id)) note = { kind: 'ok', title: 'Bien joué', text: s.after };
            settle();
            render();
          },
        });
      }
      board.svg.addEventListener('click', (ev) => {
        const c = board.rawCellAt(ev.clientX, ev.clientY);
        if (!c || c.r < 0 || c.c < 0 || c.r >= TUTORIAL_GRID_SIZE || c.c >= TUTORIAL_GRID_SIZE) return;
        lab = applyMark(lab, c, tool as Mark | 'erase');
        if (s.kind === 'mark' && stepDone(s, lab) && !reached.has(s.id)) note = { kind: 'ok', title: 'Bien joué', text: s.after };
        settle();
        render();
      });
      boardEl = board.root;
    }
    const parts: HTMLElement[] = [];
    if (showToolbar) parts.push(toolbar);
    parts.push(boardEl);
    if (s.kind === 'claim') parts.push(hintButton());
    return parts;
  }

  function guessNote(s: Step) {
    if (s.kind === 'guess' && !reached.has(s.id) && lab.guesses.some((g) => g.pieceId === s.pieceId)) note = { kind: 'ok', title: 'Bien joué', text: s.after };
  }

  function declare(g: Placement) {
    const s = step();
    const res = claimGuess(lesson(), lab, g);
    lab = res.lab;
    selectedPiece = null;
    const name = pieceName(g.pieceId, CAT);
    if (s.kind === 'claim') {
      if (s.wrong) note = { kind: 'ok', title: res.ok ? `${name} : juste !` : `${name} : raté`, text: res.ok ? 'Tu as même trouvé la barre verte ! Retiens quand même : une fausse déclaration fait perdre ton tour.' : s.after };
      else if (res.ok && stepDone(s, lab)) note = { kind: 'ok', title: `${name} : coulée !`, text: s.after };
      else if (res.ok) note = { kind: 'info', title: `${name} : coulée !`, text: 'Juste, mais ce n’est pas la pièce de l’exercice.' };
      else note = { kind: 'warn', title: `${name} : raté`, text: `${claimFailText(s)} Indice : ${s.hint}` };
    } else {
      note = res.ok
        ? { kind: 'ok', title: `${name} : coulée !`, text: 'Elle disparaît du jeu : les lasers passent à travers.' }
        : { kind: 'warn', title: `${name} : raté`, text: 'En vraie partie, tu perdrais ton tour. Relis tes tirs avant de déclarer.' };
    }
    settle();
    render();
  }

  // ---------- sort ----------

  function spellArea(s: Extract<Step, { kind: 'spell' }>): HTMLElement[] {
    const def = spellDef(s.spell);
    const overlays: Overlay[] = [];
    if (cell) overlays.push({ kind: 'cells', tone: 'zone', cells: [cell] });
    if (lab.reveal && (!cell || (cell.r === lab.reveal.cell.r && cell.c === lab.reveal.cell.c))) {
      overlays.length = 0;
      overlays.push(
        lab.reveal.occupied
          ? { kind: 'cells', tone: 'found', cells: [{ r: lab.reveal.cell.r, c: lab.reveal.cell.c, fill: pieceColorCss(lab.reveal.color ?? '', COLORS[lab.reveal.color ?? '']?.hex) }] }
          : { kind: 'cells', tone: 'empty', cells: [lab.reveal.cell] },
      );
    }
    const board = createBoard({ size: TUTORIAL_GRID_SIZE, catalog: CAT, gutter: 'labels', label: 'Grille du tutoriel : touche une case pour la viser avec le sort', className: 'notes-board', pieces: [], overlays });
    board.svg.addEventListener('click', (ev) => {
      const c = board.rawCellAt(ev.clientX, ev.clientY);
      if (!c || c.r < 0 || c.c < 0 || c.r >= TUTORIAL_GRID_SIZE || c.c >= TUTORIAL_GRID_SIZE) return;
      cell = c;
      render();
    });
    const card = h(
      'div',
      { class: 'card tuto-spell' },
      h('div', { class: 'card-label' }, 'Ta réserve de sorts'),
      h('strong', null, def?.name ?? 'Révélation'),
      h('span', { class: 'muted small' }, def?.desc ?? ''),
    );
    const cast = h(
      'button',
      {
        class: 'btn btn-primary',
        disabled: !cell,
        onclick: () => {
          if (!cell) return;
          const res = castReveal(lesson(), lab, cell);
          lab = res.lab;
          note = { kind: 'ok', title: revealSummary(res.reveal), text: s.after };
          settle();
          render();
        },
      },
      icon(ICONS.wand),
      cell ? `Lancer ${def?.name ?? 'le sort'} sur ${cellLabel(cell)}` : `Lancer ${def?.name ?? 'le sort'} (choisis une case)`,
    );
    return [card, board.root, cast];
  }

  // ---------- étapes de lecture ----------

  function readArea(s: Extract<Step, { kind: 'read' }>): HTMLElement[] {
    const overlays: Overlay[] = s.id === 'sorts-quoi' ? [...demoOverlays('reveal'), ...demoOverlays('radar')] : [];
    const board = createBoard({ size: TUTORIAL_GRID_SIZE, catalog: CAT, gutter: 'labels', label: 'Grille d’exemple', className: 'notes-board', pieces: [], overlays });
    const legend = s.id === 'sorts-quoi' ? h('p', { class: 'muted small' }, 'Exemples : Révélation montre une case, Radar compte les cases occupées d’une ligne.') : null;
    return [board.root, legend as HTMLElement];
  }

  // ---------- mini-partie ----------

  function playArea(s: Extract<Step, { kind: 'play' }>): HTMLElement[] {
    const seg = h(
      'div',
      { class: 'segmented', role: 'radiogroup', 'aria-label': 'Que veux-tu faire ?' },
      ...(['shoot', 'notes'] as const).map((m) =>
        h(
          'button',
          {
            class: `seg${mode === m ? ' active' : ''}`,
            role: 'radio',
            'aria-checked': mode === m ? 'true' : 'false',
            onclick: () => {
              mode = m;
              selectedPiece = null;
              render();
            },
          },
          m === 'shoot' ? 'Tirer' : 'Carnet et déclarer',
        ),
      ),
    );
    const area = mode === 'shoot' ? shootArea() : notesArea(['x', 'o', '?', 'erase', 'shapes'], true);
    const legend = h(
      'section',
      { class: 'legend' },
      h('h3', null, 'Pièces à trouver'),
      h(
        'ul',
        { class: 'legend-list' },
        ...s.goals.map((id) => {
          const def = pieceDef(id, CAT)!;
          const sunk = lab.sunk.includes(id);
          return h(
            'li',
            { class: sunk ? 'is-sunk' : '' },
            h('span', { class: 'swatch', style: { background: pieceColorCss(def.color, COLORS[def.color]?.hex) } }, COLORS[def.color]?.letter ?? '?'),
            h('span', null, pieceName(id, CAT)),
            sunk ? h('span', { class: 'tag tag-ok' }, 'coulée') : null,
          );
        }),
      ),
    );
    const history = h(
      'section',
      { class: 'history' },
      h('h3', null, `Tes coups : ${moveCount(lab)}`),
      lab.shots.length === 0 ? h('p', { class: 'muted small' }, 'Aucun tir pour l’instant.') : h('ol', { class: 'history-list' }, ...[...lab.shots].reverse().map((sh) => h('li', { class: 'mine' }, h('span', { class: 'turn-desc' }, shotSummary(sh))))),
    );
    return [seg, ...area, legend, history];
  }

  // ---------- bilan ----------

  function recapScreen(): HTMLElement[] {
    const play = LESSONS[LESSONS.length - 1].steps[0];
    const finished = stepDone(play, lab) && li === LESSONS.length - 1;
    const stats = finished
      ? h('p', null, `Tu as coulé les deux pièces en ${moveCount(lab)} coups (${lab.shots.length} tirs, ${lab.claims} déclarations dont ${lab.badClaims} ratée${lab.badClaims > 1 ? 's' : ''}). ${finalRating(moveCount(lab))}`)
      : h('p', null, 'Tu as parcouru toutes les leçons.');
    return [
      h(
        'section',
        { class: 'tuto-bubble tuto-recap' },
        h('div', { class: 'tuto-bubble-head' }, h('h2', null, 'Bravo, tu connais le jeu !')),
        stats,
        h('ul', { class: 'tuto-recap-list' }, ...LESSONS.map((l) => h('li', null, h('strong', null, l.title), ' : ', l.recap))),
        h('p', { class: 'muted small' }, 'Tu peux relire les règles à tout moment depuis l’accueil (« Règles du jeu »).'),
      ),
      h(
        'div',
        { class: 'btn-row' },
        h('button', { class: 'btn btn-secondary', onclick: () => ((lab = initialLab(lesson())), enterStep(LESSONS.length - 1, 0)) }, 'Rejouer la mini-partie'),
        h(
          'button',
          {
            class: 'btn btn-primary',
            onclick: () => {
              persist({ done: true, started: true, dismissed: true });
              onExit();
            },
          },
          icon(ICONS.check),
          'Terminer',
        ),
      ),
    ];
  }

  // ---------- assemblage ----------

  function lessonArea(): HTMLElement[] {
    const s = step();
    switch (s.kind) {
      case 'read':
        return readArea(s);
      case 'shoot':
      case 'aim':
        return shootArea();
      case 'mark':
        return notesArea(['x', 'o', '?', 'erase'], false);
      case 'guess':
        return notesArea(['shapes'], false);
      case 'claim':
        return notesArea(['shapes'], true);
      case 'spell':
        return spellArea(s);
      case 'play':
        return playArea(s);
    }
  }

  function bubble(s: Step): HTMLElement {
    const done = s.kind !== 'read' && isReached(s);
    return h(
      'section',
      { class: 'tuto-bubble' },
      h('div', { class: 'tuto-bubble-head' }, h('h2', null, s.title), s.kind === 'read' ? null : h('span', { class: `tag ${done ? 'tag-ok' : 'tag-muted'}` }, done ? 'Fait ✓' : 'À faire')),
      h('p', null, s.text),
    );
  }

  function noteCard(): HTMLElement | null {
    if (!note) return null;
    return h('div', { class: `tuto-note tuto-note-${note.kind}`, role: 'status' }, note.title ? h('strong', null, note.title) : null, note.text ? h('p', null, note.text) : null);
  }

  function progressBar(): HTMLElement {
    const l = lesson();
    const where = `Leçon ${li + 1} sur ${LESSONS.length} · ${l.title}${l.steps.length > 1 && !recap ? ` · étape ${si + 1}/${l.steps.length}` : ''}`;
    return h(
      'div',
      { class: 'tuto-progress-wrap' },
      h(
        'div',
        { class: 'tuto-progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': LESSONS.length, 'aria-valuenow': li + 1, 'aria-valuetext': where },
        ...LESSONS.map((_, i) => {
          const fill = recap || i < li ? 100 : i === li ? Math.round(((si + (isReached(step()) ? 1 : 0)) / l.steps.length) * 100) : 0;
          return h('span', { class: `tuto-seg${i === li ? ' current' : ''}` }, h('i', { style: { width: `${fill}%` } }));
        }),
      ),
      h('p', { class: 'tuto-where' }, where),
    );
  }

  function footer(): HTMLElement {
    const s = step();
    const last = li === LESSONS.length - 1 && si === lesson().steps.length - 1;
    const first = li === 0 && si === 0;
    const ok = isReached(s);
    const prev = h('button', { class: 'btn btn-secondary', disabled: first && !recap, onclick: back }, icon(ICONS.chevronLeft), 'Précédent');
    const next = h('button', { class: 'btn btn-primary', disabled: !ok || recap, onclick: forward }, last ? 'Voir le bilan' : 'Suivant', icon(ICONS.chevronRight));
    return h('footer', { class: 'tuto-nav' }, h('div', { class: 'tuto-nav-inner' }, prev, next), !ok && !recap ? h('p', { class: 'tuto-lock' }, 'Fais l’exercice pour débloquer la suite.') : null);
  }

  function back() {
    if (recap) {
      recap = false;
      render();
    } else if (si > 0) enterStep(li, si - 1);
    else if (li > 0) enterStep(li - 1, LESSONS[li - 1].steps.length - 1);
  }

  function forward() {
    const s = step();
    if (!isReached(s)) {
      toast('Fais d’abord l’exercice.', 'info', 1600);
      return;
    }
    reached.add(s.id);
    if (si < lesson().steps.length - 1) enterStep(li, si + 1);
    else if (li < LESSONS.length - 1) enterStep(li + 1, 0);
    else {
      recap = true;
      render();
    }
  }

  async function skip() {
    if (await confirmBox('Passer le tutoriel ?', 'Tu pourras le reprendre quand tu veux depuis l’accueil.', 'Passer')) {
      persist({ dismissed: true });
      onExit();
    }
  }

  function render() {
    if (dragging) {
      pendingRender = true;
      return;
    }
    const prevScroll = root.querySelector('.scroll')?.scrollTop ?? 0;
    const key = `${li}-${si}-${recap}-${mode}`;
    const body = recap ? recapScreen() : [bubble(step()), noteCard(), ...lessonArea()];
    const scroller = h('div', { class: 'scroll' }, ...(body as (HTMLElement | null)[]));
    root.replaceChildren(
      h(
        'header',
        { class: 'topbar' },
        h('button', { class: 'icon-btn', 'aria-label': 'Retour à l’accueil', onclick: onExit }, icon(ICONS.chevronLeft)),
        h('h1', null, headIcon('Tutoriel'), 'Tutoriel'),
        h('button', { class: 'btn btn-ghost btn-sm tuto-skip', onclick: () => void skip() }, 'Passer le tutoriel'),
      ),
      progressBar(),
      scroller,
      footer(),
    );
    if (key === lastKey) scroller.scrollTop = prevScroll;
    lastKey = key;
  }

  enterStep(wasDone ? 0 : progress.lesson, 0);
  return root;
}

// ---------- accueil ----------

/** Proposition discrète au tout premier lancement (jamais une fenêtre bloquante). */
export function tutorialBanner(app: App): HTMLElement | null {
  // « Aucune partie jouée » : ni partie en cours, ni partie terminée dans l'historique.
  const played = app.savedGameSummary() !== null || loadHistory(store).games.length > 0;
  if (!shouldOfferTutorial(loadProgress(store), played)) return null;
  return h(
    'aside',
    { class: 'tuto-offer' },
    h('p', null, h('strong', null, 'Première fois ?'), ' Le tutoriel t’apprend le jeu en quelques minutes, en jouant.'),
    h(
      'div',
      { class: 'tuto-offer-actions' },
      h('button', { class: 'btn btn-secondary btn-sm', onclick: () => app.openTutorial() }, 'Voir le tutoriel'),
      h(
        'button',
        {
          class: 'btn btn-ghost btn-sm',
          onclick: () => {
            saveProgress(store, { ...defaultProgress(), dismissed: true });
            app.render();
          },
        },
        'Plus tard',
      ),
    ),
  );
}

/** Rubrique « Apprendre » de l'accueil : titre de section et bouton Tutoriel. */
export function tutorialEntry(app: App): HTMLElement[] {
  const label = homeLabel(loadProgress(store));
  const done = loadProgress(store)?.done === true;
  return [
    h('h2', { class: 'section-title' }, 'Apprendre'),
    h(
      'button',
      { class: 'menu-btn btn-secondary', onclick: () => app.openTutorial() },
      icon3d(done ? 'check' : 'book'),
      h('span', { class: 'menu-text' }, h('strong', null, label.title), h('small', null, label.sub)),
    ),
  ];
}
