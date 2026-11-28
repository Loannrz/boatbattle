/**
 * Revanche avec désavantage : calcul de la série (cumul, réinitialisation, revanche simple,
 * plafond), tirage des pièces retirées, parties à 2 et à 3 (élimination, déclaration d'une pièce
 * retirée, placement refusé), même tirage sur tous les téléphones, validation des messages,
 * robot, téléphone passé, sauvegarde et historique.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, placementParts, randomPlacement, seededRandom, validatePlacement, type PieceSet, type Placement } from '../engine';
import { driveBot } from './bot';
import { drawHandicap, handicapError, handicapText, isHandicapShape, maxRemovable, nextHandicapCount, nextHandicapLine, type Handicap } from './handicap';
import { HistoryRecorder, loadHistory, modeLabel, replaySession } from './history';
import { PROTOCOL_VERSION, appFingerprint, parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';
import { createLocalHub, createLocalPair, type LocalHub } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const TOTAL = cat.pieces.length; // 12
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

function errors(s: PlayerSession): string[] {
  const out: string[] = [];
  s.onEvent((e: SessionEvent) => e.type === 'error' && out.push(e.message));
  return out;
}

/** Hôte + invités en mémoire ; partie lancée, tout le monde prêt. */
async function game(n: number) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const sessions: PlayerSession[] = [new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg), null, '', seededRandom(5))];
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
  await flush();
  expect(sessions[0].launch()).toBe(true);
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  await placeAll(sessions, 10);
  return { sessions, hub };
}

/** Chacun place ses pièces (sans ses pièces retirées) et se déclare prêt. */
async function placeAll(sessions: PlayerSession[], seed: number) {
  sessions.forEach((s, i) => {
    expect(s.setPlacement(s.randomMyPlacement(seededRandom(seed + i)))).toBe(true);
    expect(s.markReady()).toBe(true);
  });
  await flush();
  for (const s of sessions) expect(s.phase).toBe('playing');
}

/** Déclare la première pièce à flot de `target` (le test connaît toutes les grilles). */
function claimOne(by: PlayerSession, target: PlayerSession): boolean {
  const sunk = target.mySunk;
  const p: Placement = target.state.placement.find((x) => !sunk.has(x.pieceId))!;
  const def = cat.pieces.find((d) => d.id === p.pieceId)!;
  return by.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) }, target.state.me);
}

/** Fait gagner `winner` : il déclare juste à chacun de ses tours, les autres tirent. */
async function finish(sessions: PlayerSession[], winner: number) {
  const host = sessions[0];
  for (let r = 0; r < 500 && host.phase !== 'over'; r++) {
    const cur = host.attackerOf(host.state.log.length);
    if (cur === null) break;
    const s = sessions[cur];
    if (!s.isMyTurn || s.state.pending) {
      await flush(4);
      continue;
    }
    if (cur === winner) expect(claimOne(s, sessions[s.aliveOpponents[0]])).toBe(true);
    else expect(s.shoot({ side: 'top', index: r % 10 }, s.aliveOpponents.includes(winner as PlayerIndex) ? (winner as PlayerIndex) : s.aliveOpponents[0])).toBe(true);
    await flush(6);
  }
  for (const s of sessions) {
    expect(s.phase).toBe('over');
    expect(s.winner).toBe(winner);
  }
}

/** Revanche lancée par l'hôte ; tout le monde se replace. */
async function rematch(sessions: PlayerSession[], withHandicap: boolean, seed: number) {
  expect(sessions[0].startNewGame(undefined, undefined, false, undefined, undefined, withHandicap)).toBe(true);
  await flush();
  for (const s of sessions) expect(s.phase).toBe('setup');
  await placeAll(sessions, seed);
}

const sameEverywhere = (sessions: PlayerSession[]) => {
  const first = JSON.stringify(sessions[0].handicap);
  for (const s of sessions) expect(JSON.stringify(s.handicap)).toBe(first);
};

// ---------- module pur ----------

describe('désavantage : série et tirage (module pur)', () => {
  const H = (p: PlayerIndex, n: number): Handicap => ({ p, ids: cat.pieces.slice(0, n).map((d) => d.id) });

  it('cumul quand le même joueur regagne une revanche avec désavantage', () => {
    expect(nextHandicapCount(null, 1, CLASSIC_SET)).toBe(1); // partie normale : le gagnant aura 1 pièce de moins
    expect(nextHandicapCount(H(1, 1), 1, CLASSIC_SET)).toBe(2);
    expect(nextHandicapCount(H(1, 2), 1, CLASSIC_SET)).toBe(3);
  });

  it('réinitialisation quand un autre joueur gagne, et après une revanche simple', () => {
    expect(nextHandicapCount(H(1, 3), 0, CLASSIC_SET)).toBe(1); // l'autre gagne : il aura 1 pièce de moins
    expect(nextHandicapCount(H(1, 3), 2, CLASSIC_SET)).toBe(1);
    expect(nextHandicapCount(null, 1, CLASSIC_SET)).toBe(1); // revanche simple ou nouvelle partie : la série repart
    expect(nextHandicapCount(undefined, 1, CLASSIC_SET)).toBe(1);
  });

  it('plafond : il reste toujours au moins une pièce', () => {
    const small: PieceSet = { ...CLASSIC_SET, id: 'petit', entries: CLASSIC_SET.entries.slice(0, 3) };
    expect(maxRemovable(small)).toBe(2);
    expect(nextHandicapCount({ p: 0, ids: catalogOf(small).pieces.slice(0, 2).map((d) => d.id) }, 0, small)).toBe(2);
    expect(nextHandicapCount(H(0, TOTAL - 1), 0, CLASSIC_SET)).toBe(TOTAL - 1);
    const single: PieceSet = { ...CLASSIC_SET, id: 'seul', entries: CLASSIC_SET.entries.slice(0, 1) };
    expect(nextHandicapCount(null, 0, single)).toBe(0); // impossible : pas de bouton
    expect(drawHandicap(single, 0, 1, Math.random)).toBeNull();
    expect(drawHandicap(CLASSIC_SET, 0, TOTAL, Math.random)).toBeNull();
    expect(drawHandicap(CLASSIC_SET, 0, 0, Math.random)).toBeNull();
  });

  it('tirage : pièces du jeu, sans doublon, reproductible avec la même graine ; exemplaires identiques : les derniers numéros', () => {
    for (let seed = 1; seed < 40; seed++) {
      const h = drawHandicap(CLASSIC_SET, 2, 4, seededRandom(seed))!;
      expect(h.p).toBe(2);
      expect(h.ids).toHaveLength(4);
      expect(new Set(h.ids).size).toBe(4);
      expect(handicapError(h, CLASSIC_SET, 3)).toBeNull();
      expect(drawHandicap(CLASSIC_SET, 2, 4, seededRandom(seed))).toEqual(h);
    }
    const dup: PieceSet = { ...CLASSIC_SET, id: 'triple', entries: [{ shape: 'barre2', color: 'rouge', count: 3 }, { shape: 'carre', color: 'bleu', count: 1 }] };
    for (let seed = 1; seed < 20; seed++) {
      const h = drawHandicap(dup, 0, 1, seededRandom(seed))!;
      expect(['barre2.rouge.3', 'carre.bleu.1']).toContain(h.ids[0]);
    }
  });

  it('textes : annonce, bouton de fin', () => {
    const h: Handicap = { p: 1, ids: ['barre3.bleu.1', 'tri1.bleu.1'] };
    expect(handicapText(h, CLASSIC_SET, 'Léa')).toMatch(/^Léa joue avec 2 pièces de moins : .+ bleu, .+ bleu$/);
    expect(handicapText({ p: 0, ids: ['carre.rouge.1'] }, CLASSIC_SET, null)).toMatch(/^Tu joues avec 1 pièce de moins : /);
    expect(nextHandicapLine('Léa', 2)).toBe('Léa jouera avec 2 pièces de moins');
  });

  it('validation : forme, joueur, pièces du jeu, au moins une restante, pas de doublon', () => {
    const ok: Handicap = { p: 1, ids: ['carre.rouge.1'] };
    expect(isHandicapShape(ok)).toBe(true);
    expect(handicapError(ok, CLASSIC_SET, 2)).toBeNull();
    expect(isHandicapShape({ p: 1, ids: ['carre.rouge.1', 'carre.rouge.1'] })).toBe(false);
    expect(isHandicapShape({ p: 4, ids: ['carre.rouge.1'] })).toBe(false);
    expect(isHandicapShape({ p: 1, ids: [] })).toBe(false);
    expect(isHandicapShape({ p: 1.5, ids: ['carre.rouge.1'] })).toBe(false);
    expect(isHandicapShape({ p: 1, ids: [3] })).toBe(false);
    expect(handicapError(ok, CLASSIC_SET, 1)).toBeTruthy(); // joueur absent de la partie
    expect(handicapError({ p: 0, ids: ['zzz.rouge.1'] }, CLASSIC_SET, 2)).toBeTruthy();
    expect(handicapError({ p: 0, ids: ['x3.carre.rouge'] }, CLASSIC_SET, 2)).toBeTruthy(); // jamais une pièce de Renfort
    expect(handicapError({ p: 0, ids: cat.pieces.map((d) => d.id) }, CLASSIC_SET, 2)).toBeTruthy(); // aucune pièce restante
    expect(handicapError(ok, null, 2)).toBeTruthy();
  });
});

// ---------- protocole ----------

describe('désavantage : messages', () => {
  it('le protocole est au moins en version 8 (désavantage)', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(8);
  });

  it('newgame et sync : hc absent, null ou bien formé ; refus sinon', () => {
    const base = { t: 'newgame', gameId: 'g', set: null };
    expect(parseMessage(base)).toMatchObject({ t: 'newgame', hc: undefined });
    expect(parseMessage({ ...base, hc: null })).toMatchObject({ hc: null });
    expect(parseMessage({ ...base, hc: { p: 1, ids: ['carre.rouge.1'], extra: 'x' } })).toMatchObject({ hc: { p: 1, ids: ['carre.rouge.1'] } });
    expect((parseMessage({ ...base, hc: { p: 1, ids: ['carre.rouge.1'], extra: 'x' } }) as { hc: object }).hc).not.toHaveProperty('extra');
    expect(parseMessage({ ...base, hc: { p: 9, ids: ['carre.rouge.1'] } })).toBeNull();
    expect(parseMessage({ ...base, hc: { p: 1, ids: ['a', 'a'] } })).toBeNull();
    expect(parseMessage({ ...base, hc: 'oui' })).toBeNull();
    // avec le jeu dans le message : ids du jeu, au moins une pièce restante
    expect(parseMessage({ ...base, set: CLASSIC_SET, hc: { p: 1, ids: ['zzz.rouge.1'] } })).toBeNull();
    expect(parseMessage({ ...base, set: CLASSIC_SET, hc: { p: 1, ids: cat.pieces.map((d) => d.id) } })).toBeNull();
    expect(parseMessage({ ...base, set: CLASSIC_SET, hc: { p: 1, ids: ['carre.rouge.1'] } })).toMatchObject({ hc: { p: 1 } });
  });

  it('un invité refuse une revanche dont le désavantage ne colle pas à la partie (joueur inconnu, pièce absente)', async () => {
    const { sessions: [a, b] } = await game(2);
    await finish([a, b], 0);
    const errs = errors(b);
    const gameId = b.state.gameId;
    a['transport']!.send({ t: 'newgame', gameId: 'autre1', set: null, hc: { p: 3, ids: ['carre.rouge.1'] } }, 1);
    await flush();
    a['transport']!.send({ t: 'newgame', gameId: 'autre2', set: null, hc: { p: 1, ids: ['zzz.rouge.1'] } }, 1);
    await flush();
    expect(b.state.gameId).toBe(gameId);
    expect(b.phase).toBe('over');
    expect(errs.filter((m) => m.includes('désavantage invalide'))).toHaveLength(2);
  });
});

describe('désavantage : sync de l’hôte', () => {
  it('un sync avec un désavantage qui ne colle pas à la partie est ignoré, avec un message', async () => {
    const { sessions: [a, b] } = await game(2);
    await finish([a, b], 0);
    expect(a.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(true);
    await flush();
    const before = JSON.stringify(b.handicap);
    const errs = errors(b);
    a['transport']!.send({ t: 'sync', v: PROTOCOL_VERSION, fp: appFingerprint(), gameId: a.state.gameId, me: 0, name: 'Ana', ready: false, firstPlayer: null, log: [], logLen: 0, pending: null, set: null, setHash: a.mySetHash, hc: { p: 3, ids: ['carre.rouge.1'] } }, 1);
    await flush();
    expect(JSON.stringify(b.handicap)).toBe(before);
    expect(errs.some((m) => m.includes('Désavantage invalide'))).toBe(true);
  });
});

// ---------- parties ----------

describe('désavantage : parties en ligne', () => {
  afterEach(() => vi.restoreAllMocks());

  it('à deux : même tirage partout, placement refusé, déclaration d’une pièce retirée fausse, élimination sur les vraies pièces', async () => {
    const { sessions } = await game(2);
    const [a, b] = sessions;
    await finish(sessions, 0);
    expect(a.nextHandicap).toEqual({ p: 0, count: 1 });
    expect(b.nextHandicap).toEqual({ p: 0, count: 1 }); // l'invité peut l'afficher aussi
    expect(b.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(false); // seul l'hôte lance

    expect(a.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(true);
    await flush();
    sameEverywhere(sessions);
    const hc = a.handicap!;
    expect(hc.p).toBe(0);
    expect(hc.ids).toHaveLength(1);
    const removed = hc.ids[0];
    // Placement : la pièce retirée ne se pose pas
    const full = randomPlacement(cat, { random: seededRandom(3) });
    expect(a.setPlacement(full)).toBe(false);
    a.state.placement = full; // même en forçant l'état, « Prêt » est refusé
    expect(a.markReady()).toBe(false);
    expect(validatePlacement(full, a.myCatalog!, { requireAll: true }).some((e) => e.kind === 'unknown-piece' && e.pieceId === removed)).toBe(true);
    expect(a.myCatalog!.pieces).toHaveLength(TOTAL - 1);
    expect(b.myCatalog!.pieces).toHaveLength(TOTAL); // l'autre a le jeu normal
    a.state.placement = [];
    await placeAll(sessions, 30);
    expect(a.state.placement.some((p) => p.pieceId === removed)).toBe(false);
    expect(a.state.placement).toHaveLength(TOTAL - 1);
    // Chez l'adversaire : la pièce n'est pas à trouver
    expect(b.piecesOf(0)).toHaveLength(TOTAL - 1);
    expect(b.piecesOf(0).some((p) => p.id === removed)).toBe(false);
    expect(b.piecesOf(1)).toHaveLength(TOTAL);
    expect(b.catalog!.pieces).toHaveLength(TOTAL); // le catalogue de la partie reste complet

    // Une déclaration de la pièce retirée (n'importe où) est fausse
    const def = cat.pieces.find((d) => d.id === removed)!;
    const turnOfB = async () => {
      for (let i = 0; i < 20 && !b.isMyTurn; i++) {
        if (a.isMyTurn && !a.state.pending) a.shoot({ side: 'left', index: i % 10 }, 1);
        await flush(6);
      }
    };
    await turnOfB();
    const spot = randomPlacement(cat, { random: seededRandom(77) }).find((p) => p.pieceId === removed)!;
    expect(b.claim({ color: def.color, shape: def.shape, cells: placementParts(spot, cat) }, 0)).toBe(true);
    await flush();
    const last = b.state.log[b.state.log.length - 1];
    expect(last.action.kind).toBe('claim');
    expect(last.result).toEqual({ kind: 'claim', ok: false });

    // B coule toutes les vraies pièces de A : A est éliminé au bout de TOTAL - 1 déclarations
    await finish(sessions, 1);
    const okClaims = b.state.log.filter((e) => e.by === 1 && e.result.kind === 'claim' && e.result.ok);
    expect(okClaims).toHaveLength(TOTAL - 1);
    expect(okClaims[okClaims.length - 1].result).toMatchObject({ eliminated: true });
    // Un autre joueur a gagné la revanche avec désavantage : tout repart, B aura 1 pièce de moins
    expect(a.nextHandicap).toEqual({ p: 1, count: 1 });
  });

  it('à trois : cumul (2 de moins), même tirage sur les trois téléphones, réinitialisation, revanche simple', async () => {
    const { sessions } = await game(3);
    const [a, b, c] = sessions;
    await finish(sessions, 0);
    await rematch(sessions, true, 40);
    expect(a.handicap!.ids).toHaveLength(1);
    await finish(sessions, 0); // A regagne la revanche avec désavantage
    expect(c.nextHandicap).toEqual({ p: 0, count: 2 });
    await rematch(sessions, true, 50);
    sameEverywhere(sessions);
    expect(a.handicap!.p).toBe(0);
    expect(a.handicap!.ids).toHaveLength(2);
    for (const s of sessions) expect(s.piecesOf(0)).toHaveLength(TOTAL - 2);
    expect(c.piecesOf(1)).toHaveLength(TOTAL);
    expect(a.state.placement).toHaveLength(TOTAL - 2);

    // B gagne : A est éliminé sur ses TOTAL - 2 vraies pièces, C aussi ; tout se réinitialise
    await finish(sessions, 1);
    const onA = b.state.log.filter((e) => e.target === 0 && e.result.kind === 'claim' && e.result.ok);
    expect(onA).toHaveLength(TOTAL - 2);
    expect(onA[onA.length - 1].result).toMatchObject({ eliminated: true });
    expect(a.nextHandicap).toEqual({ p: 1, count: 1 });
    await rematch(sessions, true, 60);
    sameEverywhere(sessions);
    expect(c.handicap!.p).toBe(1);
    expect(c.handicap!.ids).toHaveLength(1);
    expect(c.piecesOf(0)).toHaveLength(TOTAL); // l'ancien gagnant revient au nombre normal

    // Revanche simple : aucun désavantage, et la série repart à (gagnant, 1)
    await finish(sessions, 1);
    expect(a.nextHandicap).toEqual({ p: 1, count: 2 });
    await rematch(sessions, false, 70);
    for (const s of sessions) expect(s.handicap).toBeNull();
    for (const s of sessions) expect(s.piecesOf(1)).toHaveLength(TOTAL);
    await finish(sessions, 1);
    expect(a.nextHandicap).toEqual({ p: 1, count: 1 });
  });

  it('un invité déconnecté pendant le lancement reçoit le désavantage à la reconnexion', async () => {
    const { sessions, hub } = await game(2);
    const [a, b] = sessions;
    await finish(sessions, 1);
    (hub as LocalHub).setConnected(1, false);
    await flush();
    expect(a.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(true);
    await flush();
    expect(b.phase).toBe('over'); // n'a rien reçu
    (hub as LocalHub).setConnected(1, true);
    await flush(80);
    expect(b.state.gameId).toBe(a.state.gameId);
    sameEverywhere(sessions);
    expect(b.handicap!.p).toBe(1);
    expect(b.myCatalog!.pieces).toHaveLength(TOTAL - 1);
  });

  it('la revanche avec désavantage est refusée sans gagnant ou avec retour au salon', async () => {
    const { sessions } = await game(2);
    const [a] = sessions;
    expect(a.nextHandicap).toBeNull(); // partie en cours
    expect(a.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(false);
    await finish(sessions, 0);
    expect(a.startNewGame(undefined, undefined, true, undefined, undefined, true)).toBe(false);
  });
});

describe('désavantage : un seul téléphone', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('contre le robot : s’il gagne, c’est lui qui a la pièce en moins, et il se place sans elle', async () => {
    vi.stubGlobal('window', globalThis);
    const gameId = newGameId();
    const names = ['Moi', 'Robot'];
    const human = new PlayerSession(freshState('bot', 0, 'Moi', gameId, CLASSIC_SET, cfg, names), null, '', seededRandom(3));
    const bot = new PlayerSession(freshState('bot', 1, 'Robot', gameId, CLASSIC_SET, cfg, names), null, '', seededRandom(4));
    const [ta, tb] = createLocalPair();
    human.attach(ta);
    bot.attach(tb);
    await placeAll([human, bot], 80);
    await finish([human, bot], 1); // le robot gagne (le test joue à sa place)
    expect(human.startNewGame(undefined, undefined, false, undefined, undefined, true)).toBe(true);
    await flush();
    expect(bot.handicap).toEqual(human.handicap);
    expect(human.handicap!.p).toBe(1);
    const stop = driveBot(bot, 0);
    try {
      await new Promise((r) => setTimeout(r, 120)); // le robot se place 50 ms après le passage en placement
      await flush(20);
      expect(bot.state.ready).toBe(true);
      expect(bot.state.placement).toHaveLength(TOTAL - 1);
      expect(bot.state.placement.some((p) => human.handicap!.ids.includes(p.pieceId))).toBe(false);
      expect(human.setPlacement(human.randomMyPlacement(seededRandom(9)))).toBe(true);
      expect(human.markReady()).toBe(true);
      await flush(20);
      expect(human.phase).toBe('playing');
      expect(human.piecesOf(1)).toHaveLength(TOTAL - 1);
    } finally {
      stop();
    }
  });

  it('se passer le téléphone : le désavantage suit la revanche sur les deux sessions', async () => {
    const gameId = newGameId();
    const names = ['Léa', 'Max'];
    const a = new PlayerSession(freshState('local', 0, 'Léa', gameId, CLASSIC_SET, cfg, names), null, '', seededRandom(6));
    const b = new PlayerSession(freshState('local', 1, 'Max', gameId, CLASSIC_SET, cfg, names), null, '', seededRandom(7));
    const [ta, tb] = createLocalPair();
    a.attach(ta);
    b.attach(tb);
    await placeAll([a, b], 90);
    await finish([a, b], 1);
    await rematch([a, b], true, 95);
    expect(a.handicap).toEqual(b.handicap);
    expect(b.state.placement).toHaveLength(TOTAL - 1);
    expect(a.state.placement).toHaveLength(TOTAL);
    await finish([a, b], 1);
    expect(a.nextHandicap).toEqual({ p: 1, count: 2 });
  });
});

describe('désavantage : sauvegarde et historique', () => {
  it('ancienne sauvegarde sans champ = aucun désavantage ; le désavantage survit à la sauvegarde ; abîmé = ignorée', () => {
    const store = memoryStore();
    const st = freshState('local', 0, 'Léa', newGameId(), CLASSIC_SET, cfg, ['Léa', 'Max']);
    const old = { ...st } as Record<string, unknown>;
    delete old.handicap;
    store.setItem('k', JSON.stringify(old));
    const s1 = PlayerSession.load(store, 'k')!;
    expect(s1).not.toBeNull();
    expect(s1.handicap).toBeNull();
    expect(s1.piecesOf(0)).toHaveLength(TOTAL);

    store.setItem('k', JSON.stringify({ ...st, handicap: { p: 0, ids: ['carre.rouge.1', 'tri1.bleu.1'] } }));
    const s2 = PlayerSession.load(store, 'k')!;
    expect(s2.handicap).toEqual({ p: 0, ids: ['carre.rouge.1', 'tri1.bleu.1'] });
    expect(s2.myCatalog!.pieces).toHaveLength(TOTAL - 2);

    store.setItem('k', JSON.stringify({ ...st, handicap: { p: 0, ids: ['zzz.rouge.1'] } }));
    expect(PlayerSession.load(store, 'k')).toBeNull();
    store.setItem('k', JSON.stringify({ ...st, handicap: { p: 3, ids: ['carre.rouge.1'] } }));
    expect(PlayerSession.load(store, 'k')).toBeNull();
  });

  it('l’historique garde le désavantage, la revue le retrouve, la liste le mentionne', async () => {
    const store = memoryStore();
    const recorder = new HistoryRecorder(store, () => 1_700_000_000_000);
    const { sessions } = await game(2);
    await finish(sessions, 0);
    await rematch(sessions, true, 20);
    const off = recorder.watch([sessions[1]]);
    await finish(sessions, 1);
    off();
    const file = loadHistory(store);
    expect(file.games).toHaveLength(1);
    const g = file.games[0];
    expect(g.hc).toEqual(sessions[0].handicap);
    expect(modeLabel(g)).toContain('désavantage : Ana, 1 pièce de moins');
    const replay = replaySession(g, file.sets[g.set], g.me, g.log.length);
    expect(replay.handicap).toEqual(g.hc);
    expect(replay.piecesOf(0)).toHaveLength(TOTAL - 1);
    expect(replay.winner).toBe(1);
    // ancienne partie enregistrée sans le champ : lue sans désavantage
    const raw = JSON.parse(store.getItem('bb.hist')!);
    delete raw.games[0].hc;
    store.setItem('bb.hist', JSON.stringify(raw));
    const g2 = loadHistory(store).games[0];
    expect(g2.hc).toBeUndefined();
    expect(modeLabel(g2)).not.toContain('désavantage');
    // désavantage abîmé (pièce absente du jeu) : partie ignorée
    raw.games[0].hc = { p: 0, ids: ['zzz.rouge.1'] };
    store.setItem('bb.hist', JSON.stringify(raw));
    expect(loadHistory(store).games).toHaveLength(0);
  });
});
