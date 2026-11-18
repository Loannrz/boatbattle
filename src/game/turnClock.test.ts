/**
 * Chrono de tour : tour passé quand le temps est écoulé (2 à 3 joueurs), pause pendant un coup en
 * attente, chrono désactivé, Gel / Saut / Diversion / Silence, réglage de l'hôte chez l'invité,
 * rejet d'un « passer » venu d'un autre joueur, sauvegarde et reconnexion, robot jamais chronométré.
 * Les minuteurs et l'horloge sont simulés (fake timers).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, attackerAt, catalogOf, placementParts, randomPlacement, seededRandom, type GameModeId, type Placement } from '../engine';
import { parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type Mode, type SessionEvent } from './session';
import { createLocalHub, createLocalPair, type LocalTransport } from './transport';
import { TURN_LIMITS, sanitizeTurnLimit } from './turnClock';

const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
const sec = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);
const flush = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function events(s: PlayerSession): SessionEvent[] {
  const out: SessionEvent[] = [];
  s.onEvent((e) => out.push(e));
  return out;
}

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** Hôte + invités reliés en mémoire ; partie lancée, tout le monde prêt ; `first` commence ; chrono réglé par l'hôte. */
async function game(n: number, limit: number, first = 0, gameMode?: GameModeId) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const hostRandom = (() => {
    let used = false;
    const rng = seededRandom(5);
    return () => (used ? rng() : ((used = true), (first + 0.5) / n));
  })();
  const store = memoryStore();
  const sessions: PlayerSession[] = [];
  sessions.push(new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg, undefined, limit, gameMode), store, 'bb.online', hostRandom));
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
  await flush();
  expect(sessions[0].launch()).toBe(true);
  await flush();
  for (let i = 1; i < n; i++) sessions[i].acceptProposedSet();
  await flush();
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(cat, { random: seededRandom(10 + i) }));
    expect(s.markReady()).toBe(true);
  });
  await flush();
  for (const s of sessions) expect(s.phase).toBe('playing');
  return { sessions, hub, store };
}

const turn = (s: PlayerSession) => s.attackerOf(s.state.log.length);
const kinds = (s: PlayerSession) => s.state.log.map((e) => `${e.by}:${e.action.kind === 'spell' ? e.action.spell : e.action.kind}`);

describe('chrono de tour : valeurs et protocole', () => {
  it('seules les durées proposées sont acceptées, sinon désactivé', () => {
    expect(TURN_LIMITS).toEqual([0, 30, 60, 90, 120]);
    expect(sanitizeTurnLimit(60)).toBe(60);
    for (const bad of [45, -1, '30', null, undefined, NaN]) expect(sanitizeTurnLimit(bad)).toBe(0);
  });

  it('le message newgame et le sync refusent une durée inconnue ; une action « passer » n’est jamais une action à résoudre', () => {
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: null, limit: 45 })).toBeNull();
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: null, limit: 90 })).toMatchObject({ limit: 90 });
    expect(parseMessage({ t: 'action', n: 0, target: 1, action: { kind: 'pass' } })).toBeNull();
    expect(parseMessage({ t: 'turn', turn: { n: 0, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'pass' } } })).not.toBeNull();
    expect(parseMessage({ t: 'turn', turn: { n: 0, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'claim', ok: true } } })).toBeNull();
    expect(parseMessage({ t: 'pause', n: 3, on: true })).toEqual({ t: 'pause', n: 3, on: true });
    expect(parseMessage({ t: 'pause', n: 3, on: 'oui' })).toBeNull();
  });
});

describe('chrono de tour : le temps est écoulé', () => {
  it('à deux joueurs : le tour passe à l’autre, sans aucune action, et tous le voient', async () => {
    const { sessions: [a, b], } = await game(2, 30);
    const evA = events(a);
    const evB = events(b);
    expect(a.isMyTurn).toBe(true);
    await sec(25);
    expect(a.state.log.length).toBe(0);
    await sec(6);
    await flush();
    for (const s of [a, b]) {
      expect(s.state.log.length).toBe(1);
      expect(s.state.log[0]).toMatchObject({ n: 0, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'pass' } });
    }
    expect(b.isMyTurn).toBe(true);
    expect(evA.filter((e) => e.type === 'timeout')).toHaveLength(1);
    expect(evB.filter((e) => e.type === 'timeout')).toHaveLength(1);
    // le chrono de l'autre repart de zéro
    expect(b.clockInfo?.ms).toBeGreaterThan(28_000);
    expect(a.clockInfo?.player).toBe(1);
  });

  it('à trois joueurs : la rotation avance 0 → 1 → 2 → 0 avec des tours passés, un seul passage par tour', async () => {
    const { sessions: [a, b, c] } = await game(3, 30);
    await sec(31);
    await flush();
    expect(turn(a)).toBe(1);
    await sec(31);
    await flush();
    expect(turn(c)).toBe(2);
    await sec(31);
    await flush();
    for (const s of [a, b, c]) {
      expect(kinds(s)).toEqual(['0:pass', '1:pass', '2:pass']);
      expect(turn(s)).toBe(0);
    }
    expect(a.state.spells).toEqual([]); // un tour passé ne rapporte pas de sort
  });

  it('chacun voit le temps restant du joueur actif, décompté depuis la réception du début du tour', async () => {
    const { sessions: [a, b, c] } = await game(3, 60);
    await sec(20);
    for (const s of [a, b, c]) {
      expect(s.clockInfo?.player).toBe(0);
      expect(s.clockInfo!.ms).toBeGreaterThan(38_000);
      expect(s.clockInfo!.ms).toBeLessThan(41_000);
      expect(s.clockInfo!.paused).toBe(false);
    }
  });

  it('chrono désactivé : comportement inchangé, aucun tour passé même après des heures', async () => {
    const { sessions: [a, b, c] } = await game(3, 0);
    for (const s of [a, b, c]) expect(s.clockInfo).toBeNull();
    await sec(3 * 3600);
    await flush();
    for (const s of [a, b, c]) expect(s.state.log.length).toBe(0);
    expect(a.shoot({ side: 'top', index: 1 }, 1)).toBe(true);
    await flush();
    expect(b.isMyTurn).toBe(true);
    expect(kinds(c)).toEqual(['0:shot']);
  });

  it('un tir normal remet le chrono du joueur suivant à zéro ; l’ancien minuteur ne passe rien', async () => {
    const { sessions: [a, b, c] } = await game(3, 30);
    await sec(20);
    expect(a.shoot({ side: 'top', index: 1 }, 1)).toBe(true);
    await flush();
    await sec(20); // 40 s depuis le début : le chrono du premier tour aurait expiré
    expect(kinds(a)).toEqual(['0:shot']);
    expect(b.isMyTurn).toBe(true);
    await sec(11);
    await flush();
    expect(kinds(c)).toEqual(['0:shot', '1:pass']);
  });
});

describe('chrono de tour : pause pendant un coup en attente', () => {
  it('pas de passage tant qu’une action envoyée attend la réponse de la cible ; les autres voient la pause', async () => {
    const { sessions: [a, b, c], hub } = await game(3, 30);
    hub.ports[1].dropOutgoing = true; // la cible reçoit le coup mais sa réponse n'arrive pas
    expect(a.shoot({ side: 'top', index: 1 }, 1)).toBe(true);
    await flush();
    expect(a.state.pending).not.toBeNull();
    await sec(120);
    await flush();
    expect(a.state.log.length).toBe(0);
    expect(a.clockInfo?.paused).toBe(true);
    expect(c.clockInfo?.paused).toBe(true);
    const frozenMs = c.clockInfo!.ms;
    await sec(30);
    expect(c.clockInfo!.ms).toBe(frozenMs);
    // la réponse finit par arriver : le tour est joué normalement
    hub.ports[1].dropOutgoing = false;
    a.resendPending();
    await flush();
    expect(kinds(a)).toEqual(['0:shot']);
    expect(b.state.log[0].action.kind).toBe('shot'); // (B, lui, a déjà vu passer son propre temps pendant que sa réponse était perdue)
    expect(a.clockInfo?.player).toBe(1);
    expect(a.clockInfo?.paused).toBe(false);
  });
});

describe('chrono de tour : Gel, Saut, Diversion, Silence', () => {
  it('Gel : le lanceur rejoue avec un chrono neuf ; s’il le laisse expirer, la cible gelée est sautée', async () => {
    const { sessions: [a, b, c] } = await game(3, 30);
    await sec(20);
    a.state.spells.push('freeze');
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(turn(a)).toBe(0); // le Gel ne prend pas le tour
    expect(a.clockInfo!.ms).toBeGreaterThan(29_000); // chrono neuf
    await sec(25); // 45 s depuis le début, mais 25 s depuis le Gel
    expect(a.state.log.length).toBe(1);
    await sec(6);
    await flush();
    // temps écoulé : B (gelé) saute son tour, C joue
    for (const s of [a, b, c]) {
      expect(kinds(s)).toEqual(['0:freeze', '0:pass']);
      expect(turn(s)).toBe(2);
      expect(s.frozenAt(s.state.log.length)).toEqual([]);
    }
  });

  it('Saut : le joueur suivant saute ; le tour passé de celui qui joue ensuite reprend la rotation normale', async () => {
    const { sessions: [a, b, c] } = await game(3, 30);
    a.state.spells.push('skip');
    expect(a.cast('skip')).toBe(true);
    await flush();
    expect(turn(c)).toBe(2); // B saute
    await sec(31);
    await flush();
    for (const s of [a, b, c]) {
      expect(kinds(s)).toEqual(['0:skip', '2:pass']);
      expect(turn(s)).toBe(0);
    }
  });

  it('Gel à deux : la cible gelée saute son tour, le lanceur garde la main avec un chrono neuf', async () => {
    const { sessions: [a, b] } = await game(2, 30);
    await sec(10);
    a.state.spells.push('freeze');
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(a.clockInfo!.ms).toBeGreaterThan(28_000);
    await sec(31);
    await flush();
    expect(kinds(b)).toEqual(['0:freeze', '0:pass']);
    expect(a.isMyTurn).toBe(true); // B était gelé : il a sauté son tour
    expect(a.clockInfo!.ms).toBeGreaterThan(28_000);
  });

  it('déclaration juste (règle « le joueur rejoue ») : le chrono repart', async () => {
    const { sessions: [a, b] } = await game(2, 30);
    await sec(25);
    // un tir ordinaire passe la main : sans le chrono neuf de B, B passerait trop tôt
    expect(a.shoot({ side: 'top', index: 0 }, 1)).toBe(true);
    await flush();
    await sec(25);
    expect(b.state.log.length).toBe(1);
    expect(b.clockInfo!.ms).toBeLessThan(6_000);
  });

  it('Diversion : l’obligation qui pesait sur le joueur qui passe est consommée, le suivant est libre', async () => {
    const { sessions: [a, b, c] } = await game(3, 30);
    a.state.spells.push('divert');
    expect(a.cast('divert', { who: 2 })).toBe(true);
    await flush();
    expect(b.forcedTarget).toBe(2); // B doit viser C
    await sec(31);
    await flush();
    expect(kinds(c)).toEqual(['0:divert', '1:pass']);
    expect(turn(c)).toBe(2);
    expect(c.forcedTarget).toBeNull();
    expect(c.targetBlocked(0)).toBeNull();
  });

  it('Silence : un tour passé lève le silence du joueur qui passe', async () => {
    const { sessions: [a, b] } = await game(2, 30);
    b.state.silenced = true; // B a été réduit au silence pour son prochain tour
    await sec(31);
    await flush(); // A passe
    expect(b.isMyTurn).toBe(true);
    expect(b.state.silenced).toBe(true);
    await sec(31);
    await flush(); // B passe
    expect(b.state.silenced).toBe(false);
    expect(a.isMyTurn).toBe(true);
  });
});

describe('chrono de tour : réglage de l’hôte', () => {
  it('l’hôte impose son chrono aux invités (avant d’accepter le jeu, puis pendant la partie)', async () => {
    const hub = createLocalHub(3);
    const host = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, cfg, undefined, 90), null, '', seededRandom(1));
    const g1 = new PlayerSession(freshState('online', 1, 'Bo', '', null), null, '', seededRandom(2));
    const g2 = new PlayerSession(freshState('online', 2, 'Cy', '', null), null, '', seededRandom(3));
    [host, g1, g2].forEach((s, i) => s.attach(hub.ports[i]));
    await flush();
    expect(host.launch()).toBe(true);
    await flush();
    expect(g1.state.turnLimit).toBe(90);
    expect(g2.state.turnLimit).toBe(90);
    expect(g1.state.proposedSet).not.toBeNull(); // l'écran d'acceptation affiche aussi le chrono
  });

  it('un invité n’obéit qu’à son hôte et ne change plus de chrono une fois prêt', async () => {
    const { sessions: [a, b] } = await game(2, 60);
    expect(b.state.turnLimit).toBe(60);
    b.receive({ t: 'sync', v: 5, fp: 'x', gameId: 'g', me: 0, name: 'A', ready: false, firstPlayer: null, log: [], pending: null, set: null, setHash: null, limit: 30 }, 0);
    expect(b.state.turnLimit).toBe(60);
    expect(a.state.turnLimit).toBe(60);
  });

  it('la revanche reprend le chrono de l’hôte, y compris chez les invités', async () => {
    const { sessions: [a, b] } = await game(2, 30);
    a.startNewGame(undefined, cfg, false, 120);
    await flush();
    expect(a.state.turnLimit).toBe(120);
    expect(b.state.turnLimit).toBe(120);
  });
});

describe('chrono de tour : « passer » forgé', () => {
  it('un « passer » envoyé par un autre joueur que le joueur actif est rejeté', async () => {
    const { sessions: [a, b], hub } = await game(3, 60);
    const evA = events(a);
    // C prétend passer à la place de A (qui est le joueur actif)
    hub.ports[2].send({ t: 'turn', turn: { n: 0, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'pass' } } }, 'all');
    // C prétend passer son propre tour alors que ce n'est pas le sien
    hub.ports[2].send({ t: 'turn', turn: { n: 0, by: 2, target: 2, action: { kind: 'pass' }, result: { kind: 'pass' } } }, 'all');
    await flush();
    expect(a.state.log.length).toBe(0);
    expect(b.state.log.length).toBe(0);
    expect(evA.some((e) => e.type === 'error')).toBe(true);
    expect(turn(a)).toBe(0);
  });

  it('un « passer » est refusé quand le chrono est désactivé dans la partie', async () => {
    const { sessions: [a, b], hub } = await game(2, 0);
    hub.ports[0].send({ t: 'turn', turn: { n: 0, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'pass' } } }, 'all');
    await flush();
    expect(b.state.log.length).toBe(0);
    expect(a.isMyTurn).toBe(true);
  });

  it('un « passer » dont la cible n’est pas l’auteur est refusé', async () => {
    const { sessions: [, b], hub } = await game(3, 60);
    hub.ports[0].send({ t: 'turn', turn: { n: 0, by: 0, target: 1, action: { kind: 'pass' }, result: { kind: 'pass' } } }, 'all');
    await flush();
    expect(b.state.log.length).toBe(0);
  });
});

describe('chrono de tour : sauvegarde et reconnexion', () => {
  it('le chrono survit à la sauvegarde : il continue là où il en était, sans repartir de zéro', async () => {
    const { sessions: [a, b], store } = await game(2, 60);
    await sec(40);
    a.persist();
    const loaded = PlayerSession.load(store, 'bb.online')!;
    expect(loaded.state.turnLimit).toBe(60);
    expect(loaded.state.clock?.n).toBe(0);
    expect(loaded.clockInfo!.ms).toBeGreaterThan(19_000);
    expect(loaded.clockInfo!.ms).toBeLessThan(20_500);
    // reprise : l'ancienne session est abandonnée, la rechargée prend la suite et ne passe qu'une fois
    a.detach();
    (a as unknown as { stopClockTimer(): void }).stopClockTimer();
    loaded.attach(createLocalPair()[0]); // lien sans interlocuteur : le tour est passé en local
    await sec(19);
    expect(loaded.state.log.length).toBe(0);
    await sec(2);
    expect(loaded.state.log.map((e) => e.action.kind)).toEqual(['pass']);
    await sec(300);
    expect(loaded.state.log.length).toBe(1); // l'autre joueur n'est pas chronométré par ce téléphone
    void b;
  });

  it('un chrono déjà écoulé à la reprise passe le tour tout de suite, une seule fois', async () => {
    const { sessions: [a], store } = await game(2, 30);
    await sec(10);
    a.persist();
    (a as unknown as { stopClockTimer(): void }).stopClockTimer();
    await sec(600); // app en arrière-plan ou fermée pendant 10 minutes
    const loaded = PlayerSession.load(store, 'bb.online')!;
    expect(loaded.clockInfo!.ms).toBe(0);
    loaded.attach(createLocalPair()[0]);
    await flush();
    expect(loaded.state.log.map((e) => e.action.kind)).toEqual(['pass']);
    await sec(600);
    expect(loaded.state.log.length).toBe(1);
  });

  it('resumeClock arme le minuteur d’une partie rechargée, même sans aucune connexion', async () => {
    const { sessions: [a], store } = await game(2, 30);
    await sec(10);
    a.persist();
    (a as unknown as { stopClockTimer(): void }).stopClockTimer();
    const loaded = PlayerSession.load(store, 'bb.online')!;
    expect(loaded.state.log.length).toBe(0);
    loaded.resumeClock(); // pas d'attach : hors ligne
    await sec(21);
    expect(loaded.state.log.map((e) => e.action.kind)).toEqual(['pass']);
  });

  it('un tour passé pendant une coupure est rattrapé à la reconnexion, sans doublon', async () => {
    const { sessions: [a, b, c], hub } = await game(3, 30, 1);
    expect(turn(a)).toBe(1);
    hub.setConnected(1, false); // B perd la connexion (écran verrouillé)
    await sec(31);
    await flush();
    expect(kinds(b)).toEqual(['1:pass']); // B passe en local
    expect(a.state.log.length).toBe(0);
    hub.setConnected(1, true);
    await flush();
    await sec(5);
    for (const s of [a, b, c]) {
      expect(kinds(s)).toEqual(['1:pass']);
      expect(turn(s)).toBe(2);
    }
    // C n'a pas encore dépassé son temps : pas de passage en double
    expect(c.state.log.length).toBe(1);
    await sec(31);
    await flush();
    for (const s of [a, b, c]) expect(kinds(s)).toEqual(['1:pass', '2:pass']);
  });
});

describe('chrono de tour : robot et un seul téléphone', () => {
  async function pair(mode: Mode, limit: number) {
    const [ta, tb] = createLocalPair();
    const names = ['Moi', mode === 'bot' ? 'Robot' : 'Léa'];
    const a = new PlayerSession(freshState(mode, 0, names[0], 'g1', CLASSIC_SET, cfg, names, limit), null, '', () => 0.1);
    const b = new PlayerSession(freshState(mode, 1, names[1], 'g1', CLASSIC_SET, cfg, names, limit), null, '', () => 0.1);
    a.attach(ta);
    b.attach(tb);
    for (const [i, s] of [a, b].entries()) {
      s.setPlacement(randomPlacement(cat, { random: seededRandom(30 + i) }));
      s.markReady();
    }
    await flush();
    expect(a.phase).toBe('playing');
    return { a, b };
  }

  it('contre le robot : jamais chronométré, seul le joueur humain l’est', async () => {
    const { a, b } = await pair('bot', 30);
    expect(a.clockAppliesTo(0)).toBe(true);
    expect(a.clockAppliesTo(1)).toBe(false);
    expect(b.clockAppliesTo(1)).toBe(false);
    expect(a.clockInfo?.player).toBe(0);
    expect(b.clockInfo?.player).toBe(0); // affichage seulement : le robot ne passe jamais
    expect(a.shoot({ side: 'top', index: 1 }, 1)).toBe(true);
    await flush();
    expect(b.isMyTurn).toBe(true);
    expect(a.clockInfo).toBeNull();
    expect(b.clockInfo).toBeNull();
    await sec(3600); // le robot ne joue pas ici : aucun passage automatique à sa place
    await flush();
    expect(b.state.log.length).toBe(1);
    expect(a.state.log.length).toBe(1);
  });

  it('un seul téléphone : le chrono est suspendu pendant l’écran de passage puis repart de zéro', async () => {
    const { a, b } = await pair('local', 30);
    expect(a.isMyTurn).toBe(true);
    a.setClockHold(true); // écran de passage affiché
    b.setClockHold(true);
    await sec(300);
    await flush();
    expect(a.state.log.length).toBe(0);
    await sec(1);
    a.setClockHold(false); // le joueur a fermé l'écran de passage
    expect(a.clockInfo!.ms).toBe(30_000);
    await sec(29);
    expect(a.state.log.length).toBe(0);
    await sec(2);
    await flush();
    expect(a.state.log.map((e) => e.action.kind)).toEqual(['pass']);
    expect(b.state.log.map((e) => e.action.kind)).toEqual(['pass']);
    expect(attackerAt(0, a.state.log, 1, undefined, 2)).toBe(1);
  });

  it('sans chrono réglé : rien ne change à deux joueurs', async () => {
    const { a } = await pair('local', 0);
    await sec(3600);
    expect(a.state.log.length).toBe(0);
    expect(a.clockInfo).toBeNull();
    void (null as unknown as LocalTransport);
  });
});

describe('chrono de tour × Munitions limitées', () => {
  it('un tour passé par le chrono compte comme un passage : la partie se termine avec le bon vainqueur', async () => {
    const { sessions: [a, b] } = await game(2, 60, 0, 'ammo');
    const edge = (i: number) => ({ side: 'top' as const, index: i % 10 });
    b.state.spells.push('radar'); // B a encore une action possible : il ne passe pas tout seul
    // A tire, B coule une pièce de A (une déclaration ne coûte pas de tir), puis tout le monde vide son chargeur
    expect(a.shoot(edge(0), 1)).toBe(true);
    await flush();
    const sunk = a.mySunk;
    const p: Placement = a.state.placement.find((x) => !sunk.has(x.pieceId))!;
    const def = cat.pieces.find((d) => d.id === p.pieceId)!;
    expect(b.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) }, 0)).toBe(true);
    await flush();
    for (let i = 0; i < 40 && (a.ammoOf() !== 0 || b.ammoOf() !== 0); i++) {
      const s = a.isMyTurn ? a : b;
      expect(s.shoot(edge(i), s === a ? 1 : 0)).toBe(true);
      await flush();
    }
    expect(a.ammoOf()).toBe(0);
    expect(b.ammoOf()).toBe(0);
    // A (sans rien à faire) passe tout seul ; B garde la main avec son sort et laisse le chrono courir
    expect(b.isMyTurn).toBe(true);
    expect(b.phase).toBe('playing');
    await sec(61);
    await flush();
    expect(b.state.log[b.state.log.length - 1].action.kind).toBe('pass');
    for (const s of [a, b]) {
      expect(s.phase).toBe('over');
      expect(s.outcome.reason).toBe('ammo');
      expect(s.winner).toBe(1); // B a coulé une pièce, A aucune
    }
  });
});
