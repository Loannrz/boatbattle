/**
 * Mode test (bac à sable) : une partie locale contre 1 à 3 robots pour essayer les règles, les
 * sorts et les pièces spéciales. Rien n'est sauvegardé ni enregistré : les sessions n'ont pas de
 * stockage (donc ni sauvegarde en cours, ni historique, ni statistiques, ni puzzle, ni tutoriel).
 *
 * - Réserve de sorts : tous les sorts, 99 exemplaires chacun (la réserve est une simple liste
 *   d'identifiants : lancer un sort en retire un, le compteur passe de 99 à 98, etc.).
 * - Les robots tirent au hasard (ils ne lancent jamais de sort) ; ils peuvent « passer leur tour ».
 * - Annuler : on garde une photo de toutes les sessions au début de chacun de mes tours.
 */

import {
  GRID_SIZE,
  SPELL_IDS,
  catalogOf,
  placementCells,
  randomPlacement,
  sameEdge,
  validatePlacement,
  type Catalog,
  type Edge,
  type PieceSet,
  type Placement,
  type Side,
  type SpellConfig,
} from '../engine';
import { resolveMode, type GameModeId } from '../engine/modes';
import type { PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type PlayerState } from './session';
import { createLocalHub, type LocalHub } from './transport';

/** Nombre d'exemplaires de chaque sort au départ. */
export const SANDBOX_COUNT = 99;
export type RobotCount = 1 | 2 | 3;

/** Sorts activés pour tous, sans gain automatique (la réserve est déjà pleine). */
export function sandboxSpellConfig(): SpellConfig {
  return { enabled: true, everyTurns: 0, onSink: false, pool: [...SPELL_IDS] };
}

/** Réserve de départ : `count` exemplaires de chaque sort défini dans SPELLS. */
export function fullReserve(count = SANDBOX_COUNT): string[] {
  return SPELL_IDS.flatMap((id) => Array.from({ length: count }, () => id));
}

export function robotCountOf(x: unknown): RobotCount {
  return x === 2 || x === 3 ? x : 1;
}

export interface SandboxOptions {
  /** Prénom du joueur. */
  name: string;
  /** Jeu de pièces (celui des Réglages). */
  set: PieceSet;
  /** Mode demandé ; Standard s'il n'est pas compatible avec les robots. */
  mode: GameModeId;
  robots: RobotCount;
  /** Délai d'un tir de robot, en ms. */
  delayMs?: number;
}

interface Snapshot {
  len: number;
  states: string[];
}

export class Sandbox {
  sessions: PlayerSession[] = [];
  /** Les robots passent leur tour (sans tirer) : je rejoue tout de suite. */
  botsPass = false;
  /** Afficher la vraie grille des robots. */
  showGrid = true;
  /** Éditeur de pièces ouvert : à qui, et les pièces vivantes en cours de déplacement. */
  edit: { owner: PlayerIndex; draft: Placement[] } | null = null;
  private snaps: Snapshot[] = [];
  private hub: LocalHub | null = null;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  private offs: (() => void)[] = [];
  private running = false;

  constructor(public opts: SandboxOptions) {}

  get robots(): RobotCount {
    return this.opts.robots;
  }

  get playerCount(): number {
    return this.opts.robots + 1;
  }

  /** Mode réellement appliqué (Standard si le mode des Réglages ne va pas avec des robots). */
  get gameMode(): GameModeId {
    return resolveMode(this.opts.mode, 'bot', this.playerCount);
  }

  get me(): PlayerSession {
    return this.sessions[0];
  }

  /** Les robots : les sessions 1 à 3. */
  get bots(): PlayerSession[] {
    return this.sessions.slice(1);
  }

  nameOfSlot(i: number): string {
    return i === 0 ? this.opts.name || 'Moi' : this.opts.robots === 1 ? 'Robot' : `Robot ${i}`;
  }

  // ---------- création ----------

  /** Nouvelle partie : placements des robots au hasard, réserves pleines. `keep` : mon placement à garder s'il est valide. */
  newGame(keep?: Placement[]): void {
    this.stop();
    this.snaps = [];
    this.edit = null;
    const gameId = newGameId();
    const names = Array.from({ length: this.playerCount }, (_, i) => this.nameOfSlot(i));
    const mode = this.gameMode;
    this.sessions = names.map((name, i) => {
      const st = freshState('bot', i as PlayerIndex, name, gameId, this.opts.set, sandboxSpellConfig(), names, 0, mode);
      st.sandbox = true;
      st.spells = fullReserve();
      return new PlayerSession(st, null, '');
    });
    this.pendingKeep = keep && validatePlacement(keep, catalogOf(this.opts.set), { requireAll: true }).length === 0 ? keep : null;
  }

  private pendingKeep: Placement[] | null = null;

  /** Revient au début de mon dernier tour (avant mon dernier coup). Faux s'il n'y a rien à annuler. */
  undo(): boolean {
    const len = this.me.state.log.length;
    let idx = -1;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      if (this.snaps[i].len < len) {
        idx = i;
        break;
      }
    }
    if (idx < 0) return false;
    const snap = this.snaps[idx];
    this.stop();
    this.snaps.length = idx + 1;
    this.edit = null;
    this.sessions = snap.states.map((s) => new PlayerSession(JSON.parse(s) as PlayerState, null, ''));
    return true;
  }

  get canUndo(): boolean {
    const len = this.me.state.log.length;
    return this.snaps.some((s) => s.len < len);
  }

  // ---------- vie ----------

  /** Relie les sessions (hub en mémoire) et lance les robots. */
  start(): void {
    if (this.running || !this.sessions.length) return;
    this.running = true;
    this.hub = createLocalHub(this.sessions.length);
    this.sessions.forEach((s, i) => s.attach(this.hub!.ports[i]));
    this.sessions.forEach((s, i) => {
      this.offs.push(s.onChange(() => this.snapshot()));
      if (i > 0) this.offs.push(s.onChange(() => this.schedule(i)));
    });
    this.poke();
    if (this.pendingKeep) {
      this.me.setPlacement(this.pendingKeep);
      this.me.markReady();
      this.pendingKeep = null;
    }
  }

  stop(): void {
    this.running = false;
    for (const off of this.offs) off();
    this.offs = [];
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const s of this.sessions) s.detach();
    this.hub = null;
  }

  /** Réveille les robots (après un changement de réglage). */
  poke(): void {
    for (let i = 1; i < this.sessions.length; i++) this.schedule(i);
  }

  // ---------- robots ----------

  private schedule(i: number): void {
    if (!this.running || this.timers.has(i)) return;
    const bot = this.sessions[i];
    const need = bot.phase === 'setup' || (bot.isMyTurn && !bot.state.pending);
    if (!need) return;
    const delay = bot.phase === 'playing' ? (this.botsPass ? Math.min(250, this.opts.delayMs ?? 700) : (this.opts.delayMs ?? 700)) : 30;
    this.timers.set(
      i,
      setTimeout(() => {
        this.timers.delete(i);
        if (this.running) this.step(i);
      }, delay),
    );
  }

  private step(i: number): void {
    const bot = this.sessions[i];
    if (bot.phase === 'setup' && bot.catalog) {
      bot.setPlacement(randomPlacement(bot.catalog));
      bot.markReady();
      return;
    }
    if (!bot.isMyTurn || bot.state.pending) return;
    if (this.botsPass) {
      bot.sandboxPass();
      return;
    }
    if (bot.ammoOf() === 0) {
      bot.pass(); // Munitions limitées : plus de tirs
      return;
    }
    const targets = bot.aliveOpponents.filter((t) => bot.targetBlocked(t) === null);
    if (!targets.length) {
      bot.sandboxPass(); // rien à viser (Diversion sur un joueur éliminé…)
      return;
    }
    const target = targets[Math.floor(Math.random() * targets.length)];
    const done = bot.state.log.filter((e) => e.by === bot.state.me && e.target === target && e.action.kind === 'shot').map((e) => (e.action as { edge: Edge }).edge);
    const all: Edge[] = [];
    for (const side of ['top', 'bottom', 'left', 'right'] as Side[]) for (let k = 0; k < GRID_SIZE; k++) all.push({ side, index: k });
    const fresh = all.filter((e) => !done.some((d) => sameEdge(d, e)));
    const pool = fresh.length ? fresh : all;
    if (!bot.shoot(pool[Math.floor(Math.random() * pool.length)], target)) bot.sandboxPass();
  }

  // ---------- annulation ----------

  /** Photo de toutes les sessions quand elles sont au même point et que c'est à moi de jouer. */
  private snapshot(): void {
    const a = this.sessions[0];
    if (!a || a.phase !== 'playing' || !a.isMyTurn) return;
    const len = a.state.log.length;
    if (this.snaps.some((s) => s.len === len)) return;
    if (!this.sessions.every((s) => s.phase === 'playing' && s.state.log.length === len && !s.state.pending)) return;
    this.snaps.push({ len, states: this.sessions.map((s) => JSON.stringify(s.state)) });
  }

  // ---------- modifier des pièces en pleine partie ----------

  /** Pièces coulées (elles restent en place) et pièces à flot (les seules qui bougent) d'un joueur. */
  layoutOf(owner: PlayerIndex): { cat: Catalog; sunk: Placement[]; alive: Placement[] } {
    const s = this.sessions[owner];
    const sunkIds = s.mySunk;
    const placement = s.state.placement;
    return { cat: s.catalog!, sunk: placement.filter((p) => sunkIds.has(p.pieceId)), alive: placement.filter((p) => !sunkIds.has(p.pieceId)) };
  }

  /** Les règles de placement normales pour les pièces à flot, et jamais sur une pièce coulée. */
  validEdit(owner: PlayerIndex, alive: readonly Placement[]): boolean {
    const { cat, sunk } = this.layoutOf(owner);
    if (validatePlacement(alive, cat).length > 0) return false;
    const taken = new Set<string>();
    for (const p of sunk) for (const c of placementCells(p, cat)) taken.add(`${c.r},${c.c}`);
    return !alive.some((p) => placementCells(p, cat).some((c) => taken.has(`${c.r},${c.c}`)));
  }

  /** Ouvre l'éditeur pour ce joueur (moi ou un robot). */
  openEdit(owner: PlayerIndex): void {
    this.edit = { owner, draft: this.layoutOf(owner).alive.map((p) => ({ ...p })) };
  }

  /** Toutes les pièces à flot sont-elles posées et valides ? */
  canApplyEdit(): boolean {
    if (!this.edit) return false;
    const { alive } = this.layoutOf(this.edit.owner);
    return this.edit.draft.length === alive.length && this.validEdit(this.edit.owner, this.edit.draft);
  }

  /** Applique le nouveau placement (les pièces coulées ne bougent pas). */
  applyEdit(): boolean {
    if (!this.edit || !this.canApplyEdit()) return false;
    const { owner, draft } = this.edit;
    const moved = new Map(draft.map((p) => [p.pieceId, p]));
    const s = this.sessions[owner];
    const ok = s.sandboxSetPlacement(s.state.placement.map((p) => moved.get(p.pieceId) ?? p));
    if (ok) this.edit = null;
    return ok;
  }
}
