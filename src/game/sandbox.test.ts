/**
 * Mode test : réserve complète (99 de chaque sort), déplacement des pièces en pleine partie,
 * robot qui passe son tour, annulation, plusieurs robots, et isolation (rien n'est écrit dans le stockage).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { SPELLS, SPELL_IDS, catalogOf, placementParts, randomPlacement, type Edge } from '../engine';
import { SANDBOX_COUNT, Sandbox, fullReserve, sandboxSpellConfig, type RobotCount } from './sandbox';
import type { PlayerSession } from './session';

const flush = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const count = (s: PlayerSession, id: string) => s.state.spells.filter((x) => x === id).length;
const edge = (k: number): Edge => ({ side: 'top', index: k % 10 });

const live: Sandbox[] = [];
afterEach(() => {
  for (const sb of live.splice(0)) sb.stop();
});

/** Partie prête : placements faits, c'est à moi de jouer (ou au robot si `waitMe` est faux). */
async function ready(robots: RobotCount = 1, delayMs = 0, waitMe = true): Promise<Sandbox> {
  const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'standard', robots, delayMs });
  live.push(sb);
  sb.newGame();
  sb.start();
  sb.me.setPlacement(randomPlacement(cat));
  sb.me.markReady();
  await flush();
  if (waitMe) await untilMine(sb);
  return sb;
}

async function untilMine(sb: Sandbox): Promise<void> {
  const mine = () => sb.me.isMyTurn && !sb.me.state.pending;
  for (let i = 0; i < 200 && !mine(); i++) await flush(3);
  expect(mine()).toBe(true);
  await flush(5); // les autres sessions finissent de recevoir le tour
}

describe('mode test : réserve de sorts', () => {
  it('tous les sorts de SPELLS, 99 de chaque, quels que soient les réglages', async () => {
    const sb = await ready();
    expect(SANDBOX_COUNT).toBe(99);
    expect(sandboxSpellConfig().enabled).toBe(true);
    for (const id of SPELL_IDS) expect(count(sb.me, id)).toBe(99);
    expect(sb.me.state.spells.length).toBe(SPELLS.length * 99);
    expect(fullReserve().length).toBe(SPELLS.length * 99);
    expect(sb.me.state.sandbox).toBe(true);
  });

  it('un sort lancé passe de 99 à 98 et reste lançable', async () => {
    const sb = await ready();
    expect(sb.me.spellBlocked('fog')).toBeNull();
    expect(sb.me.cast('fog')).toBe(true);
    expect(count(sb.me, 'fog')).toBe(98);
    await untilMine(sb);
    expect(sb.me.spellBlocked('fog')).toBeNull();
    expect(sb.me.cast('fog')).toBe(true);
    expect(count(sb.me, 'fog')).toBe(97);
    expect(count(sb.me, 'decoy')).toBe(99);
  });

  it('à 2 joueurs, les sorts réservés à 3 ou plus restent bloqués avec la raison', async () => {
    const sb = await ready(1);
    const multi = SPELLS.filter((d) => (d.minPlayers ?? 2) > 2);
    expect(multi.length).toBeGreaterThan(0);
    for (const d of multi) {
      expect(count(sb.me, d.id)).toBe(99);
      expect(sb.me.spellBlocked(d.id)).toMatch(/au moins 3 joueurs/);
      expect(sb.me.cast(d.id)).toBe(false);
    }
  });
});

describe('mode test : robot qui passe son tour', () => {
  it('le robot ne tire pas et je rejoue tout de suite', async () => {
    const sb = await ready(1);
    const botShots = () => sb.me.state.log.filter((e) => e.by === 1 && e.action.kind === 'shot').length;
    const already = botShots(); // le robot a pu tirer en premier, avant l'interrupteur
    sb.botsPass = true;
    sb.poke();
    for (let k = 0; k < 3; k++) {
      const before = sb.me.state.log.length;
      expect(sb.me.shoot(edge(k))).toBe(true);
      await untilMine(sb);
      expect(sb.me.state.log.length).toBe(before + 2);
      const [mine, theirs] = sb.me.state.log.slice(-2);
      expect(mine.action.kind).toBe('shot');
      expect(theirs.by).toBe(1);
      expect(theirs.action.kind).toBe('pass');
    }
    expect(botShots()).toBe(already);
  });

  it('sans l\'interrupteur, le robot tire', async () => {
    const sb = await ready(1);
    expect(sb.me.shoot(edge(0))).toBe(true);
    await untilMine(sb);
    const last = sb.me.state.log[sb.me.state.log.length - 1];
    expect(last.by).toBe(1);
    expect(last.action.kind).toBe('shot');
  });
});

describe('mode test : modifier les pièces en pleine partie', () => {
  /** Fait couler une de mes pièces par le robot (le test connaît les deux grilles). */
  async function sinkOne(sb: Sandbox): Promise<string> {
    const bot = sb.bots[0];
    for (let i = 0; i < 200 && !(bot.isMyTurn && !bot.state.pending); i++) {
      if (sb.me.isMyTurn && !sb.me.state.pending) sb.me.shoot(edge(i));
      await flush(3);
    }
    expect(bot.isMyTurn).toBe(true);
    const p = sb.me.state.placement[0];
    const def = cat.pieces.find((d) => d.id === p.pieceId)!;
    expect(bot.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) }, 0)).toBe(true);
    await flush();
    expect(sb.me.mySunk.has(p.pieceId)).toBe(true);
    return p.pieceId;
  }

  it('les pièces à flot bougent selon les règles, les coulées restent en place', async () => {
    const sb = await ready(1, 1_000_000); // le robot ne joue pas tout seul : le test le pilote
    const sunkId = await sinkOne(sb);
    const before = sb.me.state.placement.find((p) => p.pieceId === sunkId)!;
    const { alive, sunk } = sb.layoutOf(0);
    expect(sunk.map((p) => p.pieceId)).toEqual([sunkId]);
    expect(alive.length).toBe(cat.pieces.length - 1);

    sb.openEdit(0);
    const piece = sb.edit!.draft[0];
    // une position libre et valide pour cette pièce (autre que l'actuelle)
    let moved = null as null | typeof piece;
    for (let r = -1; r < 10 && !moved; r++)
      for (let c = -1; c < 10 && !moved; c++)
        for (const rot of [0, 1, 2, 3] as const) {
          const cand = { ...piece, r, c, rot };
          if ((r !== piece.r || c !== piece.c || rot !== piece.rot) && sb.validEdit(0, [...sb.edit!.draft.filter((p) => p.pieceId !== piece.pieceId), cand])) {
            moved = cand;
            break;
          }
        }
    expect(moved).not.toBeNull();
    sb.edit!.draft = [...sb.edit!.draft.filter((p) => p.pieceId !== piece.pieceId), moved!];
    expect(sb.canApplyEdit()).toBe(true);
    expect(sb.applyEdit()).toBe(true);
    expect(sb.me.state.placement.find((p) => p.pieceId === piece.pieceId)).toEqual(moved);
    expect(sb.me.state.placement.find((p) => p.pieceId === sunkId)).toEqual(before);
    expect(sb.me.mySunk.has(sunkId)).toBe(true);
    expect(sb.me.state.placement.length).toBe(cat.pieces.length);
  });

  it('refuse une superposition, une pièce sur une coulée et un jeu incomplet', async () => {
    const sb = await ready(1, 1_000_000);
    const sunkId = await sinkOne(sb);
    const { alive, sunk } = sb.layoutOf(0);
    const [a, b] = alive;
    // sur la case d'une autre pièce à flot
    const onOther = { ...a, r: b.r, c: b.c, rot: b.rot };
    expect(sb.validEdit(0, [onOther, ...alive.slice(1)])).toBe(false);
    // sur une pièce coulée
    const onSunk = { ...a, r: sunk[0].r, c: sunk[0].c, rot: sunk[0].rot };
    expect(sb.validEdit(0, [onSunk, ...alive.slice(1)])).toBe(false);
    // la pièce coulée ne fait pas partie du brouillon
    sb.openEdit(0);
    expect(sb.edit!.draft.some((p) => p.pieceId === sunkId)).toBe(false);
    // une pièce retirée : impossible de valider
    sb.edit!.draft = sb.edit!.draft.slice(1);
    expect(sb.canApplyEdit()).toBe(false);
    expect(sb.applyEdit()).toBe(false);
  });

  it('on peut aussi déplacer les pièces du robot', async () => {
    const sb = await ready(1, 1_000_000);
    const bot = sb.bots[0];
    sb.openEdit(1);
    const piece = sb.edit!.draft[0];
    const others = sb.edit!.draft.slice(1);
    let found = null as null | typeof piece;
    for (let r = 0; r < 10 && !found; r++)
      for (let c = 0; c < 10 && !found; c++) {
        const cand = { ...piece, r, c };
        if ((r !== piece.r || c !== piece.c) && sb.validEdit(1, [cand, ...others])) found = cand;
      }
    expect(found).not.toBeNull();
    sb.edit!.draft = [found!, ...others];
    expect(sb.applyEdit()).toBe(true);
    expect(bot.state.placement.find((p) => p.pieceId === piece.pieceId)).toEqual(found);
  });
});

describe('mode test : annuler, recommencer, plusieurs robots', () => {
  it('annuler le dernier coup revient au début de mon tour', async () => {
    const sb = await ready(1);
    expect(sb.canUndo).toBe(false);
    expect(sb.me.shoot(edge(1))).toBe(true);
    await untilMine(sb);
    expect(sb.me.state.log.length).toBe(sb.me.state.log[0].by === 0 ? 2 : 3);
    expect(sb.canUndo).toBe(true);
    const len = sb.me.state.log.length;
    sb.stop();
    expect(sb.undo()).toBe(true);
    sb.start();
    await flush();
    expect(sb.me.state.log.length).toBeLessThan(len);
    expect(sb.me.phase).toBe('playing');
    // la partie continue après l'annulation
    await untilMine(sb);
    const n = sb.me.state.log.length;
    expect(sb.me.shoot(edge(2))).toBe(true);
    await untilMine(sb);
    expect(sb.me.state.log.length).toBeGreaterThan(n);
    expect(sb.me.state.log.length).toBe(sb.bots[0].state.log.length);
  });

  it('recommencer : nouveau placement du robot, réserve à 99, mon placement gardé', async () => {
    const sb = await ready(1);
    sb.me.cast('fog');
    const mine = sb.me.state.placement;
    const oldBot = JSON.stringify(sb.bots[0].state.placement);
    sb.newGame(mine);
    sb.start();
    await flush(60);
    expect(count(sb.me, 'fog')).toBe(99);
    expect(sb.me.state.log.length).toBeLessThanOrEqual(1); // le robot a pu ouvrir la nouvelle partie
    expect(sb.me.state.log.every((e) => e.by === 1)).toBe(true);
    expect(sb.me.state.placement).toEqual(mine);
    expect(sb.me.state.ready).toBe(true);
    expect(sb.bots[0].state.ready).toBe(true);
    expect(JSON.stringify(sb.bots[0].state.placement)).not.toBe(oldBot);
  });

  it('2 robots : partie à 3 joueurs, les sorts d\'ordre des tours sont lançables, les robots jouent', async () => {
    const sb = await ready(2);
    expect(sb.playerCount).toBe(3);
    expect(sb.me.playerCount).toBe(3);
    expect(sb.me.spellBlocked('skip')).toBeNull();
    for (let k = 0; k < 4; k++) {
      expect(sb.me.shoot(edge(k), (1 + (k % 2)) as 1 | 2)).toBe(true);
      await untilMine(sb);
    }
    const shooters = new Set(sb.me.state.log.map((e) => e.by));
    expect(shooters.has(1) && shooters.has(2)).toBe(true);
    expect(sb.me.cast('skip')).toBe(true);
    expect(count(sb.me, 'skip')).toBe(98);
  });

  it('3 robots : 4 joueurs, le robot passe son tour partout', async () => {
    const sb = await ready(3);
    expect(sb.me.playerCount).toBe(4);
    sb.botsPass = true;
    sb.poke();
    const before = sb.me.state.log.length;
    expect(sb.me.shoot(edge(0), 2)).toBe(true);
    await untilMine(sb);
    expect(sb.me.state.log.length).toBe(before + 4);
    expect(sb.me.state.log.slice(-3).every((e) => e.action.kind === 'pass')).toBe(true);
  });
});

describe('mode test : isolation', () => {
  it('aucune écriture dans le stockage, la sauvegarde normale est intacte', async () => {
    const writes: string[] = [];
    const saved = new Map<string, string>([
      ['bb.current', 'online'],
      ['bb.online', '{"v":3}'],
      ['bb.hist', '{"v":1,"games":[]}'],
    ]);
    const fake = {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes.push(k);
        saved.set(k, v);
      },
      removeItem: (k: string) => {
        writes.push(k);
        saved.delete(k);
      },
    };
    const g = globalThis as { localStorage?: unknown };
    const prev = g.localStorage;
    g.localStorage = fake;
    try {
      const sb = await ready(1);
      for (let k = 0; k < 3; k++) {
        sb.me.shoot(edge(k));
        await untilMine(sb);
      }
      sb.me.cast('fog');
      await untilMine(sb);
      sb.newGame();
      sb.start();
      await flush();
    } finally {
      g.localStorage = prev;
    }
    expect(writes).toEqual([]);
    expect(saved.get('bb.current')).toBe('online');
    expect(saved.get('bb.online')).toBe('{"v":3}');
    expect(saved.get('bb.hist')).toBe('{"v":1,"games":[]}');
  });

  it('les sessions du mode test n\'ont ni clé de sauvegarde ni chrono', async () => {
    const sb = await ready(1);
    for (const s of sb.sessions) {
      expect((s as unknown as { store: unknown }).store).toBeNull();
      expect((s as unknown as { storeKey: string }).storeKey).toBe('');
      expect(s.state.turnLimit ?? 0).toBe(0);
    }
  });

  it('le mode de jeu incompatible avec les robots devient Standard', () => {
    const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'fog', robots: 1 });
    expect(sb.gameMode).toBe('standard');
    const rain = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'rain', robots: 1 });
    expect(rain.gameMode).toBe('rain');
  });
});
