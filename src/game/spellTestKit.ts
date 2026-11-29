/**
 * Aide aux tests des sorts Miroirs, Ricochets, Laser perçant, Télémètre, Miroir truqué et Écho.
 * Jamais importée par l'appli : seulement par les fichiers `*.test.ts` de ces sorts.
 */

import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_GRID_SIZE, DEFAULT_SPELL_CONFIG, buildGrid, catalogOf, placementParts, randomPlacement, seededRandom, type Edge, type GameModeId, type PieceSet, type Side, type SpellConfig } from '../engine';
import type { PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';
import { createLocalHub, createLocalPair } from './transport';

export const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};

export const cat = catalogOf(CLASSIC_SET);
export const cfg: SpellConfig = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
export const names = ['Ana', 'Bo', 'Cy', 'Dee'];
export const nm = (i: number) => names[i];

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

export interface GameOpts {
  mode?: GameModeId;
  stores?: (MemStore | null)[];
  spellCfg?: SpellConfig;
  set?: PieceSet;
  limit?: number;
}

/** Partie en ligne à `n` joueurs (hub en mémoire) ; le joueur 0 commence. Aucun sort en réserve au départ. */
export async function game(n: number, opts: GameOpts = {}) {
  const set = opts.set ?? CLASSIC_SET;
  const c = catalogOf(set);
  const hub = createLocalHub(n);
  const rng = seededRandom(5);
  let used = false;
  const hostRandom = () => (used ? rng() : ((used = true), 0.5 / n));
  const store = (i: number) => opts.stores?.[i] ?? null;
  const sessions: PlayerSession[] = [new PlayerSession(freshState('online', 0, names[0], newGameId(), set, opts.spellCfg ?? cfg, undefined, opts.limit ?? 0, opts.mode ?? 'standard'), store(0), 'k0', hostRandom)];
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
  sessions[0].launch();
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(c, { random: seededRandom(10 + i) }));
    s.markReady();
  });
  await flush();
  for (const list of [...errors, ...events]) list.length = 0;
  return { sessions, errors, events, hub };
}

/** Partie contre le robot (un seul téléphone : deux sessions reliées en direct). Le joueur 0 commence. */
export async function botGame(mode: 'bot' | 'local' = 'bot') {
  const [ta, tb] = createLocalPair();
  const gid = newGameId();
  const a = new PlayerSession(freshState(mode, 0, 'Moi', gid, CLASSIC_SET, cfg, ['Moi', 'Robot']), null, '', () => 0.1);
  const b = new PlayerSession(freshState(mode, 1, 'Robot', gid, CLASSIC_SET, cfg, ['Moi', 'Robot']), null, '', seededRandom(3));
  a.attach(ta);
  b.attach(tb);
  a.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
  b.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
  a.markReady();
  b.markReady();
  await flush();
  return { a, b };
}

export const ALL_EDGES: Edge[] = (['top', 'bottom', 'left', 'right'] as Side[]).flatMap((side) => Array.from({ length: DEFAULT_GRID_SIZE }, (_, index) => ({ side, index })));

/** Vraie grille d'une session (sans pièce coulée, sans Brume). */
export const gridOf = (s: PlayerSession) => buildGrid(s.state.placement, s.catalog ?? cat);

/** Couleur d'une pièce du jeu de la partie. */
export const colorOf = (s: PlayerSession, pieceId: string) => (s.catalog ?? cat).pieces.find((p) => p.id === pieceId)!.color;

/** Déclaration juste de la pièce `pieceId` de `s` (à sa position actuelle). */
export function claimOf(s: PlayerSession, pieceId: string) {
  const c = s.catalog ?? cat;
  const p = s.state.placement.find((x) => x.pieceId === pieceId)!;
  const def = c.pieces.find((x) => x.id === pieceId)!;
  return { color: def.color, shape: def.shape, cells: placementParts(p, c) };
}

/** Joue jusqu'à la fin : chacun à son tour déclare juste la première pièce à flot du premier adversaire en jeu. */
export async function playToEnd(sessions: PlayerSession[]) {
  for (let guard = 0; sessions[0].winner === null && guard < 500; guard++) {
    const cur = sessions.find((s) => s.isMyTurn && !s.state.pending);
    if (!cur) {
      await flush(8);
      continue;
    }
    const target = sessions[cur.aliveOpponents[0]];
    const sunk = target.mySunk;
    const p = target.state.placement.find((x) => !sunk.has(x.pieceId))!;
    cur.claim(claimOf(target, p.pieceId), target.state.me);
    await flush(8);
  }
}

/** Envoie un message brut à `s`, comme s'il venait de `from`. */
export const send = (s: PlayerSession, from: PlayerIndex, msg: unknown) => s.receive(JSON.stringify(msg), from);
