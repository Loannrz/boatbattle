/**
 * Historique des parties terminées (stocké sur ce téléphone) et revue coup par coup.
 *
 * - Chaque partie terminée est enregistrée UNE fois (clé : identifiant de la partie), même
 *   si l'écran de fin est réaffiché, si la page est rechargée ou si une revanche est lancée.
 * - On garde le journal public, le jeu de pièces (une seule copie par jeu), les noms, et ce
 *   que CE téléphone sait en privé : mon placement de départ, ses changements dus aux sorts
 *   (Renfort, Résurrection, Déménagement, Tempête, Pivot…), les trajets des tirs reçus.
 *   En mode un seul téléphone et contre le robot, les grilles de tous sont sur l'appareil :
 *   on garde aussi celles des autres.
 * - Format versionné ; un format inconnu est ignoré sans plantage ; toute lecture ou
 *   écriture est protégée (mémoire pleine, navigation privée).
 */

import { DEFAULT_GRID_SIZE, DEFAULT_SPELL_CONFIG, DEFAULT_MODE, eliminatedAt, gridSizeOf, isListedAt, isValidEdge, modeDef, parseMode, type Edge, type FogLevel, type GameModeId, type Placement, type PieceSet } from '../engine';
import { isPlayer, isValidPieceSet, isValidShotOutcome, isValidTurn, type PlayerIndex, type PublicTurn, type ShotOutcome } from './protocol';
import { PlayerSession, type KeyValueStore, type Mode, type PlayerState, type TurnEntry } from './session';
import { cleanHandicap, handicapError, isHandicapShape, type Handicap } from './handicap';

export const HISTORY_KEY = 'bb.hist';
export const DRAFT_PREFIX = 'bb.hd.';
export const HISTORY_VERSION = 1;
export const MAX_GAMES = 50;

/** Secret d'un tour (tir reçu) sous forme compacte : trajets aplatis [x, y, x, y…]. */
export interface HistSecret {
  p?: number[];
  ps?: number[][];
  s?: string;
  /** Pièce blindée dont le bouclier a été brisé à ce tour. */
  h?: string;
  /** Renvoi : résultat privé du tir renvoyé par mon sort sur la grille du tireur (TurnEntry.reflectIn). */
  rf?: ShotOutcome[];
  /** Miroir truqué : vraie sortie (`x`) du laser n° `i` de ce tour, dont la sortie annoncée était fausse. */
  w?: { i: number; x: Edge };
}

export interface HistSnap {
  /** Nombre de tours joués quand ce placement est apparu. */
  k: number;
  p: Placement[];
}

/** Ce que l'appareil sait en privé d'une grille. */
export interface HistView {
  init: Placement[];
  snaps: HistSnap[];
  rev: { n: number; id: string }[];
  sec: Record<string, HistSecret>;
  self: Record<string, string>;
}

export interface HistGame {
  id: string;
  /** Date de fin (ms). */
  t: number;
  mode: Mode;
  /** Ma place (en mode un seul téléphone : 0). */
  me: PlayerIndex;
  names: string[];
  first: PlayerIndex;
  win: PlayerIndex;
  /** Empreinte du jeu de pièces (voir `sets`). */
  set: string;
  log: PublicTurn[];
  /** Grilles connues de cet appareil, par place. */
  views: Record<string, HistView>;
  /** Mode de jeu (absent = Standard) et chrono par tour en secondes (absent = aucun). */
  gm?: GameModeId;
  tl?: number;
  /** Classement final tel que la session l'a calculé (le gagnant en premier). */
  rank?: PlayerIndex[];
  /** Le placement de départ est inconnu : on a gardé le placement final. */
  approx?: boolean;
  /** Revanche avec désavantage : joueur pénalisé et pièces retirées (absent = aucun). */
  hc?: Handicap;
}

export interface HistoryFile {
  v: typeof HISTORY_VERSION;
  /** Les plus récentes d'abord. */
  games: HistGame[];
  sets: Record<string, PieceSet>;
}

const emptyFile = (): HistoryFile => ({ v: HISTORY_VERSION, games: [], sets: {} });

// ---------- validation (lecture du stockage : tout est non fiable) ----------

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;

/** Pièce posée (coin haut-gauche dans une grille de `size` × `size`). */
function isPlacement(p: unknown, size: number): p is Placement {
  return isObj(p) && typeof p.pieceId === 'string' && p.pieceId.length <= 120 && isInt(p.r, 0, size - 1) && isInt(p.c, 0, size - 1) && isInt(p.rot, 0, 3);
}
const isPlacements = (a: unknown, size: number): a is Placement[] => Array.isArray(a) && a.length <= 60 && a.every((p) => isPlacement(p, size));
const isFlat = (a: unknown): a is number[] => Array.isArray(a) && a.length <= 2000 && a.length % 2 === 0 && a.every(isNum);

function isView(v: unknown, size: number): v is HistView {
  if (!isObj(v) || !isPlacements(v.init, size) || !Array.isArray(v.snaps) || v.snaps.length > 500) return false;
  if (!v.snaps.every((s) => isObj(s) && isInt(s.k, 0, 5000) && isPlacements(s.p, size))) return false;
  if (!Array.isArray(v.rev) || !v.rev.every((r) => isObj(r) && isInt(r.n, 0, 5000) && typeof r.id === 'string')) return false;
  if (!isObj(v.sec) || !Object.values(v.sec).every((s) => isObj(s) && (s.p === undefined || isFlat(s.p)) && (s.ps === undefined || (Array.isArray(s.ps) && s.ps.length <= 5 && s.ps.every(isFlat))) && (s.s === undefined || typeof s.s === 'string') && (s.h === undefined || typeof s.h === 'string') && (s.rf === undefined || (Array.isArray(s.rf) && s.rf.length <= 5 && s.rf.every((x) => isValidShotOutcome(x, size)))) && (s.w === undefined || (isObj(s.w) && isInt(s.w.i, 0, 4) && isValidEdge(s.w.x, size))))) return false;
  return isObj(v.self) && Object.values(v.self).every((x) => typeof x === 'string');
}

/**
 * Partie enregistrée bien formée. `size` : côté de la grille de son jeu de pièces (une partie
 * enregistrée avant le réglage de taille a un jeu sans `gridSize`, donc 10).
 */
export function isHistGame(g: unknown, size: number = DEFAULT_GRID_SIZE): g is HistGame {
  if (!isObj(g)) return false;
  if (typeof g.id !== 'string' || !g.id || g.id.length > 64 || !isNum(g.t)) return false;
  if (g.mode !== 'online' && g.mode !== 'local' && g.mode !== 'bot') return false;
  if (!isPlayer(g.me) || !isPlayer(g.first) || !isPlayer(g.win)) return false;
  if (!Array.isArray(g.names) || g.names.length < 2 || g.names.length > 4 || !g.names.every((n) => typeof n === 'string')) return false;
  if (g.me >= g.names.length || g.first >= g.names.length || g.win >= g.names.length) return false;
  if (g.gm !== undefined && parseMode(g.gm) === null) return false;
  if (g.tl !== undefined && !isInt(g.tl, 0, 3600)) return false;
  if (g.rank !== undefined && !(Array.isArray(g.rank) && g.rank.length === g.names.length && g.rank.every((i) => isPlayer(i) && i < (g.names as unknown[]).length) && new Set(g.rank).size === g.rank.length)) return false;
  if (typeof g.set !== 'string' || !Array.isArray(g.log) || g.log.length > 5000 || !g.log.every((e) => isValidTurn(e, size))) return false;
  if (g.hc !== undefined && !(isHandicapShape(g.hc) && g.hc.p < g.names.length)) return false;
  if (!isObj(g.views) || !g.views[String(g.me)]) return false;
  for (const [k, v] of Object.entries(g.views)) if (!(isInt(Number(k), 0, 3) && isView(v, size))) return false;
  return true;
}

/** Lit l'historique ; format inconnu, données abîmées ou stockage indisponible : historique vide. */
export function loadHistory(store: KeyValueStore): HistoryFile {
  try {
    const raw = store.getItem(HISTORY_KEY);
    if (!raw) return emptyFile();
    const f = JSON.parse(raw) as unknown;
    if (!isObj(f) || f.v !== HISTORY_VERSION || !Array.isArray(f.games) || !isObj(f.sets)) return emptyFile();
    const sets: Record<string, PieceSet> = {};
    const games: HistGame[] = [];
    for (const g of f.games) {
      // Le jeu d'abord : sa taille de grille sert à vérifier les positions de la partie.
      const key = isObj(g) && typeof g.set === 'string' ? g.set : null;
      const set = key !== null && Object.prototype.hasOwnProperty.call(f.sets, key) ? (f.sets as Record<string, unknown>)[key] : undefined;
      if (key === null || !set) continue;
      if (!sets[key] && !isValidPieceSet(set)) continue;
      if (!isHistGame(g, gridSizeOf(set as PieceSet)) || games.some((x) => x.id === g.id)) continue;
      if (g.hc !== undefined && handicapError(g.hc, set as PieceSet, g.names.length)) continue; // pièces retirées absentes de son jeu
      sets[key] = set as PieceSet;
      games.push(g);
    }
    games.sort((a, b) => b.t - a.t);
    return { v: HISTORY_VERSION, games, sets };
  } catch {
    return emptyFile();
  }
}

/** Écrit l'historique (au plus 50 parties) ; si le stockage est plein, retire les plus anciennes. */
export function saveHistory(store: KeyValueStore, file: HistoryFile): boolean {
  const games = file.games.slice(0, MAX_GAMES);
  for (let attempt = 0; attempt < 8; attempt++) {
    const used = new Set(games.map((g) => g.set));
    const sets: Record<string, PieceSet> = {};
    for (const h of used) if (file.sets[h]) sets[h] = file.sets[h];
    try {
      store.setItem(HISTORY_KEY, JSON.stringify({ v: HISTORY_VERSION, games, sets }));
      // setItem ignore parfois l'échec (stockage plein) : on vérifie
      if (store.getItem(HISTORY_KEY) !== null) return true;
    } catch {
      /* mémoire pleine : on retire la plus ancienne et on réessaie */
    }
    if (games.length <= 1) break;
    games.pop();
  }
  return false;
}

/** Ajoute une partie. `exists` : déjà enregistrée (rien n'est fait). */
export function addGame(store: KeyValueStore, game: HistGame, set: PieceSet): 'added' | 'exists' | 'failed' {
  const file = loadHistory(store);
  if (file.games.some((g) => g.id === game.id)) return 'exists';
  file.games.unshift(game);
  file.sets[game.set] = set;
  file.games.sort((a, b) => b.t - a.t);
  return saveHistory(store, file) ? 'added' : 'failed';
}

export function deleteGame(store: KeyValueStore, id: string): void {
  const file = loadHistory(store);
  file.games = file.games.filter((g) => g.id !== id);
  if (!saveHistory(store, file)) {
    try {
      store.removeItem(HISTORY_KEY);
    } catch {
      /* ignoré */
    }
  }
}

export function clearHistory(store: KeyValueStore): void {
  try {
    store.removeItem(HISTORY_KEY);
  } catch {
    /* ignoré */
  }
}

// ---------- enregistrement ----------

interface Draft {
  g: string;
  init: Placement[] | null;
  snaps: HistSnap[];
  /** Le suivi a commencé en cours de partie : le départ est approximatif. */
  late: boolean;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const round = (n: number) => Math.round(n * 100) / 100;
const flat = (pts: { x: number; y: number }[]) => pts.flatMap((p) => [round(p.x), round(p.y)]);
const unflat = (a: number[]) => Array.from({ length: Math.floor(a.length / 2) }, (_, i) => ({ x: a[2 * i], y: a[2 * i + 1] }));

function compactSecret(e: TurnEntry): HistSecret | null {
  const sec = e.secret;
  const out: HistSecret = {};
  if (sec?.path?.length) out.p = flat(sec.path);
  if (sec?.paths && sec.paths.length > 1) out.ps = sec.paths.map(flat);
  if (sec?.sunkId) out.s = sec.sunkId;
  if (sec?.shieldId) out.h = sec.shieldId;
  if (e.reflectIn) out.rf = e.reflectIn;
  if (sec?.warp) out.w = { i: sec.warp.i, x: sec.warp.exit };
  return out.p || out.ps || out.s || out.h || out.rf || out.w ? out : null;
}

export class HistoryRecorder {
  private done = new Set<string>();
  private watched = new WeakSet<PlayerSession>();

  constructor(
    private store: KeyValueStore,
    private now: () => number = Date.now,
  ) {}

  /**
   * Surveille une partie : un seul appareil = une session ; un seul téléphone (deux joueurs
   * ou robot) = les deux sessions, la première étant « moi ». Retourne la fonction qui arrête.
   */
  watch(sessions: PlayerSession[]): () => void {
    const main = sessions[0];
    if (!main || this.watched.has(main)) return () => {};
    this.watched.add(main);
    const offs = sessions.map((s) => s.onChange(() => this.sync(sessions)));
    this.sync(sessions);
    return () => {
      offs.forEach((f) => f());
      this.watched.delete(main);
    };
  }

  /** Suit les changements de placement, et enregistre la partie quand elle est terminée. */
  sync(sessions: PlayerSession[]): HistGame | null {
    try {
      const main = sessions[0];
      if (!main || this.done.has(main.state.gameId)) return null;
      for (const s of sessions) this.track(s);
      return main.winner === null ? null : this.record(sessions);
    } catch {
      return null; // l'historique ne doit jamais gêner la partie
    }
  }

  private draftKey = (me: PlayerIndex) => `${DRAFT_PREFIX}${me}`;

  private readDraft(me: PlayerIndex, gameId: string): Draft {
    try {
      const raw = this.store.getItem(this.draftKey(me));
      const d = raw ? (JSON.parse(raw) as Draft) : null;
      if (d && d.g === gameId && Array.isArray(d.snaps) && (d.init === null || Array.isArray(d.init))) return d;
    } catch {
      /* brouillon abîmé : on repart de zéro */
    }
    return { g: gameId, init: null, snaps: [], late: false };
  }

  /** Mémorise mon placement de départ et chacun de ses changements (sorts). */
  private track(s: PlayerSession): Draft | null {
    const st = s.state;
    if (!st.gameId || !st.launched || !st.ready || st.firstPlayer === null || st.placement.length === 0) return null;
    const d = this.readDraft(st.me, st.gameId);
    const before = JSON.stringify(d);
    if (!d.init) {
      d.init = st.placement;
      d.late = st.log.length > 0;
    } else {
      const last = d.snaps.length ? d.snaps[d.snaps.length - 1].p : d.init;
      if (!sameJson(last, st.placement)) d.snaps.push({ k: st.log.length, p: st.placement });
    }
    if (JSON.stringify(d) !== before) {
      try {
        this.store.setItem(this.draftKey(st.me), JSON.stringify(d));
      } catch {
        /* ignoré */
      }
    }
    return d;
  }

  /** Enregistre la partie terminée (une seule fois). Retourne la partie, ou null si elle n'est pas finie. */
  record(sessions: PlayerSession[]): HistGame | null {
    const main = sessions[0];
    if (!main) return null;
    const game = this.build(sessions);
    if (!game) return null;
    if (!this.done.has(game.id)) {
      const file = loadHistory(this.store);
      if (!file.games.some((g) => g.id === game.id)) {
        const set = main.state.pieceSet;
        if (set) addGame(this.store, game, set);
      }
      this.done.add(game.id);
    }
    return game;
  }

  build(sessions: PlayerSession[]): HistGame | null {
    const main = sessions[0];
    const st = main.state;
    const win = main.winner;
    if (win === null || st.firstPlayer === null || !st.pieceSet || !st.gameId) return null;
    const views: Record<string, HistView> = {};
    let approx = false;
    for (const s of sessions) {
      const d = this.track(s) ?? this.readDraft(s.state.me, s.state.gameId);
      const init = d.init ?? s.state.placement;
      if (d.init === null || d.late) approx = true;
      const sec: Record<string, HistSecret> = {};
      for (const e of s.state.log) {
        const c = compactSecret(e);
        if (c) sec[String(e.n)] = c;
      }
      views[String(s.state.me)] = { init, snaps: d.snaps, rev: s.state.revives.map((r) => ({ n: r.n, id: r.id })), sec, self: { ...s.state.selfLog } };
    }
    const n = main.playerCount;
    return {
      id: st.gameId,
      t: this.now(),
      mode: st.mode,
      me: st.me,
      names: Array.from({ length: n }, (_, i) => main.nameOf(i as PlayerIndex)),
      first: st.firstPlayer,
      win,
      set: main.mySetHash!,
      log: st.log.map((e) => ({ n: e.n, by: e.by, target: e.target, action: e.action, result: e.result })),
      gm: st.gameMode && st.gameMode !== DEFAULT_MODE ? st.gameMode : undefined,
      tl: main.turnLimit ? main.turnLimit : undefined, // chrono réellement appliqué (Blitz : le sien)
      rank: main.ranking,
      hc: st.handicap ? cleanHandicap(st.handicap) : undefined,
      views,
      approx: approx || undefined,
    };
  }
}

// ---------- relecture ----------

/** Mon placement après `k` tours. */
export function placementAt(view: HistView, k: number): Placement[] {
  let cur = view.init;
  for (const s of view.snaps) if (s.k <= k) cur = s.p;
  return cur;
}

/**
 * Brouillard actif dans cette partie enregistrée ? Seulement en ligne : le téléphone passé et le
 * robot n'ont jamais de Brouillard (rien à cacher), même si le réglage disait autrement.
 */
export function fogActive(game: HistGame): boolean {
  return game.mode === 'online' && parseMode(game.gm) === 'fog';
}

/**
 * Brouillard en revue : même filtre qu'en partie, vu de ma place (`game.me`). Renvoie les tours à
 * lister, avec leur niveau (full, elim ; aucun coup des autres, même sur ma grille).
 * `session` est une relecture complète (replaySession(game, set, game.me, log.length)) : son mode de jeu
 * tient déjà compte de fogActive.
 */
export function reviewTurns(session: PlayerSession): { e: TurnEntry; level: FogLevel }[] {
  const out: { e: TurnEntry; level: FogLevel }[] = [];
  for (const e of session.state.log) {
    const level = session.fogOf(e);
    if (isListedAt(session.gameMode, level)) out.push({ e, level });
  }
  return out;
}

/** Ce tir touche-t-il la grille de `owner` d'une façon que je connaissais (marges de la revue) ? En Brouillard : seulement mes tirs. */
export function shotKnown(game: HistGame, e: Pick<PublicTurn, 'by' | 'target'>): boolean {
  return !fogActive(game) || e.by === game.me;
}

/** Placement final d'un joueur dont la grille est connue (null sinon). */
export function hasView(game: HistGame, owner: PlayerIndex): boolean {
  return !!game.views[String(owner)];
}

/**
 * Session « de relecture » : l'état de la partie vu par `viewer` après `k` tours, avec son
 * placement d'alors. Sert à réutiliser telles quelles les méthodes de la session (joueurs
 * en jeu, pièces coulées, catalogue avec Renforts) sans connexion ni sauvegarde.
 */
export function replaySession(game: HistGame, set: PieceSet, viewer: PlayerIndex, k: number): PlayerSession {
  const view = game.views[String(viewer)];
  const log: TurnEntry[] = game.log.slice(0, k).map((t) => {
    const c = view.sec[String(t.n)];
    return c ? { ...t, secret: { hits: [], path: c.p ? unflat(c.p) : [], paths: c.ps ? c.ps.map(unflat) : c.p ? [unflat(c.p)] : undefined, sunkId: c.s, shieldId: c.h, ...(c.w ? { warp: { i: c.w.i, exit: c.w.x } } : {}) }, ...(c.rf ? { reflectIn: c.rf } : {}) } : { ...t };
  });
  const state: PlayerState = {
    v: 3,
    gameId: game.id,
    mode: 'local', // pas de réseau : tout le monde est « joignable »
    me: viewer,
    myName: game.names[viewer],
    players: game.names.map((name) => ({ name, ready: true, setHash: null, refused: false })),
    launched: true,
    pieceSet: set,
    proposedSet: null,
    refusedHash: null,
    myNewGameId: null,
    placement: placementAt(view, k),
    ready: true,
    firstPlayer: game.first,
    log,
    pending: null,
    notes: {},
    spellCfg: DEFAULT_SPELL_CONFIG,
    gameMode: parseMode(game.gm) === 'fog' && !fogActive(game) ? DEFAULT_MODE : (parseMode(game.gm) ?? DEFAULT_MODE), // pas de Brouillard hors ligne
    turnLimit: game.tl ?? 0,
    clock: null,
    spells: [],
    silenced: false,
    fx: { fog: false, decoy: false },
    revives: view.rev.filter((r) => r.n < k),
    selfLog: view.self,
    ...(game.hc ? { handicap: game.hc } : {}),
  };
  return new PlayerSession(state);
}

/** Classement final : le gagnant d'abord (celui que la session a calculé ; à défaut, ordre d'élimination). */
export function finalRanking(game: HistGame): PlayerIndex[] {
  if (game.rank) return game.rank;
  const all = game.names.map((_, i) => i as PlayerIndex);
  const key = (i: PlayerIndex) => eliminatedAt(game.log, i) ?? Infinity;
  return all.sort((a, b) => key(b) - key(a) || a - b);
}

export function modeLabel(game: HistGame): string {
  const where = game.mode === 'bot' ? 'Contre le robot' : game.mode === 'local' ? 'Un seul téléphone' : `${game.names.length} joueurs`;
  const gm = game.gm && game.gm !== DEFAULT_MODE ? modeDef(game.gm).name : null;
  const base = gm ? `${where} · ${gm}` : where;
  return game.hc ? `${base} · ${handicapLabel(game)}` : base;
}

/** Revanche avec désavantage : « désavantage : Léa, 2 pièces de moins » (« toi » si c'était moi, hors téléphone passé). */
export function handicapLabel(game: HistGame): string {
  const hc = game.hc;
  if (!hc) return '';
  const who = hc.p === game.me && game.mode !== 'local' ? 'toi' : game.names[hc.p] || `Joueur ${hc.p + 1}`;
  return `désavantage : ${who}, ${hc.ids.length} pièce${hc.ids.length > 1 ? 's' : ''} de moins`;
}
