/**
 * Historique des parties : enregistrement unique, limite de 50, format inconnu ignoré,
 * stockage défaillant, reconstruction de l'état à l'étape k (parties à 2 et à 3).
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, placementParts, randomPlacement, seededRandom, type GameModeId, type Placement } from '../engine';
import { HISTORY_KEY, HistoryRecorder, MAX_GAMES, addGame, clearHistory, deleteGame, loadHistory, placementAt, finalRanking, fogActive, replaySession, reviewTurns, saveHistory, shotKnown, type HistGame } from './history';
import type { PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore } from './session';
import { createLocalHub, createLocalPair } from './transport';

const flush = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** `n` téléphones reliés en mémoire, partie lancée, tout le monde prêt, le joueur 0 commence. Une mémoire par téléphone. */
async function game(n: number, gameMode?: GameModeId) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const stores = Array.from({ length: n }, () => memoryStore());
  const host = new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg, undefined, 0, gameMode), null, '', (() => { let used = false; const rng = seededRandom(5); return () => (used ? rng() : ((used = true), 0.5 / n)); })());
  const sessions: PlayerSession[] = [host];
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  const recorders = stores.map((s) => new HistoryRecorder(s, () => 1_700_000_000_000));
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
  await flush();
  expect(host.launch()).toBe(true);
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  const placements = sessions.map((_, i) => randomPlacement(cat, { random: seededRandom(10 + i) }));
  sessions.forEach((s, i) => {
    s.setPlacement(placements[i]);
    expect(s.markReady()).toBe(true);
  });
  sessions.forEach((s, i) => recorders[i].watch([s]));
  await flush();
  for (const s of sessions) expect(s.phase).toBe('playing');
  return { sessions, stores, recorders, placements };
}

function claimOne(by: PlayerSession, target: PlayerSession): boolean {
  const sunk = target.mySunk;
  const p: Placement = target.state.placement.find((x) => !sunk.has(x.pieceId))!;
  const def = cat.pieces.find((d) => d.id === p.pieceId)!;
  return by.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) }, target.state.me);
}

/** Joue jusqu'à la fin : tout le monde déclare des pièces ; on note les pièces coulées du joueur 0 après chaque tour. */
async function playToEnd(sessions: PlayerSession[], onTurn?: (k: number) => void) {
  let guard = 0;
  while (sessions[0].winner === null && guard++ < 500) {
    const cur = sessions.find((s) => s.isMyTurn)!;
    const target = sessions[cur.aliveOpponents[0]];
    if (guard % 4 === 0) expect(cur.shoot({ side: 'top', index: guard % 10 }, target.state.me)).toBe(true);
    else expect(claimOne(cur, target)).toBe(true);
    await flush(8);
    onTurn?.(sessions[0].state.log.length);
  }
  expect(sessions[0].winner).not.toBeNull();
}

describe('historique : enregistrement', () => {
  it('une partie terminée est enregistrée une seule fois, même après rechargement et nouvelle surveillance', async () => {
    const { sessions, stores, recorders } = await game(2);
    expect(loadHistory(stores[0]).games).toHaveLength(0);
    await playToEnd(sessions);
    await flush();
    for (const st of stores) {
      const f = loadHistory(st);
      expect(f.games).toHaveLength(1);
      expect(f.games[0].id).toBe(sessions[0].state.gameId);
      expect(f.games[0].win).toBe(sessions[0].winner);
      expect(f.games[0].log.length).toBe(sessions[0].state.log.length);
    }
    // l'écran de fin réaffiché, un enregistrement forcé, une nouvelle session rechargée : toujours une seule partie
    recorders[0].record([sessions[0]]);
    sessions[0].persist();
    sessions[0].setActivity('board');
    const reloaded = new HistoryRecorder(stores[0]);
    reloaded.record([sessions[0]]);
    reloaded.watch([sessions[0]]);
    expect(loadHistory(stores[0]).games).toHaveLength(1);
    // revanche : l'ancienne partie reste, une seule fois
    sessions[0].startNewGame();
    await flush();
    expect(loadHistory(stores[0]).games).toHaveLength(1);
  });

  it('une partie non terminée n’est pas enregistrée', async () => {
    const { sessions, stores, recorders } = await game(2);
    expect(sessions[0].shoot({ side: 'top', index: 1 })).toBe(true);
    await flush();
    expect(recorders[0].record([sessions[0]])).toBeNull();
    expect(loadHistory(stores[0]).games).toHaveLength(0);
  });

  it('se passer le téléphone : les deux grilles sont gardées ; chaque joueur est reconstruit à chaque étape', async () => {
    const store = memoryStore();
    const rec = new HistoryRecorder(store);
    const gid = newGameId();
    const names = ['Ana', 'Bo'];
    const a = new PlayerSession(freshState('local', 0, 'Ana', gid, CLASSIC_SET, cfg, names), null, '', () => 0.1);
    const b = new PlayerSession(freshState('local', 1, 'Bo', gid, CLASSIC_SET, cfg, names), null, '', seededRandom(3));
    const [ta, tb] = createLocalPair();
    a.attach(ta);
    b.attach(tb);
    rec.watch([a, b]);
    a.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
    b.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
    expect(a.markReady()).toBe(true);
    expect(b.markReady()).toBe(true);
    await flush();
    expect(a.phase).toBe('playing');
    await playToEnd([a, b]);
    const g = loadHistory(store).games[0];
    expect(Object.keys(g.views).sort()).toEqual(['0', '1']);
    expect(g.mode).toBe('local');
    for (const v of [0, 1] as PlayerIndex[]) {
      const r = replaySession(g, CLASSIC_SET, v, g.log.length);
      const live = v === 0 ? a : b;
      expect(r.state.placement).toEqual(live.state.placement);
      expect([...r.mySunk].sort()).toEqual([...live.mySunk].sort());
    }
    expect(finalRanking(g)[0]).toBe(g.win);
  });
});

describe('historique : stockage', () => {
  const fake = (id: string, t: number, base: HistGame): HistGame => ({ ...base, id, t });
  async function realGame() {
    const { sessions, stores } = await game(2);
    await playToEnd(sessions);
    return { g: loadHistory(stores[0]).games[0], g1: loadHistory(stores[1]).games[0] };
  }

  it('limite de 50 parties : les plus anciennes sont supprimées', async () => {
    const { g } = await realGame();
    const store = memoryStore();
    for (let i = 0; i < MAX_GAMES + 7; i++) expect(addGame(store, fake(`g${i}`, 1000 + i, g), CLASSIC_SET)).toBe('added');
    const f = loadHistory(store);
    expect(f.games).toHaveLength(MAX_GAMES);
    expect(f.games[0].id).toBe(`g${MAX_GAMES + 6}`);
    expect(f.games.some((x) => x.id === 'g0')).toBe(false);
    expect(addGame(store, fake('g56', 1, g), CLASSIC_SET)).toBe('exists');
    // le jeu de pièces n'est stocké qu'une fois
    expect(Object.keys(f.sets)).toHaveLength(1);
    deleteGame(store, 'g56');
    expect(loadHistory(store).games).toHaveLength(MAX_GAMES - 1);
    clearHistory(store);
    expect(loadHistory(store).games).toHaveLength(0);
  });

  it('format inconnu, JSON abîmé, parties invalides : ignorés sans planter', async () => {
    const { g } = await realGame();
    const store = memoryStore();
    store.setItem(HISTORY_KEY, '{"v":99,"games":[1,2,3]}');
    expect(loadHistory(store).games).toEqual([]);
    store.setItem(HISTORY_KEY, 'pas du json');
    expect(loadHistory(store).games).toEqual([]);
    store.setItem(HISTORY_KEY, 'null');
    expect(loadHistory(store).games).toEqual([]);
    store.setItem(HISTORY_KEY, JSON.stringify({ v: 1, games: [{ id: 'x' }, null, 5, { ...g, views: {} }, g], sets: { [g.set]: CLASSIC_SET } }));
    expect(loadHistory(store).games.map((x) => x.id)).toEqual([g.id]);
    // jeu de pièces absent ou faux : partie ignorée
    store.setItem(HISTORY_KEY, JSON.stringify({ v: 1, games: [g], sets: {} }));
    expect(loadHistory(store).games).toEqual([]);
    store.setItem(HISTORY_KEY, JSON.stringify({ v: 1, games: [g], sets: { [g.set]: { name: 'x' } } }));
    expect(loadHistory(store).games).toEqual([]);
    // on peut réécrire par-dessus
    expect(addGame(store, g, CLASSIC_SET)).toBe('added');
  });

  it('stockage qui échoue (plein, navigation privée) : aucune exception, la partie continue', async () => {
    const { g } = await realGame();
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('bloqué');
      },
      setItem: () => {
        throw new Error('plein');
      },
      removeItem: () => {
        throw new Error('bloqué');
      },
    };
    expect(loadHistory(broken).games).toEqual([]);
    expect(addGame(broken, g, CLASSIC_SET)).toBe('failed');
    deleteGame(broken, 'x');
    clearHistory(broken);
    const { sessions } = await game(2);
    const rec = new HistoryRecorder(broken);
    rec.watch([sessions[0]]);
    await playToEnd(sessions);
    expect(sessions[0].phase).toBe('over');
  });

  it('stockage presque plein : on garde ce qui tient, en retirant les plus anciennes', async () => {
    const { g } = await realGame();
    const store = memoryStore();
    const size = JSON.stringify(g).length;
    const limited: KeyValueStore = {
      getItem: (k) => store.getItem(k),
      removeItem: (k) => store.removeItem(k),
      setItem: (k, v) => {
        if (v.length > size * 3.5) throw new Error('quota');
        store.setItem(k, v);
      },
    };
    const file = loadHistory(limited);
    for (let i = 0; i < 10; i++) file.games.unshift(fake(`g${i}`, 100 + i, g));
    file.sets[g.set] = CLASSIC_SET;
    expect(saveHistory(limited, file)).toBe(true);
    const out = loadHistory(limited).games;
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThan(10);
    expect(out[0].id).toBe('g9'); // les plus récentes sont gardées
  });
});

describe('historique : reconstruction à l’étape k', () => {
  it('à deux : tirs cumulés, pièces coulées et changements de placement (Déménagement) à chaque étape', async () => {
    const { sessions: [a, b], stores, placements } = await game(2);
    const sunkOfA: number[] = [0];
    const sunkOfB: number[] = [0];
    // tour 0 : Ana tire ; tour 1 : Bo déménage une pièce (sort secret) ; puis déclarations jusqu'à la fin
    expect(a.shoot({ side: 'left', index: 4 })).toBe(true);
    await flush();
    sunkOfA.push(a.mySunk.size);
    sunkOfB.push(b.mySunk.size);
    b.state.spells.push('relocate');
    expect(b.cast('relocate')).toBe(true);
    const bAfter = b.state.placement;
    await flush();
    sunkOfA.push(a.mySunk.size);
    sunkOfB.push(b.mySunk.size);
    expect(bAfter).not.toEqual(placements[1]);
    await playToEnd([a, b], () => {
      sunkOfA.push(a.mySunk.size);
      sunkOfB.push(b.mySunk.size);
    });
    const f = loadHistory(stores[1]);
    const g = f.games[0];
    expect(g.approx).toBeUndefined();
    expect(g.names).toEqual(['Ana', 'Bo']);
    const N = g.log.length;
    const view = g.views['1'];
    expect(placementAt(view, 0)).toEqual(placements[1]);
    expect(placementAt(view, 1)).toEqual(placements[1]);
    expect(placementAt(view, 2)).toEqual(bAfter);
    for (let k = 0; k <= N; k++) {
      const r = replaySession(g, f.sets[g.set], 1, k);
      expect(r.state.log).toHaveLength(k);
      // tirs cumulés : ceux qui visent Bo parmi les k premiers tours
      expect(r.state.log.filter((e) => e.target === 1 && e.action.kind === 'shot')).toHaveLength(g.log.slice(0, k).filter((e) => e.target === 1 && e.action.kind === 'shot').length);
      // pièces coulées de Bo à l'étape k = celles du jeu en direct
      expect(r.mySunk.size).toBe(sunkOfB[k]);
      // pièces coulées d'Ana, vues par Bo : déclarations justes cumulées
      expect(r.sunkClaimsOf(0)).toHaveLength(sunkOfA[k]);
    }
    expect(replaySession(g, f.sets[g.set], 1, 1).state.log[0].action).toEqual({ kind: 'shot', edge: { side: 'left', index: 4 } });
    expect(replaySession(g, f.sets[g.set], 1, N).phase).toBe('over');
    expect(replaySession(g, f.sets[g.set], 1, N - 1).phase).toBe('playing');
    // un tir reçu garde son trajet
    const withPath = g.log.find((e) => e.target === 1 && e.action.kind === 'shot')!;
    expect(replaySession(g, f.sets[g.set], 1, N).state.log[withPath.n].secret?.path.length).toBeGreaterThan(1);
  });

  it('à trois : éliminations, tirs et pièces coulées cumulés, Renfort (pièce ajoutée) rejoué avec la bonne grille', async () => {
    const { sessions, stores, placements } = await game(3);
    const [a, b, c] = sessions;
    const sunk: number[][] = [[0, 0, 0]];
    const record = () => sunk.push(sessions.map((s) => s.mySunk.size));
    expect(a.shoot({ side: 'top', index: 3 }, 1)).toBe(true);
    await flush();
    record();
    // Bo lance Renfort : une pièce de plus sur sa grille
    b.state.spells.push('addpiece');
    const proto = cat.pieces[0];
    let added = false;
    for (let r = 0; r < 10 && !added; r++) for (let col = 0; col < 10 && !added; col++) added = b.cast('addpiece', { shape: proto.shape, color: proto.color }, { r, c: col, rot: 0 }, undefined);
    expect(added).toBe(true);
    const bAfter = b.state.placement;
    expect(bAfter.length).toBe(placements[1].length + 1);
    await flush();
    record();
    expect(c.shoot({ side: 'right', index: 2 }, 0)).toBe(true);
    await flush();
    record();
    await playToEnd(sessions, record);
    for (let i = 0; i < 3; i++) expect(loadHistory(stores[i]).games).toHaveLength(1);
    const f = loadHistory(stores[1]);
    const g = f.games[0];
    const N = g.log.length;
    expect(g.names).toEqual(['Ana', 'Bo', 'Cy']);
    expect(g.views['1']).toBeDefined();
    expect(g.views['0']).toBeUndefined(); // un seul appareil par joueur : on ne connaît que sa grille
    expect(placementAt(g.views['1'], 1)).toEqual(placements[1]);
    expect(placementAt(g.views['1'], 2)).toEqual(bAfter);
    const earlier = replaySession(g, f.sets[g.set], 1, 1);
    const later = replaySession(g, f.sets[g.set], 1, 2);
    expect(earlier.catalog!.pieces).toHaveLength(cat.pieces.length);
    expect(later.catalog!.pieces).toHaveLength(cat.pieces.length + 1);
    expect(later.state.placement.every((p) => later.catalog!.pieces.some((d) => d.id === p.pieceId))).toBe(true);
    for (let k = 0; k <= N; k++) {
      const r = replaySession(g, f.sets[g.set], 1, k);
      expect(r.mySunk.size).toBe(sunk[k][1]);
      const shotsOnMe = g.log.slice(0, k).filter((e) => e.target === 1 && e.by !== 1 && e.action.kind === 'shot').length;
      expect(r.state.log.filter((e) => e.target === 1 && e.action.kind === 'shot')).toHaveLength(shotsOnMe);
      // joueurs encore en jeu à l'étape k, comme en direct
      expect(r.alivePlayers.length).toBeGreaterThanOrEqual(1);
    }
    const end = replaySession(g, f.sets[g.set], 1, N);
    expect(end.alivePlayers).toEqual([g.win]);
    expect(finalRanking(g)[0]).toBe(g.win);
    expect(new Set(finalRanking(g)).size).toBe(3);
    // pièces coulées d'un adversaire, déclarées par n'importe qui, cumulées
    const liveSunkOfC = sessions[1].sunkClaimsOf(2).length;
    expect(end.sunkClaimsOf(2)).toHaveLength(liveSunkOfC);
  });
});

describe('historique : Brouillard en revue', () => {
  it('à trois en Brouillard : la revue ne montre que ce que je savais ; téléphone passé ou robot : rien de caché', async () => {
    const { sessions, stores } = await game(3, 'fog');
    const [a, b, c] = sessions;
    expect(a.gameMode).toBe('fog');
    expect(a.shoot({ side: 'top', index: 3 }, 1)).toBe(true); // 0 : mon tir sur Bo
    await flush();
    expect(b.shoot({ side: 'top', index: 4 }, 2)).toBe(true); // 1 : Bo tire sur Cy (caché pour moi)
    await flush();
    expect(c.shoot({ side: 'left', index: 5 }, 0)).toBe(true); // 2 : Cy tire sur moi (reçu)
    await flush();
    expect(claimOne(a, b)).toBe(true); // 3 : je coule une pièce de Bo
    await flush();
    expect(claimOne(b, c)).toBe(true); // 4 : Bo coule une pièce de Cy (caché)
    await flush();
    expect(claimOne(c, b)).toBe(true); // 5 : Cy coule une pièce de Bo (caché)
    await flush();
    await playToEnd(sessions);
    const file = loadHistory(stores[0]);
    const g = file.games[0];
    expect(g.gm).toBe('fog');
    expect(fogActive(g)).toBe(true);
    const set = file.sets[g.set];
    const full = replaySession(g, set, g.me, g.log.length);

    // pièces coulées (après les 6 premiers tours) : seulement celles que j'ai coulées moi-même sur la grille de Bo
    const early = replaySession(g, set, g.me, 6);
    expect(early.sunkClaimsOf(1)).toHaveLength(2); // vues de tous : la mienne et celle de Cy
    expect(early.visibleSunkClaimsOf(1)).toEqual(early.sunkClaimsOf(1, 0));
    expect(early.visibleSunkClaimsOf(1)).toHaveLength(1);
    expect(early.visibleSunkClaimsOf(2)).toEqual([]); // Bo a coulé une pièce de Cy : je ne le sais pas
    expect(early.sunkClaimsOf(2)).toHaveLength(1);
    expect(early.visibleShieldClaimsOf(1)).toEqual(early.shieldClaimsOf(1, 0));

    // marges : mes tirs, et les coups reçus sur ma grille (sans auteur) ; pas les coups des autres entre eux
    expect(g.log.filter((e) => shotKnown(g, e)).every((e) => e.by === 0 || e.target === 0)).toBe(true);
    expect(shotKnown(g, g.log[1])).toBe(false);
    expect(shotKnown(g, g.log[0])).toBe(true);
    expect(shotKnown(g, g.log[2])).toBe(true);

    // liste des tours : mes coups, éliminations, sorts publics ; ni le tir 1, ni les déclarations 4 et 5, ni les coups reçus
    const listed = reviewTurns(full).map(({ e }) => e.n);
    expect(listed).toContain(0);
    expect(listed).toContain(3);
    for (const hidden of [1, 2, 4, 5]) expect(listed).not.toContain(hidden);
    for (const { e, level } of reviewTurns(full)) if (level === 'full') expect(e.by).toBe(0);

    // un tour passé reste visible de tous, même en Brouillard
    expect(full.fogOf({ n: 9, by: 1, target: 1, action: { kind: 'pass' }, result: { kind: 'pass' } })).toBe('full');

    // téléphone passé ou robot : pas de Brouillard, même si l'enregistrement disait « fog »
    for (const mode of ['local', 'bot'] as const) {
      const plain = { ...g, mode };
      expect(fogActive(plain)).toBe(false);
      expect(shotKnown(plain, g.log[1])).toBe(true);
      const s = replaySession(plain, set, plain.me, plain.log.length);
      expect(s.gameMode).toBe('standard');
      expect(reviewTurns(s)).toHaveLength(plain.log.length);
      expect(s.visibleSunkClaimsOf(1)).toEqual(s.sunkClaimsOf(1));
    }
  });
});
