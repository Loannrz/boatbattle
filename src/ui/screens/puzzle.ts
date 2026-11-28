/**
 * Écran « Puzzle du jour » : une grille cachée par jour, sans adversaire.
 * Tout est géré ici (état local, sauvegarde dans le stockage du téléphone) ; le rendu et le
 * moteur sont ceux de la partie normale (createBoard, createPieceEditor, traceLaser, checkClaim).
 */

import '../puzzle.css';
import '../xpGain.css';
import { COLORS } from '../../config/pieces';
import { cellKey, cellLabel, edgeLabel, placementParts, sameEdge, type Claim, type Edge, type Part, type Placement, type Side } from '../../engine';
import {
  GENERATOR_VERSION,
  PuzzleGame,
  PUZZLE_GRID_SIZE,
  countsForDay,
  dateKey,
  displayDate,
  formatTime,
  generatePuzzle,
  shareText,
  shiftDay,
  type PuzzleEvent,
  type PuzzleMark,
} from '../../game/puzzle';
import { syncCareerFull } from '../../game/career';
import { loadPuzzleSave, puzzleResults, puzzleStats, savePuzzleDay, type PuzzleResult } from '../../game/puzzleStore';
import { levelInfo, puzzleDayXp, totalXp } from '../../game/xp';
import { createBoard, edgeAt, partsThumb, type BoardPiece, type EdgeShade } from '../boardView';
import { applyDrag, attachMarkDrag } from '../markDrag';
import { confirmBox, h, icon, toast } from '../dom';
import { ICONS } from '../icons';
import { pieceColorCss } from '../themes';
import { createPieceEditor } from '../pieceEditor';
import { store } from '../storage';

type PuzzleTab = 'shoot' | 'notes';
type PuzzleTool = PuzzleMark | 'erase' | 'shapes';

const PAST_DAYS = 14;
const PENALTY = 'Une déclaration fausse ajoute 1 au score.';

const SIDES: { side: Side; label: string }[] = [
  { side: 'top', label: 'Haut' },
  { side: 'right', label: 'Droite' },
  { side: 'bottom', label: 'Bas' },
  { side: 'left', label: 'Gauche' },
];

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function stepEdge(e: Edge | null, delta: number): Edge {
  if (!e) return { side: 'top', index: 0 };
  return { side: e.side, index: (e.index + delta + PUZZLE_GRID_SIZE) % PUZZLE_GRID_SIZE };
}

function colorChips(colors: string[]): HTMLElement {
  if (colors.length === 0) return h('span', { class: 'muted' }, 'rien touché');
  return h(
    'span',
    { class: 'chips' },
    ...colors.map((c) => {
      const col = COLORS[c];
      return h('span', { class: 'chip' }, h('span', { class: 'chip-dot', style: { background: pieceColorCss(c, col?.hex) } }, col?.letter ?? '?'), col?.name ?? c);
    }),
  );
}

/** Marqueurs de tirs dans la marge : point = entrée, rond = sortie, rouge = dernier tir. */
function shotShades(events: readonly PuzzleEvent[]): EdgeShade[] {
  const shots = events.filter((e): e is Extract<PuzzleEvent, { kind: 'shot' }> => e.kind === 'shot');
  const out: EdgeShade[] = [];
  shots.forEach((s, i) => {
    const last = i === shots.length - 1;
    if (sameEdge(s.edge, s.exit)) {
      out.push({ edge: s.edge, kind: last ? 'both-last' : 'in' }, ...(last ? [] : [{ edge: s.edge, kind: 'out' as const }]));
    } else {
      out.push({ edge: s.edge, kind: last ? 'in-last' : 'in' }, { edge: s.exit, kind: last ? 'out-last' : 'out' });
    }
  });
  return out;
}

export function renderPuzzle(onBack: () => void): HTMLElement {
  const root = h('div', { class: 'screen game puzzle' });
  const today = () => dateKey();

  let view: 'play' | 'past' = 'play';
  let tab: PuzzleTab = 'shoot';
  let tool: PuzzleTool = 'x';
  let selectedEdge: Edge | null = null;
  let selectedPiece: string | null = null;
  let dragging = false;
  let pendingRender = false;

  let date = today();
  let game: PuzzleGame;
  let counted = true;
  let result: PuzzleResult | undefined;
  /** Début du segment de temps en cours (null = horloge arrêtée). */
  let segStart: number | null = null;

  // ---------- chargement, horloge, sauvegarde ----------

  let loaded = false;
  function load(d: string): boolean {
    if (loaded) persist(); // enregistre la partie quittée (temps compris)
    let puzzle;
    try {
      puzzle = generatePuzzle(d);
    } catch {
      toast('Impossible de préparer ce puzzle.', 'error');
      return false;
    }
    const rec = loadPuzzleSave(store).days[d];
    date = d;
    result = rec?.result;
    counted = rec ? rec.counted : countsForDay(d);
    game = new PuzzleGame(puzzle, result ? undefined : rec?.progress);
    segStart = null;
    tab = 'shoot';
    tool = 'x';
    selectedEdge = null;
    selectedPiece = null;
    loaded = true;
    return true;
  }

  const elapsed = () => game.elapsedMs + (segStart === null ? 0 : Date.now() - segStart);

  /** L'horloge démarre au premier geste, pas à l'ouverture. */
  function ensureClock() {
    if (segStart === null && !result) segStart = Date.now();
  }

  function bankTime() {
    if (segStart !== null) {
      game.elapsedMs += Date.now() - segStart;
      segStart = Date.now();
    }
  }

  const hasStarted = () => game.events.length > 0 || Object.keys(game.marks).length > 0 || game.guesses.length > 0;

  function persist() {
    if (result) return;
    bankTime();
    if (!hasStarted()) return;
    savePuzzleDay(store, date, { gen: GENERATOR_VERSION, counted, progress: game.progress() }, today());
  }

  function finishIfSolved() {
    if (!game.solved || result) return;
    bankTime();
    segStart = null;
    counted = counted && countsForDay(date); // résolu un autre jour que le sien : n'entre plus dans la série
    result = { shots: game.shots, wrong: game.wrongClaims, score: game.score, ms: game.elapsedMs, pieces: game.totalPieces };
    savePuzzleDay(store, date, { gen: GENERATOR_VERSION, counted, result }, today());
    selectedPiece = null;
    selectedEdge = null;
    toast('Puzzle résolu !', 'ok');
  }

  // Horloge affichée et pause quand l'app passe en arrière-plan.
  let everConnected = false;
  let ticks = 0;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      persist();
      if (segStart !== null) {
        bankTime();
        segStart = null;
      }
    } else if (hasStarted() && !result && view === 'play') {
      segStart = Date.now();
    }
  };
  const stop = () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  const timer = window.setInterval(() => {
    ticks++;
    if (root.isConnected) everConnected = true;
    if ((everConnected && !root.isConnected) || (!everConnected && ticks > 10)) {
      persist();
      stop();
      return;
    }
    const el = root.querySelector('.pz-time');
    if (el && !result) el.textContent = formatTime(elapsed());
  }, 1000);
  document.addEventListener('visibilitychange', onVisibility);

  // ---------- rendu ----------

  function render() {
    if (dragging) {
      pendingRender = true;
      return;
    }
    const oldScroll = root.querySelector('.scroll')?.scrollTop ?? 0;
    if (view === 'past') root.replaceChildren(...pastView());
    else root.replaceChildren(...(result ? resultView() : playView()));
    const sc = root.querySelector('.scroll');
    if (sc) sc.scrollTop = oldScroll;
  }

  function setDragging(active: boolean) {
    dragging = active;
    if (!active && pendingRender) {
      pendingRender = false;
      requestAnimationFrame(render);
    }
  }

  const topbar = (title: string, back: () => void, withPast = true) =>
    h(
      'header',
      { class: 'topbar game-top' },
      h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: back }, icon(ICONS.chevronLeft)),
      h('div', { class: 'top-center' }, h('div', { class: 'turn' }, title), !countsForDay(date) ? h('div', { class: 'players' }, 'Puzzle passé : sans effet sur la série') : null),
      withPast
        ? h('button', { class: 'icon-btn', 'aria-label': 'Puzzles passés', onclick: () => ((view = 'past'), render()) }, icon(ICONS.book))
        : h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' }),
    );

  const statsLine = () => {
    const st = puzzleStats(loadPuzzleSave(store), today());
    return h('p', { class: 'muted small pz-streak' }, `Série : ${plural(st.streak, 'jour', 'jours')} · Meilleur score : ${st.best === null ? '—' : st.best}`);
  };

  function inventory(): HTMLElement {
    const cat = game.puzzle.catalog;
    return h(
      'section',
      { class: 'legend pz-inventory' },
      h('h3', null, `Pièces à trouver (${game.sunk.size}/${game.totalPieces} coulées)`),
      h(
        'ul',
        { class: 'pz-pieces' },
        ...cat.pieces.map((def) => {
          const shape = cat.shapes[def.shape];
          const done = game.sunk.has(def.id);
          const guessed = game.guesses.some((g) => g.pieceId === def.id);
          return h(
            'li',
            { class: done ? 'is-sunk' : '' },
            h('span', { class: 'pz-thumb' }, partsThumb(shape.parts, def.color, 11)),
            h('span', { class: 'pz-name' }, h('strong', null, shape.name), h('small', null, `${COLORS[def.color]?.name ?? def.color} · ${plural(shape.parts.length, 'case', 'cases')}`)),
            done ? h('span', { class: 'tag tag-ok' }, 'coulée') : guessed ? h('span', { class: 'tag tag-muted' }, 'supposée') : null,
          );
        }),
      ),
    );
  }

  /** Pièces coulées, à leur vraie place. */
  const sunkPieces = (): BoardPiece[] => game.puzzle.placements.filter((p) => game.sunk.has(p.pieceId)).map((p) => ({ ...p, style: 'normal' as const }));
  const guessPieces = (): BoardPiece[] => game.guesses.filter((g) => !game.sunk.has(g.pieceId)).map((g) => ({ ...g, style: 'guess' as const }));

  // ---------- actions ----------

  function fire() {
    if (!selectedEdge) return;
    ensureClock();
    const ev = game.shoot(selectedEdge);
    if (!ev) return;
    selectedEdge = null;
    persist();
    render();
  }

  async function declare(g: Placement) {
    const cat = game.puzzle.catalog;
    const def = cat.pieces.find((p) => p.id === g.pieceId)!;
    const shape = cat.shapes[def.shape];
    const cells: Part[] = placementParts(g, cat);
    const claim: Claim = { color: def.color, shape: def.shape, cells };
    const what = `${shape.name} (${(COLORS[def.color]?.name ?? def.color).toLowerCase()}) en ${cells.map(cellLabel).join(', ')}`;
    if (!(await confirmBox('Déclarer cette pièce ?', `${what}. ${PENALTY}`, 'Déclarer'))) return;
    ensureClock();
    const ev = game.claim(claim);
    if (!ev) return;
    selectedPiece = null;
    if (ev.kind === 'claim' && ev.ok) toast('Juste ! Pièce coulée.', 'ok');
    else toast('Raté : +1 au score.', 'warn');
    tab = 'shoot';
    persist();
    finishIfSolved();
    render();
  }

  function setNotes(marks: Record<string, PuzzleMark>, guesses: Placement[]) {
    game.marks = marks;
    game.guesses = guesses;
    ensureClock();
    persist();
    render();
  }

  async function share() {
    if (!result) return;
    const text = shareText(date, result.pieces, result.shots, result.wrong);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text });
        return;
      }
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return; // partage annulé
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Résultat copié.', 'ok');
    } catch {
      toast('Copie impossible. Recopie le résultat à la main : ' + text, 'warn', 6000);
    }
  }

  // ---------- vue : jouer ----------

  function playView(): HTMLElement[] {
    const tabBtn = (id: PuzzleTab, label: string, ic: string) =>
      h('button', { role: 'tab', class: `tab ${tab === id ? 'active' : ''}`, 'aria-selected': tab === id ? 'true' : 'false', onclick: () => ((tab = id), (selectedPiece = null), render()) }, icon(ic), h('span', null, label));
    return [
      topbar(`Puzzle du ${displayDate(date)}`, onBack),
      h(
        'div',
        { class: 'pz-stats', role: 'status' },
        h('div', null, h('small', null, 'Tirs'), h('strong', null, String(game.shots))),
        h('div', null, h('small', null, 'Erreurs'), h('strong', null, String(game.wrongClaims))),
        h('div', { class: 'pz-score' }, h('small', null, 'Score'), h('strong', null, String(game.score))),
        h('div', null, h('small', null, 'Temps'), h('strong', { class: 'pz-time' }, formatTime(elapsed()))),
      ),
      h('main', { class: 'scroll' }, tab === 'notes' ? notesTab() : shootTab()),
      h('nav', { class: 'tabbar', role: 'tablist', 'aria-label': 'Navigation' }, tabBtn('shoot', 'Tirer', ICONS.laser), tabBtn('notes', 'Carnet', ICONS.notes)),
    ];
  }

  function shootTab(): HTMLElement {
    const cat = game.puzzle.catalog;
    const last = [...game.events].reverse().find((e) => e.kind === 'shot');
    const board = createBoard({ size: PUZZLE_GRID_SIZE,
      catalog: cat,
      gutter: 'buttons',
      label: 'Grille cachée : touche un bord pour viser. Au clavier : flèches pour choisir, Entrée pour tirer.',
      className: 'target',
      pieces: [...sunkPieces(), ...guessPieces()],
      marks: game.marks,
      edgeShades: shotShades(game.events),
      selectedEdge,
    });
    board.svg.setAttribute('tabindex', '0');
    board.svg.addEventListener('click', (e) => {
      const cell = board.rawCellAt(e.clientX, e.clientY);
      const edge = cell && edgeAt(cell, PUZZLE_GRID_SIZE);
      if (!edge) return;
      selectedEdge = edge;
      render();
    });
    board.svg.addEventListener('keydown', (e) => {
      const map: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (e.key in map) {
        e.preventDefault();
        selectedEdge = selectedEdge ? stepEdge(selectedEdge, map[e.key]) : { side: 'top', index: 0 };
        render();
        requestAnimationFrame(() => root.querySelector<SVGElement>('svg.target')?.focus());
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fire();
      }
    });

    const events = [...game.events].reverse();
    return h(
      'div',
      { class: 'tab-content' },
      h('p', { class: 'muted small' }, `${game.totalPieces} pièces cachées. Chaque tir compte 1 au score. ${PENALTY} Trouve tout avec le moins de coups possible.`),
      statsLine(),
      last && last.kind === 'shot'
        ? h('div', { class: 'card card-result' }, h('div', { class: 'card-label' }, 'Ton dernier tir'), shotSummary(last))
        : null,
      board.root,
      h(
        'div',
        { class: 'aim-panel' },
        h(
          'div',
          { class: 'segmented sides', role: 'radiogroup', 'aria-label': 'Côté du tir' },
          ...SIDES.map(({ side, label }) =>
            h(
              'button',
              {
                class: `seg${selectedEdge?.side === side ? ' active' : ''}`,
                role: 'radio',
                'aria-checked': selectedEdge?.side === side ? 'true' : 'false',
                onclick: () => ((selectedEdge = { side, index: selectedEdge?.index ?? 0 }), render()),
              },
              label,
            ),
          ),
        ),
        h(
          'div',
          { class: 'aimbar' },
          h('button', { class: 'icon-btn big', 'aria-label': 'Position précédente', onclick: () => ((selectedEdge = stepEdge(selectedEdge, -1)), render()) }, icon(ICONS.chevronLeft)),
          h('div', { class: 'aim-label', 'aria-live': 'polite' }, selectedEdge ? edgeLabel(selectedEdge) : 'Choisis un bord'),
          h('button', { class: 'icon-btn big', 'aria-label': 'Position suivante', onclick: () => ((selectedEdge = stepEdge(selectedEdge, 1)), render()) }, icon(ICONS.chevronRight)),
          h('button', { class: 'btn btn-primary btn-fire', disabled: !selectedEdge, onclick: fire }, 'Tirer'),
        ),
      ),
      h('button', { class: 'btn btn-secondary', onclick: () => ((tab = 'notes'), (tool = 'shapes'), (selectedPiece = null), render()) }, icon(ICONS.flag), 'Déclarer une pièce (au lieu de tirer)'),
      inventory(),
      h(
        'section',
        { class: 'history' },
        h('h3', null, 'Historique'),
        events.length === 0 ? h('p', { class: 'muted small' }, 'Aucun coup pour l’instant.') : h('ol', { class: 'history-list' }, ...events.map((e) => h('li', { class: 'mine' }, eventSummary(e)))),
      ),
    );
  }

  function shotSummary(e: Extract<PuzzleEvent, { kind: 'shot' }>): HTMLElement {
    const same = sameEdge(e.edge, e.exit);
    return h('span', { class: 'turn-desc' }, h('strong', null, edgeLabel(e.edge)), ' → ', same ? h('span', null, 'revient au départ') : h('span', null, 'ressort en ', h('strong', null, edgeLabel(e.exit))), ' · ', colorChips(e.colors));
  }

  function eventSummary(e: PuzzleEvent): HTMLElement {
    if (e.kind === 'shot') return shotSummary(e);
    const cat = game.puzzle.catalog;
    const shape = cat.shapes[e.claim.shape]?.name ?? e.claim.shape;
    return h(
      'span',
      { class: 'turn-desc' },
      'Déclare ',
      h('strong', null, `${shape} (${(COLORS[e.claim.color]?.name ?? e.claim.color).toLowerCase()}) en ${e.claim.cells.map(cellLabel).join(', ')}`),
      ' · ',
      e.ok ? h('span', { class: 'tag tag-ok' }, 'coulée') : h('span', { class: 'tag tag-bad' }, 'ratée, +1'),
    );
  }

  // ---------- vue : carnet ----------

  function notesTab(): HTMLElement {
    const cat = game.puzzle.catalog;
    const sunk = sunkPieces();
    const tools: { id: PuzzleTool; label: string; ic: string }[] = [
      { id: 'x', label: 'Croix', ic: ICONS.cross },
      { id: 'o', label: 'Vide', ic: ICONS.circle },
      { id: '?', label: 'Doute', ic: ICONS.question },
      { id: 'erase', label: 'Gomme', ic: ICONS.eraser },
      { id: 'shapes', label: 'Formes', ic: ICONS.shapes },
    ];
    const toolbar = h(
      'div',
      { class: 'toolbar', role: 'toolbar', 'aria-label': 'Outils du carnet' },
      ...tools.map((t) =>
        h('button', { class: `tool ${tool === t.id ? 'active' : ''}`, 'aria-pressed': tool === t.id ? 'true' : 'false', onclick: () => ((tool = t.id), (selectedPiece = null), render()) }, icon(t.ic), h('span', null, t.label)),
      ),
    );

    let boardEl: HTMLElement;
    if (tool === 'shapes') {
      boardEl = createPieceEditor({
        key: `puzzle-${date}`,
        catalog: cat,
        board: { gutter: 'labels', label: 'Carnet : formes supposées', marks: game.marks, edgeShades: shotShades(game.events) },
        placements: game.guesses.filter((g) => !game.sunk.has(g.pieceId)),
        fixed: sunk,
        editableStyle: 'guess',
        trayIds: cat.pieces.map((p) => p.id).filter((id) => !game.sunk.has(id)),
        trayTitle: 'Pièces à trouver',
        selectedId: selectedPiece,
        isValid: (ps) => {
          const seen = new Set<string>();
          for (const p of ps)
            for (const c of placementParts(p, cat)) {
              const k = cellKey(c);
              if (seen.has(k)) return false;
              seen.add(k);
            }
          return true;
        },
        onCommit: (ps) => setNotes(game.marks, ps),
        onSelect: (id) => {
          selectedPiece = id;
          render();
        },
        setDragging,
        extraActions: (id, placed) => {
          if (!placed) return [];
          const g = game.guesses.find((x) => x.pieceId === id);
          return g ? [h('button', { class: 'btn btn-primary btn-sm', onclick: () => void declare(g) }, icon(ICONS.flag), 'Déclarer')] : [];
        },
      });
    } else {
      const board = createBoard({ size: PUZZLE_GRID_SIZE,
        catalog: cat,
        gutter: 'labels',
        label: 'Carnet : touche une case pour la marquer',
        className: 'notes-board',
        pieces: [...sunk, ...guessPieces()],
        marks: game.marks,
        edgeShades: shotShades(game.events),
      });
      const covered = (g: Placement, erased: ReadonlySet<string>) => placementParts(g, cat).some((c) => erased.has(cellKey(c)));
      attachMarkDrag(board, {
        tool,
        marks: game.marks,
        piecesWithout: (erased) => [...sunk, ...guessPieces().filter((g) => !covered(g, erased))],
        setDragging,
        onCommit: (r) => setNotes(applyDrag(game.marks, r), r.erased.size ? game.guesses.filter((g) => !covered(g, r.erased)) : game.guesses),
      });
      board.svg.addEventListener('click', (e) => {
        const cell = board.rawCellAt(e.clientX, e.clientY);
        if (!cell || cell.r < 0 || cell.c < 0 || cell.r >= PUZZLE_GRID_SIZE || cell.c >= PUZZLE_GRID_SIZE) return;
        const k = cellKey(cell);
        const marks = { ...game.marks };
        if (tool === 'erase') {
          delete marks[k];
          setNotes(marks, game.guesses.filter((g) => !placementParts(g, cat).some((c) => cellKey(c) === k)));
        } else {
          const m = tool as PuzzleMark;
          if (marks[k] === m) delete marks[k];
          else marks[k] = m;
          setNotes(marks, game.guesses);
        }
      });
      boardEl = board.root;
    }

    return h(
      'div',
      { class: 'tab-content' },
      toolbar,
      tool === 'shapes'
        ? h('p', { class: 'muted small' }, `Pose une forme supposée, sélectionne-la puis « Déclarer ». Si c’est juste, la pièce est coulée. ${PENALTY}`)
        : h('p', { class: 'muted small' }, 'Touche une case pour la marquer, ou glisse pour en marquer plusieurs (appui long sur téléphone). Dans la marge : point = entrée de tes tirs, rond = sortie (en rouge : ton dernier tir).'),
      boardEl,
      inventory(),
      h(
        'button',
        {
          class: 'btn btn-ghost',
          onclick: async () => {
            if (await confirmBox('Effacer le carnet ?', 'Toutes tes marques et formes supposées seront effacées.', 'Effacer', true)) setNotes({}, []);
          },
        },
        icon(ICONS.trash),
        'Effacer ce carnet',
      ),
    );
  }

  // ---------- vue : résultat ----------

  /** « +32 XP » avec le détail ligne par ligne et la barre de niveau (une seule fois par date : calculé depuis les résultats enregistrés). */
  function xpBlock(): HTMLElement | null {
    try {
      const days = puzzleResults(loadPuzzleSave(store));
      const detail = puzzleDayXp(days, date);
      if (!detail) return null;
      const career = syncCareerFull(store);
      const info = levelInfo(totalXp(career.games, career.archive, days));
      return h(
        'section',
        { class: 'xp-gain', 'aria-label': `Expérience gagnée : ${detail.total} points` },
        h('strong', { class: 'xp-gain-total' }, `+${detail.total} XP`),
        h('ul', { class: 'xp-gain-lines' }, ...detail.lines.map((l, i) => h('li', { style: { '--i': String(i) } }, h('span', null, l.label), h('b', null, `+${l.xp}`)))),
        h(
          'div',
          { class: 'xp-gain-level' },
          h('span', { class: 'small' }, `Niveau ${info.level}`),
          h('div', { class: 'xp-gain-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(info.ratio * 100), 'aria-label': 'Progression du niveau' }, h('span', { style: { transform: `scaleX(${info.ratio})` } })),
        ),
      );
    } catch {
      return null;
    }
  }

  function resultView(): HTMLElement[] {
    const r = result!;
    const board = createBoard({ size: PUZZLE_GRID_SIZE,
      catalog: game.puzzle.catalog,
      gutter: 'labels',
      label: 'Solution du puzzle',
      pieces: game.puzzle.placements.map((p) => ({ ...p, style: 'normal' as const })),
    });
    return [
      topbar(`Puzzle du ${displayDate(date)}`, onBack),
      h(
        'main',
        { class: 'scroll' },
        h('div', { class: 'result-hero won' }, h('h1', null, 'Puzzle résolu'), h('p', null, `Les ${r.pieces} pièces sont coulées.`)),
        h(
          'dl',
          { class: 'stats' },
          h('div', null, h('dt', null, 'Score'), h('dd', null, String(r.score))),
          h('div', null, h('dt', null, 'Temps'), h('dd', null, formatTime(r.ms))),
          h('div', null, h('dt', null, 'Tirs'), h('dd', null, String(r.shots))),
          h('div', null, h('dt', null, 'Déclarations fausses'), h('dd', null, String(r.wrong))),
        ),
        h('p', { class: 'muted small center' }, 'Score = tirs + déclarations fausses. Plus c’est bas, mieux c’est.'),
        xpBlock(),
        counted ? statsLine() : h('p', { class: 'muted small center' }, 'Puzzle passé : sans effet sur la série ni sur le meilleur score.'),
        h('h3', null, 'La grille'),
        board.root,
        inventory(),
        h('button', { class: 'btn btn-ghost', onclick: () => ((view = 'past'), render()) }, icon(ICONS.book), 'Puzzles passés'),
        h('p', { class: 'muted small center' }, 'Un nouveau puzzle t’attend demain.'),
      ),
      h(
        'footer',
        { class: 'actionbar two' },
        h('button', { class: 'btn btn-secondary btn-lg', onclick: onBack }, icon(ICONS.home), 'Accueil'),
        h('button', { class: 'btn btn-primary btn-lg', onclick: () => void share() }, icon(ICONS.share), 'Partager'),
      ),
    ];
  }

  // ---------- vue : puzzles passés ----------

  function pastView(): HTMLElement[] {
    const save = loadPuzzleSave(store);
    const t = today();
    const rows = Array.from({ length: PAST_DAYS }, (_, i) => shiftDay(t, -(i + 1)));
    return [
      h(
        'header',
        { class: 'topbar game-top' },
        h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: () => ((view = 'play'), render()) }, icon(ICONS.chevronLeft)),
        h('div', { class: 'top-center' }, h('div', { class: 'turn' }, 'Puzzles passés')),
        h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' }),
      ),
      h(
        'main',
        { class: 'scroll' },
        h('p', { class: 'muted small' }, 'Rejoue un jour précédent : chaque date a sa grille, la même pour tout le monde. Cela ne change ni ta série ni ton meilleur score.'),
        date !== t ? h('button', { class: 'btn btn-secondary', onclick: () => load(t) && ((view = 'play'), render()) }, icon(ICONS.play), 'Revenir au puzzle du jour') : null,
        h(
          'ul',
          { class: 'pz-past' },
          ...rows.map((d) => {
            const rec = save.days[d];
            const status = rec?.result ? `Résolu : score ${rec.result.score}` : rec?.progress ? 'En cours' : 'À jouer';
            return h(
              'li',
              null,
              h(
                'button',
                { class: 'pz-past-btn', onclick: () => load(d) && ((view = 'play'), render()) },
                h('strong', null, displayDate(d)),
                h('span', { class: `tag ${rec?.result ? 'tag-ok' : 'tag-muted'}` }, status),
              ),
            );
          }),
        ),
      ),
    ];
  }

  load(date);
  render();
  return root;
}
