/**
 * Blitz : chrono imposé de 15 s, sorts activés d'office et 2 sorts de départ, victoire au 2e coulé (ou
 * dernier à flot), à 2, 3 et 4 joueurs, contextes, messages réseau, sauvegarde et reconnexion,
 * revanche, robot, historique. Minuteurs simulés pour le chrono.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { MODE_PARAMS, modeAllowed, modeDef, outcomeOf, rankingOf, resolveMode, turnLimitFor, type ModeTurn } from '../engine';
import { driveBot } from './bot';
import { HistoryRecorder } from './history';
import { parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId } from './session';
import { MemStore, cfg, current, flush, modeGame, noSpells, pairGame, ready, send, shootSomewhere, sink } from './modeTestKit';

const sec = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Blitz : fiche et règles imposées', () => {
  it('valeurs dans MODE_PARAMS, fiche complète, tous contextes de 2 à 4 joueurs', () => {
    expect(MODE_PARAMS.blitzClock).toBe(15);
    expect(MODE_PARAMS.blitzSpells).toBe(2);
    expect(MODE_PARAMS.blitzTarget).toBe(2);
    const d = modeDef('blitz');
    expect(d.id).toBe('blitz');
    expect(d.rules.length).toBeGreaterThan(2);
    expect(d.sees.length).toBeGreaterThan(0);
    expect(d.goal).toMatch(/2 pièces/);
    for (const ctx of ['online', 'local', 'bot'] as const) expect(modeAllowed('blitz', ctx, 2)).toBe(true);
    expect(modeAllowed('blitz', 'online', 3)).toBe(true);
    expect(modeAllowed('blitz', 'online', 4)).toBe(true);
    expect(resolveMode('blitz', 'bot')).toBe('blitz');
    expect(turnLimitFor('blitz', 0)).toBe(15);
    expect(turnLimitFor('blitz', 120)).toBe(15);
    expect(turnLimitFor('standard', 60)).toBe(60);
  });

  it('chrono de 15 s chez tous, quel que soit le réglage de l’hôte ; le réseau ne transporte que le réglage', async () => {
    for (const limit of [0, 60]) {
      const { sessions } = await modeGame(3, 'blitz', { limit });
      for (const s of sessions) {
        expect(s.gameMode).toBe('blitz');
        expect(s.turnLimit).toBe(15);
        expect(s.clockAppliesTo(1)).toBe(true);
      }
      expect(sessions[0].state.turnLimit).toBe(limit); // réglage de l'hôte gardé tel quel (sync, annonce)
      expect(sessions[0].clockInfo!.ms).toBeLessThanOrEqual(15_000);
      expect(sessions[0].clockInfo!.ms).toBeGreaterThan(13_000);
    }
  });

  it('sorts activés d’office et 2 sorts de départ pour chacun, tirés parmi ceux de la partie', async () => {
    const { sessions, events } = await modeGame(4, 'blitz', { spellCfg: noSpells });
    for (const [i, s] of sessions.entries()) {
      expect(s.state.spellCfg.enabled).toBe(true);
      expect(s.state.spells).toHaveLength(2);
      for (const id of s.state.spells) expect(s.spellPool).toContain(id);
      expect(events[i].filter((e) => e.type === 'spell-gained')).toHaveLength(2); // annoncé à soi seul
    }
    // en Standard, rien n'est donné
    const std = await modeGame(2, 'standard', { spellCfg: noSpells });
    for (const s of std.sessions) {
      expect(s.state.spellCfg.enabled).toBe(false);
      expect(s.state.spells).toHaveLength(0);
    }
  });

  it('un invité impose les sorts même si l’hôte envoie une configuration sans sorts', async () => {
    const guest = new PlayerSession(freshState('online', 1, 'Bo', '', null));
    send(guest, 0, { t: 'sync', v: 12, fp: (await import('./protocol')).appFingerprint(), gameId: 'g1', me: 0, name: 'Ana', ready: false, firstPlayer: null, log: [], pending: null, set: CLASSIC_SET, setHash: null, cfg: noSpells, mode: 'blitz', limit: 0, players: ['Ana', 'Bo'], launched: false });
    expect(guest.state.gameMode).toBe('blitz');
    expect(guest.state.spellCfg.enabled).toBe(true);
    expect(guest.turnLimit).toBe(15);
  });
});

describe('Blitz : victoire et classement', () => {
  it('à deux : le premier qui coule 2 pièces gagne tout de suite', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'blitz');
    expect(sink(a, b)).toBe(true);
    await flush();
    expect(a.winner).toBeNull();
    expect(sink(b, a)).toBe(true);
    await flush();
    expect(sink(a, b)).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(s.phase).toBe('over');
      expect(s.winner).toBe(0);
      expect(s.outcome.reason).toBe('race');
      expect(s.ranking).toEqual([0, 1]);
      expect(s.isWinner(0)).toBe(true);
      expect(s.isWinner(1)).toBe(false);
    }
  });

  it('à trois et à quatre : sur n’importe quelles grilles, classement par pièces coulées', async () => {
    for (const n of [3, 4]) {
      const { sessions } = await modeGame(n, 'blitz');
      const [a, b, c] = sessions;
      expect(sink(a, b)).toBe(true); // A : 1
      await flush();
      expect(sink(b, c)).toBe(true); // B : 1
      await flush();
      for (let i = 2; i < n; i++) {
        expect(shootSomewhere(sessions[i], 0)).toBe(true);
        await flush();
      }
      expect(sink(a, c)).toBe(true); // A : 2, sur une autre grille
      await flush();
      for (const s of sessions) {
        expect(s.winner).toBe(0);
        expect(s.ranking[0]).toBe(0);
        expect(s.ranking[1]).toBe(1); // B a coulé une pièce
      }
      expect(shootSomewhere(b, 2)).toBe(false); // plus aucun coup
    }
  });

  it('un bouclier brisé ne compte pas ; le dernier à flot gagne aussi ; égalités départagées', () => {
    const claim = (by: number, target: number, extra: Record<string, unknown> = {}): ModeTurn => ({ by: by as PlayerIndex, target: target as PlayerIndex, action: { kind: 'claim' }, result: { kind: 'claim', ok: true, ...extra } });
    // deux boucliers brisés par A : pas de victoire
    expect(outcomeOf('blitz', [claim(0, 1, { shield: true }), claim(0, 1, { shield: true })], 2).over).toBe(false);
    expect(outcomeOf('blitz', [claim(0, 1, { shield: true }), claim(0, 1), claim(0, 1)], 2)).toMatchObject({ over: true, winner: 0, reason: 'race' });
    // élimination de tous les autres avant la 2e pièce : le dernier à flot gagne
    const log = [claim(1, 0, { eliminated: true })];
    expect(outcomeOf('blitz', log, 2)).toMatchObject({ over: true, winner: 1, reason: 'last' });
    // à 3 : C gagne la course ; A et B ont 1 coulée chacun, B en a perdu moins → B 2e
    const race = [claim(0, 2), claim(1, 0), claim(2, 0), claim(2, 1)];
    expect(rankingOf('blitz', race, 3)).toEqual([2, 1, 0]);
  });
});

describe('Blitz : chrono et sorts', () => {
  it('15 s écoulées : le tour passe chez tous, même avec un hôte réglé sans chrono', async () => {
    const { sessions, errors } = await modeGame(3, 'blitz', { limit: 0 });
    await sec(14);
    for (const s of sessions) expect(s.state.log.length).toBe(0);
    await sec(1.5);
    await flush();
    for (const s of sessions) {
      expect(s.state.log.map((e) => e.action.kind)).toEqual(['pass']);
      expect(s.attackerOf(1)).toBe(1);
    }
    expect(errors.flat()).toEqual([]);
  });

  it('un sort de départ se lance ; Gel rend un chrono neuf ; un tour passé ne fait gagner aucun sort', async () => {
    const { sessions: [a, b, c], errors } = await modeGame(3, 'blitz', { spellCfg: { ...cfg, pool: ['radar', 'freeze'], everyTurns: 1 } });
    expect(a.state.spells).toHaveLength(2);
    a.state.spells = ['freeze', 'radar'];
    await sec(10);
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(a.clockInfo!.ms).toBeLessThan(6_000); // Blitz : le temps restant est repris après un Gel
    expect(a.clockInfo!.ms).toBeGreaterThan(3_000);
    expect(a.cast('radar', { axis: 'row', index: 3 }, undefined, 2)).toBe(true);
    await flush();
    expect(a.state.spells.length).toBe(1); // everyTurns = 1 : un sort gagné pour le radar (le Gel ne compte pas)
    // B est gelé : C joue ; il laisse passer son temps et ne gagne rien
    expect(c.isMyTurn).toBe(true);
    const before = c.state.spells.length;
    await sec(16);
    await flush();
    expect(c.state.spells.length).toBe(before);
    expect(b.state.log.at(-1)!.action.kind).toBe('pass');
    expect(errors.flat()).toEqual([]);
  });
});

describe('Blitz : réseau, sauvegarde, reconnexion, revanche', () => {
  it('messages invalides refusés : chrono inconnu, « passer » d’un autre joueur', async () => {
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: null, mode: 'blitz', limit: 15 })).toBeNull(); // le réseau ne porte jamais 15
    expect(parseMessage({ t: 'newgame', gameId: 'g', set: null, mode: 'blitz', limit: 0 })).toMatchObject({ mode: 'blitz', limit: 0 });
    const { sessions: [a, b, c], errors } = await modeGame(3, 'blitz');
    // C prétend passer alors que c'est à A de jouer
    send(b, 2, { t: 'turn', turn: { n: 0, by: 2, target: 2, action: { kind: 'pass' }, result: { kind: 'pass' } } });
    expect(b.state.log).toHaveLength(0);
    expect(errors[1].some((m) => /mauvais joueur/.test(m))).toBe(true);
    expect(a.state.log).toHaveLength(0);
    expect(c.state.log).toHaveLength(0);
  });

  it('sauvegarde : sorts de départ et chrono gardés ; reconnexion : tour passé hors ligne rattrapé sans doublon', async () => {
    const stores = [new MemStore(), new MemStore(), new MemStore()];
    const { sessions: [a, b, c], hub } = await modeGame(3, 'blitz', { stores, first: 1 });
    const spells = [...b.state.spells];
    const back = PlayerSession.load(stores[1], 'k1')!;
    expect(back.state.spells).toEqual(spells);
    expect(back.turnLimit).toBe(15);
    hub.setConnected(1, false);
    await sec(16);
    await flush();
    expect(b.state.log.map((e) => e.action.kind)).toEqual(['pass']);
    expect(a.state.log).toHaveLength(0);
    hub.setConnected(1, true);
    await flush();
    await sec(1);
    for (const s of [a, b, c]) {
      expect(s.state.log.map((e) => `${e.by}:${e.action.kind}`)).toEqual(['1:pass']);
      expect(s.state.spells.length).toBe(2); // aucun sort tiré de nouveau à la reconnexion
    }
  });

  it('revanche : nouveaux sorts de départ, chrono toujours imposé ; changement de mode à la revanche', async () => {
    const { sessions } = await modeGame(2, 'blitz');
    const [a, b] = sessions;
    sink(a, b);
    await flush();
    sink(b, a);
    await flush();
    sink(a, b);
    await flush();
    expect(a.phase).toBe('over');
    expect(a.startNewGame(undefined, cfg, false, 0, 'blitz')).toBe(true);
    await flush();
    for (const s of sessions) {
      expect(s.state.spells).toHaveLength(0);
      expect(s.gameMode).toBe('blitz');
    }
    ready(a, 1);
    b.acceptProposedSet();
    ready(b, 2);
    await flush();
    for (const s of sessions) {
      expect(s.phase).toBe('playing');
      expect(s.state.spells).toHaveLength(2);
      expect(s.turnLimit).toBe(15);
    }
    // revanche en Standard : plus de chrono, plus de sorts de départ
    expect(a.startNewGame(undefined, cfg, false, 0, 'standard')).toBe(true);
    await flush();
    for (const s of sessions) expect(s.turnLimit).toBe(0);
  });

  it('historique : le chrono enregistré est celui du Blitz', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'blitz');
    const store = new MemStore();
    const rec = new HistoryRecorder(store);
    rec.sync([a]);
    sink(a, b);
    await flush();
    sink(b, a);
    await flush();
    sink(a, b);
    await flush();
    const g = rec.sync([a])!;
    expect(g.gm).toBe('blitz');
    expect(g.tl).toBe(15);
  });
});

describe('Blitz : robot et téléphone passé', () => {
  it('contre le robot : seul l’humain est chronométré, le robot ne bloque jamais, la course se gagne', async () => {
    vi.stubGlobal('window', globalThis);
    const { a, b } = await pairGame('bot', 'blitz', { limit: 0 });
    const stop = driveBot(b, 0);
    expect(ready(a, 21)).toBe(true);
    await flush(80);
    expect(a.phase).toBe('playing');
    expect(b.state.spells).toHaveLength(2); // le robot a ses sorts, il ne les lance pas
    expect(a.turnLimit).toBe(15);
    expect(a.clockAppliesTo(0)).toBe(true);
    expect(a.clockAppliesTo(1)).toBe(false);
    for (let r = 0; r < 60 && a.phase !== 'over'; r++) {
      if (a.isMyTurn && !a.state.pending) sink(a, b);
      await flush(20);
    }
    stop();
    expect(a.phase).toBe('over');
    expect(a.winner).toBe(0);
    expect(a.outcome.reason).toBe('race');
  });

  it('un seul téléphone : chacun reçoit ses 2 sorts, le chrono de 15 s s’applique aux deux joueurs', async () => {
    const { a, b } = await pairGame('local', 'blitz');
    ready(a, 1);
    ready(b, 2);
    await flush();
    expect(a.phase).toBe('playing');
    expect(a.state.spells).toHaveLength(2);
    expect(b.state.spells).toHaveLength(2);
    expect(a.clockAppliesTo(1)).toBe(true);
    const cur = current([a, b])!;
    expect(cur.turnLimit).toBe(15);
  });

  it('mode test : pas de chrono, même en Blitz', () => {
    const st = freshState('bot', 0, 'Moi', newGameId(), CLASSIC_SET, cfg, ['Moi', 'Robot'], 0, 'blitz');
    st.sandbox = true;
    expect(new PlayerSession(st).turnLimit).toBe(0);
  });
});

describe('Blitz : le chrono imposé ne se rechargeant pas après un coup qui garde la main', () => {
  it('Gel : temps restant repris, et seul le téléphone du joueur actif fait passer le tour à l’expiration', async () => {
    const { sessions: [a, b, c], errors } = await modeGame(3, 'blitz', { spellCfg: { ...cfg, pool: ['radar', 'freeze'], everyTurns: 1 } });
    a.state.spells = ['freeze', 'radar'];
    await sec(10);
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(a.isMyTurn).toBe(true);
    expect(a.clockInfo!.ms).toBeLessThan(6_000);
    await sec(6); // les 15 s du tour sont écoulées au total : A passe, et lui seul décide
    await flush();
    expect(a.state.log.at(-1)!.action.kind).toBe('pass');
    expect(a.state.log.at(-1)!.by).toBe(0);
    expect(b.state.log.length).toBe(a.state.log.length);
    expect(c.state.log.length).toBe(a.state.log.length);
    expect(errors.flat()).toEqual([]);
  });

  it('hors Blitz, Gel repart toujours de la durée complète', async () => {
    const { sessions: [a], errors } = await modeGame(3, 'standard', { limit: 60, spellCfg: { ...cfg, pool: ['radar', 'freeze'], everyTurns: 1 } });
    a.state.spells = ['freeze', 'radar'];
    await sec(10);
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    expect(a.clockInfo!.ms).toBeGreaterThan(59_000);
    expect(errors.flat()).toEqual([]);
  });
});
