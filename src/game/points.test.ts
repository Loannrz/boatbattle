/**
 * Chasse aux points : points d'une pièce coulée (cases, demi-cases, fantômes, pièces blindées),
 * nombre fixe de tours par joueur (Gel, Saut, Assurance, Écho, tour passé), fin anticipée au dernier à
 * flot, classement et égalités, à 2, 3 et 4 joueurs, messages réseau, reconnexion, revanche, robot.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODE_PARAMS, attackerAt, modeAllowed, modeDef, orderAt, outcomeOf, pointsLostBy, pointsOf, rankingOf, sinkPoints, turnsLeftOf, turnsTakenAt, type ModeTurn } from '../engine';
import { driveBot } from './bot';
import { appFingerprint, type PlayerIndex } from './protocol';
import { PlayerSession } from './session';
import { MemStore, cat, cfg, claimOf, current, flush, modeGame, pairGame, ready, send, shootSomewhere, sink } from './modeTestKit';

afterEach(() => vi.unstubAllGlobals());

const Q = MODE_PARAMS.pointsTurns;
const P = (i: number) => i as PlayerIndex;
const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ r: 0, c: i }));
const claim = (by: number, target: number, size: number, result: Record<string, unknown> = { ok: true }): ModeTurn => ({ by: P(by), target: P(target), action: { kind: 'claim', claim: { cells: cells(size) } }, result: { kind: 'claim', ...result } });
const shot = (by: number, target: number): ModeTurn => ({ by: P(by), target: P(target), action: { kind: 'shot' }, result: { kind: 'shot' } });
const spell = (by: number, id: string, target = by): ModeTurn => ({ by: P(by), target: P(target), action: { kind: 'spell', spell: id }, result: { kind: 'spell', spell: id } });

/** Joue jusqu'à la fin : chacun tire sur le premier adversaire qu'il peut viser. */
async function playOut(sessions: PlayerSession[], onTurn?: (s: PlayerSession) => boolean) {
  for (let guard = 0; guard < 400 && sessions[0].phase !== 'over'; guard++) {
    const s = current(sessions);
    if (!s) {
      await flush(6);
      continue;
    }
    if (!onTurn?.(s)) shootSomewhere(s, s.aliveEnemies.find((i) => !s.targetBlocked(i))!);
    await flush(6);
  }
}

describe('Chasse aux points : fiche et calcul des points', () => {
  it('valeurs dans MODE_PARAMS, fiche complète, tous contextes de 2 à 4 joueurs', () => {
    expect(Q).toBe(10);
    const d = modeDef('points');
    expect(d.name).toBe('Chasse aux points');
    expect(d.rules.join(' ')).toMatch(/fantôme/);
    expect(d.rules.join(' ')).toMatch(/blindée/);
    for (const ctx of ['online', 'local', 'bot'] as const) for (const n of [2, 3, 4]) expect(modeAllowed('points', ctx, n)).toBe(true);
  });

  it('une pièce coulée rapporte un point par case ; une demi-case compte pour une ; un bouclier brisé ne rapporte rien', () => {
    expect(sinkPoints(claim(0, 1, 3))).toBe(3);
    expect(sinkPoints(claim(0, 1, 1))).toBe(1); // petit triangle (demi-case)
    expect(sinkPoints(claim(0, 1, 4, { ok: true, shield: true }))).toBe(0); // pièce blindée : bouclier brisé
    expect(sinkPoints(claim(0, 1, 4, { ok: false }))).toBe(0);
    expect(sinkPoints(shot(0, 1))).toBe(0);
    const log = [claim(0, 1, 4, { ok: true, shield: true }), claim(1, 0, 2), claim(0, 1, 4), claim(0, 1, 1)];
    expect(pointsOf(log, P(0))).toBe(5); // la blindée coulée (4) + un triangle (1)
    expect(pointsOf(log, P(1))).toBe(2);
    expect(pointsLostBy(log, P(1))).toBe(5);
    expect(pointsLostBy(log, P(0))).toBe(2);
  });

  it('en partie : les points d’une déclaration juste sont les cases de la vraie pièce (demi-case comprise)', async () => {
    const { sessions: [a, b] } = await modeGame(2, 'points');
    const tri = b.state.placement.find((p) => p.pieceId.startsWith('tri1'))!.pieceId;
    expect(sink(a, b, tri)).toBe(true);
    await flush();
    const bar = a.state.placement.find((p) => p.pieceId.startsWith('barre3'))!.pieceId;
    expect(sink(b, a, bar)).toBe(true);
    await flush();
    for (const s of [a, b]) {
      expect(s.pointsOf(0)).toBe(1);
      expect(s.pointsOf(1)).toBe(3);
      expect(s.turnsLeftOf(0)).toBe(Q - 1);
      expect(s.turnsLeftOf(1)).toBe(Q - 1);
    }
    expect(a.pointsOf(0)).toBe(cat.shapes.tri1.parts.length);
  });

  it('une pièce ressuscitée ne retire pas les points ; coulée de nouveau, elle rapporte de nouveau', () => {
    const revive: ModeTurn = { by: P(1), target: P(1), action: { kind: 'spell', spell: 'revive' }, result: { kind: 'spell', spell: 'revive' } };
    expect(pointsOf([claim(0, 1, 3), revive, claim(0, 1, 3)], P(0))).toBe(6);
  });
});

describe('Chasse aux points : tours par joueur', () => {
  it('Gel, Tir de face, Assurance, Écho et une déclaration fausse assurée ne comptent pas ; un tour passé compte', () => {
    const log = [spell(0, 'freeze', 1), spell(0, 'front'), shot(0, 1), spell(1, 'insurance'), claim(1, 0, 1, { ok: false }), { by: P(1), target: P(1), action: { kind: 'pass' }, result: { kind: 'pass' } }, spell(0, 'echo'), shot(0, 1)];
    expect(turnsTakenAt(log as never)).toEqual([2, 1, 0, 0]);
    expect(turnsLeftOf('points', log, P(0))).toBe(Q - 2);
    expect(turnsLeftOf('standard', log, P(0))).toBeNull();
  });

  it('chacun joue exactement 10 tours : un Gel retarde un tour, il ne le supprime pas (rotation et fin)', () => {
    // A gèle B au premier tour : la rotation saute B, mais B finit quand même ses 10 tours
    const log: ModeTurn[] = [spell(0, 'freeze', 1)];
    const opts = { quota: Q };
    for (let i = 0; i < 200; i++) {
      const out = outcomeOf('points', log, 3);
      if (out.over) break;
      const p = attackerAt(0, log as never, log.length, undefined, 3, opts);
      log.push(shot(p, (p + 1) % 3));
    }
    expect(turnsTakenAt(log as never)).toEqual([Q, Q, Q, 0]);
    // sur la fin, seul B (retardé d'un tour par le Gel) joue encore : son dernier tour arrive après les autres
    expect(log.at(-1)!.by).toBe(1);
    expect(log.at(-2)!.by).not.toBe(1);
    expect(orderAt(0, log as never, log.length, 3, undefined, opts).current).toBeDefined();
    expect(outcomeOf('points', log, 3)).toMatchObject({ over: true, reason: 'points' });
  });

  it('à deux en ligne : la partie s’arrête après 10 tours chacun, le plus de points gagne', async () => {
    const { sessions } = await modeGame(2, 'points');
    const [a, b] = sessions;
    let claimed = false;
    await playOut(sessions, (s) => {
      if (s === b && !claimed) {
        claimed = true;
        return sink(b, a);
      }
      return false;
    });
    for (const s of sessions) {
      expect(s.phase).toBe('over');
      expect(s.outcome.reason).toBe('points');
      expect(s.state.log.filter((e) => e.by === 0).length).toBe(Q);
      expect(s.state.log.filter((e) => e.by === 1).length).toBe(Q);
      expect(s.winner).toBe(1);
      expect(s.ranking).toEqual([1, 0]);
      expect(s.turnsLeftOf(0)).toBe(0);
    }
  });

  it('à trois et à quatre, avec un Gel : chacun joue ses 10 tours et le journal est identique partout', async () => {
    for (const n of [3, 4]) {
      const { sessions, errors } = await modeGame(n, 'points');
      sessions[0].state.spells.push('freeze');
      expect(sessions[0].cast('freeze', {}, undefined, 1)).toBe(true);
      await flush();
      await playOut(sessions);
      for (const s of sessions) {
        expect(s.phase).toBe('over');
        for (let p = 0; p < n; p++) expect(s.state.log.filter((e) => e.by === p && e.action.kind === 'shot').length).toBe(Q);
      }
      expect(errors.flat()).toEqual([]);
      const pub = (s: PlayerSession) => JSON.stringify(s.publicLogFor(3).map((t) => [t.by, t.target, t.action.kind]));
      for (const s of sessions) expect(pub(s)).toBe(pub(sessions[0]));
    }
  });
});

describe('Chasse aux points : fin et classement', () => {
  it('un seul joueur à flot : la partie s’arrête et ce sont les points qui décident (un éliminé peut gagner)', () => {
    // B coule 3 pièces de A (3 × 3 points), puis C élimine A et B avec des pièces d'une case
    const log = [claim(1, 0, 3), claim(1, 0, 3), claim(1, 0, 3), claim(2, 0, 1, { ok: true, eliminated: true }), claim(2, 1, 1, { ok: true, eliminated: true })];
    const out = outcomeOf('points', log, 3);
    expect(out).toMatchObject({ over: true, winner: 1, reason: 'points' });
    expect(rankingOf('points', log, 3)).toEqual([1, 2, 0]);
  });

  it('égalité de points : celui qui en a perdu le moins, puis la plus petite place', () => {
    // A et B ont 3 points ; A en a perdu 3 (coulés par B), B aucun → B devant. C et D : 0 point ; C en a perdu 3, D aucun → D devant C
    const log = [claim(0, 2, 3), claim(1, 0, 3)];
    expect(rankingOf('points', log, 4)).toEqual([1, 0, 3, 2]);
    // égalité parfaite : la plus petite place
    expect(rankingOf('points', [claim(0, 1, 2), claim(1, 0, 2)], 2)).toEqual([0, 1]);
    // classement provisoire pendant la partie : par points aussi
    expect(rankingOf('points', [claim(2, 0, 3)], 3)[0]).toBe(2);
  });
});

describe('Chasse aux points : réseau, reconnexion, revanche, robot', () => {
  it('un tour envoyé par un joueur qui a fini ses tours est refusé', async () => {
    const { sessions, errors } = await modeGame(3, 'points');
    const [a, b, c] = sessions;
    a.state.spells.push('freeze');
    expect(a.cast('freeze', {}, undefined, 1)).toBe(true);
    await flush();
    // on joue jusqu'à ce que A et C aient fini, B (gelé) a encore un tour
    for (let guard = 0; guard < 200; guard++) {
      const done = [a.turnsLeftOf(0), a.turnsLeftOf(2)];
      if (done[0] === 0 && done[1] === 0) break;
      const s = current(sessions)!;
      shootSomewhere(s, s.aliveEnemies[0]);
      await flush(6);
    }
    expect(a.turnsLeftOf(1)).toBe(1);
    expect(a.attackerOf(a.state.log.length)).toBe(1);
    expect(a.isMyTurn).toBe(false);
    expect(shootSomewhere(a, 1)).toBe(false);
    // A forge un tour à son nom : refusé par C
    const n = c.state.log.length;
    send(c, 0, { t: 'turn', turn: { n, by: 0, target: 0, action: { kind: 'spell', spell: 'self' }, result: { kind: 'spell', spell: 'self' } } });
    expect(c.state.log.length).toBe(n);
    expect(errors[2].some((m) => /mauvais joueur/.test(m))).toBe(true);
    // B joue son dernier tour : fin
    expect(shootSomewhere(b, 0)).toBe(true);
    await flush();
    for (const s of sessions) expect(s.phase).toBe('over');
  });

  it('sauvegarde et reconnexion : points et tours restants identiques après une coupure', async () => {
    const stores = [new MemStore(), new MemStore(), new MemStore()];
    const { sessions, hub } = await modeGame(3, 'points', { stores });
    const [a, b, c] = sessions;
    expect(sink(a, b)).toBe(true);
    await flush();
    hub.setConnected(2, false); // C coupé : B joue sur A (C ne voit rien)
    expect(shootSomewhere(b, 0)).toBe(true);
    await flush();
    expect(c.state.log.length).toBe(1);
    hub.setConnected(2, true);
    await flush(80);
    for (const s of sessions) {
      expect(s.state.log.length).toBe(2);
      expect(s.pointsOf(0)).toBe(a.pointsOf(0));
      expect(s.turnsLeftOf(1)).toBe(Q - 1);
    }
    const back = PlayerSession.load(stores[2], 'k2')!;
    expect(back.gameMode).toBe('points');
    expect(back.pointsOf(0)).toBeGreaterThan(0);
    expect(back.turnsLeftOf(2)).toBe(Q);
  });

  it('un sync d’hôte en Chasse aux points est accepté ; la revanche remet les compteurs à zéro', async () => {
    const { sessions } = await modeGame(2, 'points');
    const [a, b] = sessions;
    await playOut(sessions);
    expect(a.phase).toBe('over');
    expect(a.startNewGame(undefined, cfg, false, 0, 'points')).toBe(true);
    await flush();
    b.acceptProposedSet();
    ready(a, 4);
    ready(b, 5);
    await flush();
    for (const s of sessions) {
      expect(s.gameMode).toBe('points');
      expect(s.turnsLeftOf(0)).toBe(Q);
      expect(s.pointsOf(1)).toBe(0);
    }
    expect(appFingerprint()).toMatch(/^[0-9a-f]{16}$/);
  });

  it('téléphone passé, avec un chrono : un temps écoulé compte pour un tour, en partie réelle', async () => {
    vi.useFakeTimers();
    try {
      const { a, b } = await pairGame('local', 'points', { limit: 30 });
      ready(a, 1);
      ready(b, 2);
      await flush();
      const cur = current([a, b])!;
      await vi.advanceTimersByTimeAsync(31_000);
      await flush();
      for (const s of [a, b]) {
        expect(s.state.log.map((e) => e.action.kind)).toEqual(['pass']);
        expect(s.turnsLeftOf(cur.state.me)).toBe(Q - 1);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('robot : il joue ses 10 tours sans bloquer, la partie se termine aux points', async () => {
    vi.stubGlobal('window', globalThis);
    const { a, b } = await pairGame('bot', 'points');
    const stop = driveBot(b, 0);
    ready(a, 7);
    await flush(60);
    let claimed = false;
    for (let r = 0; r < 300 && a.phase !== 'over'; r++) {
      if (a.isMyTurn && !a.state.pending) {
        if (!claimed) {
          claimed = true;
          a.claim(claimOf(b, b.state.placement[0].pieceId), 1);
        } else shootSomewhere(a, 1);
      }
      await flush(10);
    }
    stop();
    expect(a.phase).toBe('over');
    expect(a.outcome.reason).toBe('points');
    expect(a.winner).toBe(0);
    expect(b.state.log.filter((e) => e.by === 1).length).toBe(Q);
  });
});
