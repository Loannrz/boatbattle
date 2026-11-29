/**
 * Équipes 2 contre 2 : places 1 et 3 contre 2 et 4, exactement 4 joueurs en ligne, coéquipier jamais
 * visé (tir, déclaration, sort), Diversion, Relais, Silence général, victoire d'équipe et classement,
 * contextes refusés (téléphone passé, robot, mode test), annonce et lancement, messages réseau invalides,
 * reconnexion, revanche (sans désavantage), historique et carrière.
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { TEAMS, forcedTargetAt, modeAllowed, modeDef, modeSeats, outcomeOf, rankingOf, resolveMode, sameTeam, teamOf, wonGame, type ModeTurn, type PieceSet } from '../engine';
import { friendResults, summarizeGame } from './career';
import { gameXp } from './xp';
import { HistoryRecorder } from './history';
import { parseAd, serializeAd, type GameAd } from './lobby';
import { appFingerprint, type PlayerIndex } from './protocol';
import { Sandbox } from './sandbox';
import { PlayerSession, freshState, newGameId } from './session';
import { createLocalHub } from './transport';
import { createHostSession } from '../net/online';
import { MemStore, afloat, cfg, claimOf, current, flush, modeGame, send, shootSomewhere, sink } from './modeTestKit';

/** Deux pièces par joueur : les éliminations arrivent vite. */
const MINI: PieceSet = { ...CLASSIC_SET, id: 'mini', name: 'Mini', entries: CLASSIC_SET.entries.slice(0, 2) };
const P = (i: number) => i as PlayerIndex;

/** Joue jusqu'à la fin : chacun coule la première pièce à flot du premier ennemi encore en jeu. */
async function playToEnd(sessions: PlayerSession[]) {
  for (let guard = 0; guard < 100 && sessions[0].phase !== 'over'; guard++) {
    const s = current(sessions);
    if (!s) {
      await flush(8);
      continue;
    }
    const t = s.aliveEnemies.find((i) => !s.targetBlocked(i))!;
    expect(sink(s, sessions[t])).toBe(true);
    await flush(8);
  }
}

describe('Équipes : fiche, contextes, places', () => {
  it('fiche complète, exactement 4 joueurs, en ligne seulement, avec la raison ailleurs', () => {
    const d = modeDef('teams');
    expect(d.minPlayers).toBe(4);
    expect(d.maxPlayers).toBe(4);
    expect(d.contexts).toEqual({ online: true, local: false, bot: false });
    expect(d.unavailable.local).toMatch(/quatre joueurs/);
    expect(d.unavailable.bot).toMatch(/robot/);
    expect(modeAllowed('teams', 'online', 4)).toBe(true);
    for (const n of [2, 3]) expect(modeAllowed('teams', 'online', n)).toBe(false);
    expect(resolveMode('teams', 'local')).toBe('standard');
    expect(resolveMode('teams', 'bot', 4)).toBe('standard');
    expect(resolveMode('teams', 'online', 2)).toBe('standard');
    expect(modeSeats('teams', 2)).toBe(4);
    expect(modeSeats('standard', 2)).toBe(2);
    expect(TEAMS.map((t) => t.name)).toEqual(['Équipe Corail', 'Équipe Lagon']);
  });

  it('places 1 et 3 contre 2 et 4 ; coéquipiers seulement dans ce mode', () => {
    expect([0, 1, 2, 3].map(teamOf)).toEqual([0, 1, 0, 1]);
    expect(sameTeam('teams', 0, 2)).toBe(true);
    expect(sameTeam('teams', 1, 3)).toBe(true);
    expect(sameTeam('teams', 0, 1)).toBe(false);
    expect(sameTeam('teams', 2, 2)).toBe(false);
    expect(sameTeam('standard', 0, 2)).toBe(false);
  });

  it('création d’une partie publiée : jamais Équipes sans ses 4 places (recherche aléatoire : 4 places)', () => {
    const setup = { name: 'Ana', gameName: 'Équipes', pub: true, set: CLASSIC_SET, cfg, limit: 0, mode: 'teams' as const };
    const two = createHostSession({ ...setup, seats: 2 }, null, '');
    expect(two.gameMode).toBe('standard');
    expect(two.seats).toBe(2);
    const four = createHostSession({ ...setup, seats: modeSeats('teams', 2), auto: true }, null, '');
    expect(four.gameMode).toBe('teams');
    expect(four.seats).toBe(4);
    expect(createHostSession({ ...setup, mode: 'blitz', seats: 3 }, null, '').gameMode).toBe('blitz');
  });

  it('mode test : avec des robots, Équipes repasse en Standard', () => {
    const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'teams', robots: 3 });
    expect(sb.gameMode).toBe('standard');
  });

  it('annonce : une partie Équipes qui n’a pas 4 places est écartée ; à 4 elle passe', () => {
    const ad: GameAd = { room: 'r00000000000000aa', fp: appFingerprint(), name: 'Équipes', seats: 4, players: [{ name: 'Ana', avatar: null, level: 1 }], host: null, since: 1, at: 1, mode: 'teams', grid: 10, set: { name: 'Classique', pieces: 12, cells: 18, hash: '0123456789abcdef' }, spells: 0, limit: 0, auto: false };
    const ok = parseAd(serializeAd(ad))!;
    expect(ok).not.toBeNull();
    expect(ok.mode).toBe('teams');
    expect(parseAd(serializeAd({ ...ad, seats: 2 }))).toBeNull();
    expect(parseAd(serializeAd({ ...ad, seats: 3 }))).toBeNull();
  });
});

describe('Équipes : lancement', () => {
  it('l’hôte ne peut pas lancer à 3 ; à 4 oui, et les tours alternent entre les équipes', async () => {
    const three = await modeGame(3, 'teams');
    expect(three.launched).toBe(false);
    expect(three.sessions[0].launchBlocked).toMatch(/4 joueurs/);
    expect(three.sessions[0].phase).toBe('lobby');
    const { sessions, launched } = await modeGame(4, 'teams');
    expect(launched).toBe(true);
    expect(sessions[0].launchBlocked).toBeNull();
    for (const s of sessions) expect(s.phase).toBe('playing');
    const order: number[] = [];
    for (let k = 0; k < 8; k++) {
      const s = current(sessions)!;
      order.push(s.state.me);
      expect(shootSomewhere(s, s.aliveEnemies[0])).toBe(true);
      await flush(8);
    }
    expect(order.map(teamOf)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
  });

  it('un invité refuse le départ d’une partie Équipes à 3 joueurs', async () => {
    const hub = createLocalHub(3);
    const host = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, cfg, undefined, 0, 'standard'));
    const g1 = new PlayerSession(freshState('online', 1, 'Bo', '', null));
    const g2 = new PlayerSession(freshState('online', 2, 'Cy', '', null));
    const errors: string[] = [];
    g1.onEvent((e) => e.type === 'error' && errors.push(e.message));
    [host, g1, g2].forEach((s, i) => s.attach(hub.ports[i]));
    await flush();
    expect(host.launch()).toBe(true);
    await flush();
    g1.acceptProposedSet();
    g2.acceptProposedSet();
    await flush();
    g1.state.gameMode = 'teams'; // l'invité croit jouer en Équipes (hôte modifié qui a menti au salon)
    send(g1, 0, { t: 'start', firstPlayer: 0 });
    expect(g1.state.firstPlayer).toBeNull();
    expect(errors.some((m) => /Équipes 2 contre 2 avec 3 joueurs/.test(m))).toBe(true);
  });
});

describe('Équipes : coéquipier jamais visé', () => {
  it('ni tir, ni déclaration, ni sort sur un adversaire ; les cibles proposées l’excluent', async () => {
    const { sessions } = await modeGame(4, 'teams');
    const [a, b, c] = sessions;
    expect(a.targetBlocked(2)).toMatch(/coéquipier/);
    expect(a.targetBlocked(1)).toBeNull();
    expect(a.shoot({ side: 'top', index: 0 }, 2)).toBe(false);
    expect(a.claim(claimOf(c, afloat(c)), 2)).toBe(false);
    a.state.spells.push('radar', 'spy');
    expect(a.targetChoices('radar')).toEqual([1, 3]);
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 2)).toBe(false);
    expect(a.cast('spy', {}, undefined, 2)).toBe(false);
    expect(a.opp).toBe(1);
    expect(a.aliveEnemies).toEqual([1, 3]);
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 3)).toBe(true);
    await flush();
    expect(b.isMyTurn).toBe(true);
  });

  it('un tour reçu qui vise un coéquipier est refusé, comme une action directe', async () => {
    const { sessions, errors } = await modeGame(4, 'teams');
    const [a, b, c] = sessions;
    // A envoie directement une action sur C (son coéquipier) : C refuse de la calculer
    send(c, 0, { t: 'action', n: 0, target: 2, action: { kind: 'shot', edge: { side: 'top', index: 0 } } });
    expect(c.state.log).toHaveLength(0);
    expect(errors[2].some((m) => /coéquipier visé/.test(m))).toBe(true);
    // C prétend avoir calculé un tir de A sur sa grille : B le refuse
    send(b, 2, { t: 'turn', turn: { n: 0, by: 0, target: 2, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', exit: { side: 'bottom', index: 0 }, colors: [] } } });
    expect(b.state.log).toHaveLength(0);
    expect(errors[1].some((m) => /coéquipier visé/.test(m))).toBe(true);
    expect(a.state.log).toHaveLength(0);
  });
});

describe('Équipes : sorts d’ordre des tours', () => {
  it('Diversion : jamais vers le coéquipier du joueur obligé (choix proposés, et sans effet si forcée)', async () => {
    const { sessions } = await modeGame(4, 'teams', { first: 1 });
    const [, b, c] = sessions;
    b.state.spells.push('divert');
    // le suivant de B est C (équipe Corail) : désigner A (son coéquipier) n'est pas proposé
    expect(b.nextAfterMe).toBe(2);
    expect(b.whoChoices('divert')).toEqual([3]); // D seulement (A est le coéquipier de C, C est le suivant)
    expect(b.cast('divert', { who: 0 })).toBe(false);
    // journal forgé (pur) : une Diversion vers le coéquipier n'oblige à rien
    const log = [{ by: P(1), target: P(1), action: { kind: 'spell', spell: 'divert', who: 0 }, result: { kind: 'spell', spell: 'divert' } }];
    expect(forcedTargetAt(1, log as never, 1, 4, undefined, { teams: true })).toBeNull();
    expect(forcedTargetAt(1, log as never, 1, 4)).toBe(0); // sans Équipes : obligation
    // Diversion vers D (ennemi de C) : C doit viser D
    expect(b.cast('divert', { who: 3 })).toBe(true);
    await flush();
    expect(c.forcedTarget).toBe(3);
    expect(c.targetBlocked(1)).toMatch(/Diversion/);
  });

  it('Relais vers le coéquipier : permis, il joue juste après', async () => {
    const { sessions } = await modeGame(4, 'teams');
    const [a, , c] = sessions;
    a.state.spells.push('relay');
    expect(a.whoChoices('relay')).toContain(2);
    expect(a.cast('relay', { who: 2 })).toBe(true);
    await flush();
    expect(c.isMyTurn).toBe(true);
  });

  it('Silence général : seulement l’équipe adverse', async () => {
    const { sessions } = await modeGame(4, 'teams');
    const [a, b, c, d] = sessions;
    a.state.spells.push('silenceall');
    expect(a.cast('silenceall')).toBe(true);
    await flush();
    expect(c.state.silenced).toBe(false);
    expect(b.state.silenced).toBe(true);
    expect(d.state.silenced).toBe(true);
  });
});

describe('Équipes : victoire, classement, revanche, historique', () => {
  it('une équipe perd quand ses deux joueurs sont éliminés ; les deux gagnants gagnent, l’éliminé compris', async () => {
    const { sessions, errors } = await modeGame(4, 'teams', { set: MINI });
    await playToEnd(sessions);
    expect(errors.flat()).toEqual([]);
    for (const s of sessions) {
      expect(s.phase).toBe('over');
      expect(s.outcome.reason).toBe('team');
      expect(s.outcome.team).toBe(0);
      expect(s.isAlive(0)).toBe(false); // A éliminé, mais son équipe gagne
      expect(s.isWinner(0)).toBe(true);
      expect(s.isWinner(2)).toBe(true);
      expect(s.isWinner(1)).toBe(false);
      expect(s.isWinner(3)).toBe(false);
      expect(s.winner).toBe(2); // représentant : le premier encore à flot
      expect(s.ranking.slice(0, 2).sort()).toEqual([0, 2]);
      expect(s.nextHandicap).toBeNull(); // pas de revanche avec désavantage en Équipes
    }
    // revanche simple : toujours en Équipes ; avec désavantage : refusée
    expect(sessions[0].startNewGame(undefined, undefined, false, undefined, 'teams', true)).toBe(false);
    expect(sessions[0].startNewGame(undefined, undefined, false, undefined, 'teams')).toBe(true);
    await flush();
    for (const s of sessions) expect(s.gameMode).toBe('teams');
  });

  it('pur : victoire d’équipe, classement (gagnants d’abord), parties enregistrées', () => {
    const elim = (by: number, target: number): ModeTurn => ({ by: P(by), target: P(target), action: { kind: 'claim' }, result: { kind: 'claim', ok: true, eliminated: true } });
    expect(outcomeOf('teams', [elim(0, 1)], 4).over).toBe(false);
    expect(outcomeOf('teams', [elim(0, 1), elim(3, 2)], 4).over).toBe(false);
    const log = [elim(0, 1), elim(3, 2), elim(0, 3)];
    expect(outcomeOf('teams', log, 4)).toMatchObject({ over: true, winner: 0, reason: 'team', team: 0 });
    expect(rankingOf('teams', log, 4)).toEqual([0, 2, 3, 1]);
    expect(wonGame('teams', P(0), P(2), 4)).toBe(true);
    expect(wonGame('teams', P(0), P(1), 4)).toBe(false);
    expect(wonGame('standard', P(0), P(2), 4)).toBe(false);
  });

  it('historique et carrière : le coéquipier éliminé compte une victoire', async () => {
    const { sessions } = await modeGame(4, 'teams', { set: MINI });
    const stores = sessions.map(() => new MemStore());
    const recs = sessions.map((_, i) => new HistoryRecorder(stores[i]));
    sessions.forEach((s, i) => recs[i].sync([s]));
    await playToEnd(sessions);
    for (const [i, s] of sessions.entries()) {
      const g = recs[i].sync([s])!;
      expect(g.gm).toBe('teams');
      const sum = summarizeGame(g, MINI)!;
      expect(sum.won).toBe(i === 0 || i === 2);
    }
  });

  it('carrière : le coéquipier n’est ni un adversaire battu ni un adversaire vainqueur, et l’XP compte 2 adversaires', async () => {
    const { sessions } = await modeGame(4, 'teams', { set: MINI });
    const recs = sessions.map(() => new HistoryRecorder(new MemStore()));
    sessions.forEach((s, i) => recs[i].sync([s]));
    await playToEnd(sessions);
    for (const [i, s] of sessions.entries()) {
      const sum = summarizeGame(recs[i].sync([s])!, MINI)!;
      const mate = (i + 2) % 4;
      expect(sum.foes).toHaveLength(2);
      expect(sum.foes.map((f) => f.name)).not.toContain(sessions[0].state.players[mate]);
      expect(friendResults(sum).length).toBeLessThanOrEqual(2);
      expect(gameXp(sum)).toBe(gameXp({ ...sum, n: 3, gm: 'standard' }));
    }
  });

  it('XP : une victoire d’équipe vaut une victoire à 3 joueurs, pas à 4', () => {
    const base = { won: true, ok: 0, ctx: 'online' } as const;
    expect(gameXp({ ...base, n: 4, gm: 'teams' })).toBe(gameXp({ ...base, n: 3, gm: 'standard' }));
    expect(gameXp({ ...base, n: 4, gm: 'standard' })).toBeGreaterThan(gameXp({ ...base, n: 4, gm: 'teams' }));
  });

  it('reconnexion : un joueur coupé rattrape les tours manqués, le journal est identique', async () => {
    const { sessions, hub } = await modeGame(4, 'teams');
    hub.setConnected(3, false);
    for (let k = 0; k < 2; k++) {
      const s = current(sessions)!;
      expect(shootSomewhere(s, s.aliveEnemies[0])).toBe(true);
      await flush(8);
    }
    expect(sessions[3].state.log.length).toBeLessThan(2);
    hub.setConnected(3, true);
    await flush(80);
    for (const s of sessions) expect(s.state.log.length).toBe(2);
    expect(sessions[3].isMyTurn).toBe(false);
  });
});
