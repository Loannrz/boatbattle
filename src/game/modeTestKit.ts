/**
 * Aide aux tests des modes Blitz, Chasse aux points, Amiral et Équipes 2 contre 2.
 * Jamais importée par l'appli : seulement par les fichiers `*.test.ts` de ces modes.
 * Marche avec ou sans minuteurs simulés (fake timers) : `flush` avance l'horloge simulée si elle est active.
 */

import { vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, placementParts, randomPlacement, seededRandom, type GameModeId, type PieceSet, type Placement, type SpellConfig } from '../engine';
import type { PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type Mode, type SessionEvent } from './session';
import { createLocalHub, createLocalPair, type LocalHub } from './transport';

/** Laisse passer les messages en attente (et 1 ms d'horloge simulée par tour si elle est active). */
export const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1);
    else await new Promise((r) => setTimeout(r, 0));
  }
};

export const cat = catalogOf(CLASSIC_SET);
/** Sorts activés, sans gain automatique (les tests ajoutent ce qu'il faut). */
export const cfg: SpellConfig = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
export const noSpells: SpellConfig = { ...cfg, enabled: false };
export const names = ['Ana', 'Bo', 'Cy', 'Dee'];

export class MemStore implements KeyValueStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

export interface ModeGameOpts {
  spellCfg?: SpellConfig;
  limit?: number;
  /** Joueur qui commence (0 par défaut). */
  first?: number;
  stores?: (MemStore | null)[];
  set?: PieceSet;
  /** Avant « Prêt » : par exemple choisir un amiral. */
  beforeReady?: (s: PlayerSession, i: number) => void;
}

/** Partie en ligne à `n` joueurs (hub en mémoire), lancée, tout le monde prêt. Seul l'hôte connaît le mode. */
export async function modeGame(n: number, mode: GameModeId, opts: ModeGameOpts = {}) {
  const set = opts.set ?? CLASSIC_SET;
  const c = catalogOf(set);
  const hub: LocalHub = createLocalHub(n);
  const first = opts.first ?? 0;
  const rng = seededRandom(5);
  // Le tirage du premier joueur (hôte prêt, tous prêts, pas encore de premier joueur) donne `first` ; les autres tirages (sorts, amiral) restent aléatoires.
  const hostRandom = () => {
    const h = sessions[0];
    return h && h.state.ready && h.state.firstPlayer === null && h.othersReady ? (first + 0.5) / n : rng();
  };
  const store = (i: number) => opts.stores?.[i] ?? null;
  const sessions: PlayerSession[] = [];
  sessions.push(new PlayerSession(freshState('online', 0, names[0], newGameId(), set, opts.spellCfg ?? cfg, undefined, opts.limit ?? 0, mode), store(0), 'k0', hostRandom));
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), store(i), `k${i}`, seededRandom(100 + i)));
  const errors: string[][] = sessions.map(() => []);
  const events: SessionEvent[][] = sessions.map(() => []);
  sessions.forEach((s, i) => {
    s.onEvent((e) => {
      events[i].push(e);
      if (e.type === 'error') errors[i].push(e.message);
    });
    s.attach(hub.ports[i]);
  });
  await flush();
  const launched = sessions[0].launch();
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(c, { random: seededRandom(10 + i) }));
    opts.beforeReady?.(s, i);
    s.markReady();
  });
  await flush();
  for (const list of errors) list.length = 0; // la mise en place échange des messages croisés sans conséquence (comme spellTestKit)
  return { sessions, errors, events, hub, launched };
}

/** Partie à un seul téléphone (robot ou téléphone passé) : deux sessions reliées en direct. */
export async function pairGame(mode: Mode, gameMode: GameModeId, opts: { spellCfg?: SpellConfig; limit?: number; beforeReady?: (s: PlayerSession, i: number) => void } = {}) {
  const [ta, tb] = createLocalPair();
  const gid = newGameId();
  const two = ['Moi', mode === 'bot' ? 'Robot' : 'Léa'];
  const a = new PlayerSession(freshState(mode, 0, two[0], gid, CLASSIC_SET, opts.spellCfg ?? cfg, two, opts.limit ?? 0, gameMode), null, '', () => 0.1);
  const b = new PlayerSession(freshState(mode, 1, two[1], gid, CLASSIC_SET, opts.spellCfg ?? cfg, two, opts.limit ?? 0, gameMode), null, '', seededRandom(3));
  a.attach(ta);
  b.attach(tb);
  return { a, b };
}

/** Place au hasard et déclare prêt (avec un éventuel réglage avant « Prêt »). */
export function ready(s: PlayerSession, seed: number, before?: (s: PlayerSession) => void): boolean {
  s.setPlacement(s.randomMyPlacement(seededRandom(seed))); // sans les pièces retirées par un désavantage
  before?.(s);
  return s.markReady();
}

/** Déclaration juste de la pièce `pieceId` de `owner` (le test connaît toutes les grilles). */
export function claimOf(owner: PlayerSession, pieceId: string) {
  const c = owner.catalog ?? cat;
  const p: Placement = owner.state.placement.find((x) => x.pieceId === pieceId)!;
  const def = c.pieces.find((x) => x.id === pieceId)!;
  return { color: def.color, shape: def.shape, cells: placementParts(p, c) };
}

/** Première pièce à flot de `owner`, autre que celles de `except`. */
export function afloat(owner: PlayerSession, except: readonly string[] = []): string {
  const sunk = owner.mySunk;
  return owner.state.placement.find((x) => !sunk.has(x.pieceId) && !except.includes(x.pieceId))!.pieceId;
}

/** `by` déclare juste une pièce à flot de `owner` (par défaut la première). */
export function sink(by: PlayerSession, owner: PlayerSession, pieceId = afloat(owner)): boolean {
  return by.claim(claimOf(owner, pieceId), owner.state.me);
}

/** Session dont c'est le tour (et qui n'attend pas de réponse). */
export const current = (sessions: PlayerSession[]) => sessions.find((s) => s.isMyTurn && !s.state.pending) ?? null;

/** Tir sur le premier bord pas encore tiré par ce joueur sur cette cible. */
export function shootSomewhere(s: PlayerSession, target: PlayerIndex): boolean {
  const k = s.state.log.filter((e) => e.by === s.state.me && e.action.kind === 'shot').length;
  const sides = ['top', 'bottom', 'left', 'right'] as const;
  return s.shoot({ side: sides[Math.floor(k / s.gridSize) % 4], index: k % s.gridSize }, target);
}

/** Envoie un message brut à `s`, comme s'il venait de `from`. */
export const send = (s: PlayerSession, from: PlayerIndex, msg: unknown) => s.receive(JSON.stringify(msg), from);

/** Journal public identique chez tous ? */
export const sameLogs = (sessions: PlayerSession[]) => {
  const pub = (s: PlayerSession) => JSON.stringify(s.publicLogFor(3).map((t) => ({ ...t, action: t.action.kind === 'spell' ? { kind: 'spell' } : t.action, result: t.result.kind === 'spell' ? { kind: 'spell' } : t.result })));
  return sessions.every((s) => pub(s) === pub(sessions[0]));
};
