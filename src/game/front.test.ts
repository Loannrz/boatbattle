/** Tir de face : sort qui ne prend pas le tour, tir de face résolu par le défenseur, protocole, interactions. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { COLOR_IDS } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, DEFAULT_GRID_SIZE, ammoLeft, buildGrid, catalogOf, randomPlacement, seededRandom, traceFront, type Edge, type Side } from '../engine';
import { frontShotText } from '../ui/spellText';
import { isValidAction, isValidResult, isValidTurn, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type SessionEvent } from './session';
import { createLocalHub } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

afterEach(() => vi.useRealTimers());

async function game(n: number, opts: { limit?: number; mode?: 'ammo' } = {}) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const rng = seededRandom(5);
  let used = false;
  const hostRandom = () => (used ? rng() : ((used = true), 0.5 / n)); // le joueur 0 commence
  const sessions: PlayerSession[] = [new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg, undefined, opts.limit ?? 0, opts.mode ?? 'standard'), null, '', hostRandom)];
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  const errors: string[][] = sessions.map(() => []);
  sessions.forEach((s, i) => {
    s.onEvent((e: SessionEvent) => e.type === 'error' && errors[i].push(e.message));
    s.attach(hub.ports[i]);
  });
  await flush();
  sessions[0].launch();
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(cat, { random: seededRandom(10 + i) }));
    s.markReady();
  });
  await flush();
  return { sessions, errors, hub };
}

/** Un bord dont le tir de face touche une pièce de `target` (et la pièce attendue), calculé sur sa vraie grille. */
function edgeThatHits(target: PlayerSession, skip = 0): { edge: Edge; hit: NonNullable<ReturnType<typeof traceFront>['hit']> } {
  const grid = buildGrid(target.state.placement, cat);
  let seen = 0;
  for (const side of ['top', 'bottom', 'left', 'right'] as Side[])
    for (let index = 0; index < DEFAULT_GRID_SIZE; index++) {
      const hit = traceFront(grid, { side, index }).hit;
      if (hit && seen++ >= skip) return { edge: { side, index }, hit };
    }
  throw new Error('aucun bord ne touche');
}

describe('Tir de face : session', () => {
  it('à deux : le sort ne prend pas le tour, puis le tir de face s\'arrête sur la première pièce', async () => {
    const { sessions: [a, b] } = await game(2);
    a.state.spells.push('front');
    expect(a.cast('front')).toBe(true);
    await flush();
    expect(a.attackerOf(1)).toBe(0); // il rejoue tout de suite
    expect(a.frontArmed).toBe(true);
    const { edge, hit } = edgeThatHits(b);
    expect(a.shoot(edge)).toBe(true);
    await flush();
    const color = cat.pieces.find((p) => p.id === hit.pieceId)!.color;
    for (const s of [a, b]) {
      const e = s.state.log[1];
      expect(e.by).toBe(0);
      expect(e.action).toEqual({ kind: 'shot', edge, front: true });
      expect(e.result).toEqual({ kind: 'shot', exit: edge, colors: [], front: { color, dist: hit.dist } });
    }
    expect(b.isMyTurn).toBe(true); // le tir de face prend le tour, lui
    expect(a.frontArmed).toBe(false);
    // défenseur : le trajet s'arrête au centre de la case touchée
    const secret = b.state.log[1].secret!;
    expect(secret.path[secret.path.length - 1]).toEqual({ x: hit.c + 0.5, y: hit.r + 0.5 });
  });

  it('à trois : même résultat chez tous, le sort ne prend pas le tour', async () => {
    const { sessions } = await game(3);
    const [a, b, c] = sessions;
    a.state.spells.push('front');
    expect(a.cast('front')).toBe(true);
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(b.isMyTurn).toBe(false);
    const { edge, hit } = edgeThatHits(c);
    expect(a.shoot(edge, 2)).toBe(true);
    await flush();
    const color = cat.pieces.find((p) => p.id === hit.pieceId)!.color;
    for (const s of sessions) {
      expect(s.state.log.length).toBe(2);
      expect(s.state.log[0].action).toEqual({ kind: 'spell', spell: 'front' });
      expect(s.state.log[1].result).toEqual({ kind: 'shot', exit: edge, colors: [], front: { color, dist: hit.dist } });
    }
    expect(b.isMyTurn).toBe(true);
  });

  it('ligne vide : « rien touché », le laser ressort en face', async () => {
    const { sessions: [a, b] } = await game(2);
    const grid = buildGrid(b.state.placement, cat);
    let empty: Edge | null = null;
    for (let i = 0; i < DEFAULT_GRID_SIZE && !empty; i++) if (!traceFront(grid, { side: 'top', index: i }).hit) empty = { side: 'top', index: i };
    for (let i = 0; i < DEFAULT_GRID_SIZE && !empty; i++) if (!traceFront(grid, { side: 'left', index: i }).hit) empty = { side: 'left', index: i };
    expect(empty).toBeTruthy(); // placement fixé par graine : une ligne vide doit exister (sinon le test ne vérifie rien)
    if (!empty) return;
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    a.shoot(empty);
    await flush();
    const r = b.state.log[1].result;
    expect(r.kind === 'shot' && r.front).toBeNull();
    expect(r.kind === 'shot' && r.exit).toEqual({ side: empty.side === 'top' ? 'bottom' : 'right', index: empty.index });
  });

  it('un tir de face sans sort armé est refusé par le défenseur', async () => {
    const { sessions: [, b], errors, hub } = await game(2);
    const { edge } = edgeThatHits(b);
    // l'attaquant triche : tir de face sans avoir lancé le sort
    hub.ports[0].send({ t: 'action', n: 0, target: 1, action: { kind: 'shot', edge, front: true } }, 1);
    await flush();
    expect(b.state.log.length).toBe(0);
    expect(errors[1].some((m) => m.includes('tir de face sans sort armé'))).toBe(true);
  });

  it('un tir de face est refusé aussi après un autre tour du lanceur (effet perdu)', async () => {
    const { sessions: [a, b], errors, hub } = await game(2);
    a.state.spells.push('front', 'radar');
    a.cast('front');
    await flush();
    // il lance un autre sort : l'effet est perdu (le tour passe à l'adversaire)
    expect(a.cast('radar', { axis: 'row', index: 0 })).toBe(true);
    await flush();
    expect(a.frontArmed).toBe(false);
    b.shoot({ side: 'top', index: 0 });
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(a.frontArmed).toBe(false);
    const { edge } = edgeThatHits(b);
    expect(a.shoot(edge)).toBe(true);
    await flush();
    expect(b.state.log[b.state.log.length - 1].action).toEqual({ kind: 'shot', edge }); // tir ordinaire
    // et une triche (tir de face à ce moment) est refusée
    b.shoot({ side: 'top', index: 1 });
    await flush();
    hub.ports[0].send({ t: 'action', n: b.state.log.length, target: 1, action: { kind: 'shot', edge, front: true } }, 1);
    await flush();
    expect(errors[1].some((m) => m.includes('tir de face sans sort armé'))).toBe(true);
  });

  it('déclarer au lieu de tirer fait perdre l\'effet', async () => {
    const { sessions: [a, b] } = await game(2);
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    const p = b.state.placement[0];
    const def = cat.pieces.find((d) => d.id === p.pieceId)!;
    // déclaration fausse (mauvaise place) : le tour passe
    expect(a.claim({ color: def.color, shape: def.shape, cells: [{ r: 0, c: 0 }] })).toBe(true);
    await flush();
    b.shoot({ side: 'top', index: 0 });
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(a.frontArmed).toBe(false);
  });

  it('on ne peut pas armer deux fois, ni armer sous Silence', async () => {
    const { sessions: [a] } = await game(2);
    a.state.spells.push('front', 'front');
    expect(a.cast('front')).toBe(true);
    await flush();
    expect(a.spellBlocked('front')).toMatch(/déjà armé/);
    expect(a.cast('front')).toBe(false);
    const { sessions: [c] } = await game(2);
    c.state.spells.push('front');
    c.state.silenced = true;
    expect(c.spellBlocked('front')).toMatch(/silence/);
    expect(c.cast('front')).toBe(false);
  });

  it('Brume : la grille est vue vide, donc « rien touché » (Brume consommée)', async () => {
    const { sessions: [a, b] } = await game(2);
    const { edge } = edgeThatHits(b);
    b.state.fx.fog = true;
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    a.shoot(edge);
    await flush();
    const r = a.state.log[1].result;
    expect(r.kind === 'shot' && r.front).toBeNull();
    expect(b.state.fx.fog).toBe(false);
  });

  it('Leurre : sans effet sur un tir de face, conservé pour le tir suivant', async () => {
    const { sessions: [a, b] } = await game(2);
    const { edge, hit } = edgeThatHits(b);
    const color = cat.pieces.find((p) => p.id === hit.pieceId)!.color;
    b.state.fx.decoy = true;
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    a.shoot(edge);
    await flush();
    const r = a.state.log[1].result;
    expect(r.kind === 'shot' && r.front).toEqual({ color, dist: hit.dist });
    expect(b.state.fx.decoy).toBe(true);
  });

  it('chrono : lancer le sort ne remet pas le chrono à zéro (même tour)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { sessions: [a, b] } = await game(2, { limit: 60 });
    const t0 = Date.now();
    expect(a.state.clock?.n).toBe(0);
    vi.setSystemTime(t0 + 20_000);
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    expect(a.state.clock?.n).toBe(1);
    expect(a.state.clock!.left).toBeGreaterThan(38_000);
    expect(a.state.clock!.left).toBeLessThanOrEqual(40_500);
    // un tour ordinaire, lui, repart de la durée complète
    const { edge } = edgeThatHits(b);
    a.shoot(edge);
    await flush();
    expect(b.state.clock?.n).toBe(2);
    expect(b.state.clock!.left).toBe(60_000);
  });

  it('Munitions limitées : le tir de face compte pour 1 tir, le sort pour 0', async () => {
    const { sessions: [a, b] } = await game(2, { mode: 'ammo' });
    const before = ammoLeft(a.state.log, 0);
    a.state.spells.push('front');
    a.cast('front');
    await flush();
    expect(ammoLeft(a.state.log, 0)).toBe(before);
    const { edge } = edgeThatHits(b);
    a.shoot(edge);
    await flush();
    expect(ammoLeft(a.state.log, 0)).toBe(before - 1);
  });

  it('Munitions limitées : le sort est refusé sans munition (il ne servirait à rien)', async () => {
    const { sessions: [a] } = await game(2, { mode: 'ammo' });
    a.state.spells.push('front');
    // 15 tirs déjà joués : on simule l'épuisement dans le journal
    for (let i = 0; i < 30; i++) {
      const by = (i % 2) as PlayerIndex; // les deux joueurs tirent à tour de rôle : c'est de nouveau à moi
      a.state.log.push({ n: i, by, target: (1 - by) as PlayerIndex, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', exit: { side: 'bottom', index: 0 }, colors: [] } });
    }
    expect(a.spellBlocked('front')).toMatch(/munitions/);
  });
});

describe('Tir de face : protocole', () => {
  const edge: Edge = { side: 'top', index: 2 };
  const color = COLOR_IDS[0];
  it('action : front doit valoir true', () => {
    expect(isValidAction({ kind: 'shot', edge, front: true })).toBe(true);
    expect(isValidAction({ kind: 'shot', edge })).toBe(true);
    expect(isValidAction({ kind: 'shot', edge, front: false })).toBe(false);
    expect(isValidAction({ kind: 'shot', edge, front: 1 })).toBe(false);
  });

  it('résultat : couleur de la palette, distance entière de 1 à DEFAULT_GRID_SIZE, ou null', () => {
    const ok = (front: unknown) => isValidResult({ kind: 'shot', exit: edge, colors: [], front });
    expect(ok({ color, dist: 1 })).toBe(true);
    expect(ok({ color, dist: DEFAULT_GRID_SIZE })).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok({ color, dist: 0 })).toBe(false);
    expect(ok({ color, dist: DEFAULT_GRID_SIZE + 1 })).toBe(false);
    expect(ok({ color, dist: 2.5 })).toBe(false);
    expect(ok({ color: 'inconnue', dist: 2 })).toBe(false);
    expect(ok({ color: '__proto__', dist: 2 })).toBe(false);
    expect(ok({ dist: 2 })).toBe(false);
    expect(ok('rouge')).toBe(false);
    // un tir de face n'annonce jamais de liste de couleurs
    expect(isValidResult({ kind: 'shot', exit: edge, colors: [color], front: { color, dist: 2 } })).toBe(false);
  });

  it('tour : résultat de face seulement pour un tir de face', () => {
    const turn = (action: unknown, result: unknown) => ({ n: 1, by: 0, target: 1, action, result });
    const front = { color, dist: 3 };
    expect(isValidTurn(turn({ kind: 'shot', edge, front: true }, { kind: 'shot', exit: edge, colors: [], front }))).toBe(true);
    expect(isValidTurn(turn({ kind: 'shot', edge }, { kind: 'shot', exit: edge, colors: [], front }))).toBe(false);
    expect(isValidTurn(turn({ kind: 'shot', edge, front: true }, { kind: 'shot', exit: edge, colors: [] }))).toBe(false);
  });

  it('sort : valide, public, fait partie des sorts connus', () => {
    expect(isValidAction({ kind: 'spell', spell: 'front' })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'front' })).toBe(true);
  });
});

describe('Tir de face : textes', () => {
  it('« Tir de face en E bas : rouge à 3 cases » et « rien touché »', () => {
    expect(frontShotText({ side: 'bottom', index: 4 }, { color: 'rouge', dist: 3 })).toMatch(/^Tir de face en E bas : .+ à 3 cases$/);
    expect(frontShotText({ side: 'bottom', index: 4 }, { color: 'rouge', dist: 1 })).toMatch(/à 1 case$/);
    expect(frontShotText({ side: 'bottom', index: 4 }, null)).toBe('Tir de face en E bas : rien touché');
    expect(frontShotText({ side: 'bottom', index: 4 }, null, 1)).toBe('Tir de face en E bas : rien touché, fantôme traversé');
  });
});
