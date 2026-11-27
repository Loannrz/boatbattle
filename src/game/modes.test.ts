/**
 * Modes de jeu : Brouillard (filtre d'affichage), Course aux 3, Pluie de sorts, Munitions
 * limitées ; mode de l'hôte appliqué aux invités, mode inconnu refusé, anciennes sauvegardes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import {
  DEFAULT_SPELL_CONFIG,
  MODE_PARAMS,
  catalogOf,
  fogLevel,
  isPass,
  modeAllowed,
  placementParts,
  randomPlacement,
  resolveMode,
  seededRandom,
  type GameModeId,
  type Placement,
} from '../engine';
import { driveBot } from './bot';
import { appFingerprint, parseMessage, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';
import { createLocalHub, createLocalPair } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

/** Hôte + invités en mémoire. Seul l'hôte connaît le mode : les invités le reçoivent. */
async function game(n: number, mode: GameModeId, hostCfg = cfg) {
  const hub = createLocalHub(n);
  const names = ['Ana', 'Bo', 'Cy', 'Dee'];
  const sessions: PlayerSession[] = [];
  sessions.push(new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, hostCfg, undefined, 0, mode), null, '', (() => { let used = false; const r = seededRandom(5); return () => (used ? r() : ((used = true), 0.5 / n)); })()));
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
  return { sessions, hub };
}

/** Déclare la première pièce à flot de `target` (le test connaît toutes les grilles). */
function claimOne(by: PlayerSession, target: PlayerSession): boolean {
  const sunk = target.mySunk;
  const p: Placement = target.state.placement.find((x) => !sunk.has(x.pieceId))!;
  const def = cat.pieces.find((d) => d.id === p.pieceId)!;
  return by.claim({ color: def.color, shape: def.shape, cells: placementParts(p, cat) }, target.state.me);
}

const edge = (i: number) => ({ side: 'top' as const, index: i % 10 });

describe('mode de l’hôte, validation, sauvegarde', () => {
  it('le mode de l’hôte s’applique chez les invités (salon) et à la revanche', async () => {
    const { sessions } = await game(3, 'race3');
    for (const s of sessions) expect(s.state.gameMode).toBe('race3');
    // revanche avec un autre mode
    expect(sessions[0].startNewGame(undefined, cfg, false, undefined, 'fog')).toBe(true);
    await flush();
    for (const s of sessions) expect(s.state.gameMode).toBe('fog');
  });

  it('un invité voit le mode dès le salon, avant d’accepter le jeu', async () => {
    const hub = createLocalHub(2);
    const host = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, cfg, undefined, 0, 'ammo'));
    const guest = new PlayerSession(freshState('online', 1, 'Bo', '', null));
    host.attach(hub.ports[0]);
    guest.attach(hub.ports[1]);
    await flush();
    expect(guest.state.gameMode).toBe('ammo');
    expect(guest.phase).toBe('lobby');
  });

  it('un mode inconnu est refusé proprement (message rejeté, erreur signalée, état intact)', async () => {
    expect(parseMessage({ t: 'newgame', gameId: 'abc', set: null, mode: 'zzz' })).toBeNull();
    expect(parseMessage({ t: 'newgame', gameId: 'abc', set: null, mode: 'fog' })).toMatchObject({ t: 'newgame', mode: 'fog' });
    expect(parseMessage({ t: 'newgame', gameId: 'abc', set: null })).toMatchObject({ t: 'newgame', mode: 'standard' });
    const hub = createLocalHub(2);
    const guest = new PlayerSession(freshState('online', 1, 'Bo', '', null));
    const evs: SessionEvent[] = [];
    guest.onEvent((e) => evs.push(e));
    guest.attach(hub.ports[1]);
    guest.receive(JSON.stringify({ t: 'newgame', gameId: 'abc', set: null, mode: 'zzz' }), 0);
    expect(guest.state.gameId).toBe('');
    expect(guest.state.gameMode).toBe('standard');
    expect(evs.some((e) => e.type === 'error' && /mode de jeu/.test(e.message))).toBe(true);
  });

  it('un sync d’un hôte au mode inconnu est refusé', async () => {
    const host = new PlayerSession(freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET));
    const sent: unknown[] = [];
    const hub = createLocalHub(2);
    const orig = hub.ports[0].send.bind(hub.ports[0]);
    hub.ports[0].send = (m, to) => {
      sent.push(m);
      orig(m, to);
    };
    host.attach(hub.ports[0]);
    host.receive(JSON.stringify({ t: 'ready' }), 1);
    const sync = sent.find((m) => (m as { t: string }).t === 'sync') ?? { t: 'sync' };
    expect(parseMessage({ ...(sync as object), mode: 'nimporte' })).toBeNull();
  });

  it('ancienne sauvegarde sans mode = Standard ; mode sauvegardé restauré ; mode abîmé = sauvegarde ignorée', () => {
    const store = memoryStore();
    const st = freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, cfg, undefined, 0, 'fog');
    store.setItem('k', JSON.stringify(st));
    expect(PlayerSession.load(store, 'k')!.state.gameMode).toBe('fog');
    const old = JSON.parse(JSON.stringify(st)) as Record<string, unknown>;
    delete old.gameMode;
    store.setItem('k', JSON.stringify(old));
    expect(PlayerSession.load(store, 'k')!.state.gameMode).toBe('standard');
    store.setItem('k', JSON.stringify({ ...old, gameMode: 'disparu' }));
    expect(PlayerSession.load(store, 'k')).toBeNull();
  });

  it('les modes et leurs valeurs changent l’empreinte de version', () => {
    const before = appFingerprint();
    const params = MODE_PARAMS as { ammo: number };
    const saved = params.ammo;
    params.ammo = saved + 1;
    expect(appFingerprint()).not.toBe(before);
    params.ammo = saved;
    expect(appFingerprint()).toBe(before);
  });

  it('un mode indisponible dans un contexte retombe sur Standard', () => {
    expect(modeAllowed('fog', 'online', 3)).toBe(true);
    expect(modeAllowed('fog', 'local')).toBe(false);
    expect(resolveMode('fog', 'bot')).toBe('standard');
    expect(resolveMode('ammo', 'bot')).toBe('ammo');
    expect(resolveMode('race3', 'local')).toBe('race3');
  });

  it('Pluie de sorts active les sorts même s’ils étaient coupés', () => {
    const st = freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, { ...cfg, enabled: false }, undefined, 0, 'rain');
    expect(st.spellCfg.enabled).toBe(true);
    expect(freshState('online', 0, 'Ana', newGameId(), CLASSIC_SET, { ...cfg, enabled: false }).spellCfg.enabled).toBe(false);
  });
});

describe('Brouillard', () => {
  it('le tir de B sur C n’apparaît pas pour A ; mes tirs oui ; un tir sur moi est caché aussi', async () => {
    const { sessions: [a, b, c] } = await game(3, 'fog');
    expect(a.shoot(edge(1), 1)).toBe(true);
    await flush();
    expect(b.shoot(edge(2), 2)).toBe(true);
    await flush();
    expect(c.shoot(edge(3), 0)).toBe(true);
    await flush();
    // le journal reste complet et identique partout
    const pub = (s: PlayerSession) => JSON.stringify(s.publicLogFor(3));
    expect(pub(a)).toBe(pub(b));
    expect(pub(b)).toBe(pub(c));
    expect(a.state.log.length).toBe(3);
    // vue filtrée de A
    expect(a.fogOf(a.state.log[0])).toBe('full'); // mon tir
    expect(a.fogOf(a.state.log[1])).toBe('hidden'); // B sur C : caché
    expect(a.fogOf(a.state.log[2])).toBe('hidden'); // C sur moi : caché aussi, même sur mon plateau
    // vue de C : le tir de A sur B est caché
    expect(c.fogOf(c.state.log[0])).toBe('hidden');
  });

  it('une élimination reste annoncée ; les pièces coulées par les autres ne se voient pas', async () => {
    const { sessions: [a, b, c] } = await game(3, 'fog');
    // A passe la main, puis B coule une pièce de C
    expect(a.shoot(edge(0), 1)).toBe(true);
    await flush();
    expect(claimOne(b, c)).toBe(true);
    await flush();
    expect(a.sunkClaimsOf(2).length).toBe(1);
    expect(a.visibleSunkClaimsOf(2).length).toBe(0); // A ne sait pas ce que B a coulé
    expect(b.visibleSunkClaimsOf(2).length).toBe(1); // B voit ce qu'il a coulé lui-même
    expect(a.fogOf(a.state.log[1])).toBe('hidden');
    // élimination : toujours annoncée
    const elim = { by: 1 as PlayerIndex, target: 2 as PlayerIndex, action: { kind: 'claim' }, result: { kind: 'claim', ok: true, eliminated: true } };
    expect(fogLevel('fog', elim, 0)).toBe('elim');
    expect(fogLevel('fog', { ...elim, target: 0 as PlayerIndex }, 0)).toBe('elim'); // ma propre élimination reste annoncée
    expect(fogLevel('fog', { ...elim, result: { kind: 'claim', ok: true, eliminated: false }, target: 0 as PlayerIndex }, 0)).toBe('hidden'); // déclaration qui me vise sans m'éliminer
    expect(fogLevel('standard', elim, 0)).toBe('full');
  });

  it('les sorts publics des autres restent annoncés, les sorts privés sont cachés', () => {
    const turn = (spell: string, by: number, target: number) => ({ by: by as PlayerIndex, target: target as PlayerIndex, action: { kind: 'spell', spell }, result: { kind: 'spell' } });
    expect(fogLevel('fog', turn('shuffle', 1, 1), 0)).toBe('order');
    expect(fogLevel('fog', turn('freeze', 1, 2), 0)).toBe('order');
    expect(fogLevel('fog', turn('skip', 2, 2), 0)).toBe('order');
    expect(fogLevel('fog', turn('freeze', 1, 0), 0)).toBe('order'); // Gel sur moi : annoncé
    expect(fogLevel('fog', turn('diag', 1, 0), 0)).toBe('hidden'); // sort privé sur moi
    expect(fogLevel('fog', { by: 1 as PlayerIndex, target: 0 as PlayerIndex, action: { kind: 'shot' }, result: { kind: 'shot' } }, 0)).toBe('hidden');
    expect(fogLevel('fog', turn('diag', 0, 1), 0)).toBe('full'); // mes propres tours
    expect(fogLevel('fog', turn('hidden', 1, 2), 0)).toBe('hidden');
    expect(fogLevel('fog', turn('double', 1, 2), 0)).toBe('hidden'); // des tirs
  });

  it('un tour passé (chrono) reste visible de tous en Brouillard, et isPass reconnaît les deux formes', () => {
    const pass = { by: 1 as PlayerIndex, target: 1 as PlayerIndex, action: { kind: 'pass' }, result: { kind: 'pass' } };
    expect(fogLevel('fog', pass, 0)).toBe('full');
    expect(fogLevel('fog', { ...pass, by: 2 as PlayerIndex, target: 2 as PlayerIndex }, 0)).toBe('full');
    expect(isPass(pass)).toBe(true);
    expect(isPass({ action: { kind: 'spell', spell: 'self', opt: 'pass' } })).toBe(true);
    expect(isPass({ action: { kind: 'spell', spell: 'self' } })).toBe(false);
    expect(isPass({ action: { kind: 'shot' } })).toBe(false);
  });
});

describe('Course aux 3', () => {
  it('victoire dès la 3e pièce coulée, à trois joueurs, sur n’importe quelles grilles', async () => {
    const { sessions: [a, b, c] } = await game(3, 'race3');
    const all = [a, b, c];
    // A coule B, B joue, C joue, A coule C, B joue, C joue, A coule B
    expect(claimOne(a, b)).toBe(true);
    await flush();
    expect(b.shoot(edge(0), 2)).toBe(true);
    await flush();
    expect(c.shoot(edge(0), 0)).toBe(true);
    await flush();
    expect(claimOne(a, c)).toBe(true);
    await flush();
    for (const s of all) expect(s.winner).toBeNull();
    expect(b.shoot(edge(1), 2)).toBe(true);
    await flush();
    expect(c.shoot(edge(1), 0)).toBe(true);
    await flush();
    expect(claimOne(a, b)).toBe(true);
    await flush();
    for (const s of all) {
      expect(s.phase).toBe('over');
      expect(s.winner).toBe(0);
      expect(s.outcome.reason).toBe('race');
      expect(s.ranking[0]).toBe(0);
    }
    // plus de tour accepté ensuite
    expect(b.shoot(edge(2), 2)).toBe(false);
  });
});

describe('Pluie de sorts', () => {
  it('un sort de plus tous les 3 tours de chaque joueur, sans toucher aux autres', async () => {
    const { sessions } = await game(3, 'rain');
    const [a, b, c] = sessions;
    const order = [a, b, c];
    for (const s of sessions) expect(s.state.spells.length).toBe(0);
    let events = 0;
    a.onEvent((e) => e.type === 'spell-gained' && events++);
    for (let round = 1; round <= 3; round++) {
      for (let i = 0; i < 3; i++) {
        const s = order[i];
        expect(s.isMyTurn).toBe(true);
        expect(s.shoot(edge(round + i), ((i + 1) % 3) as PlayerIndex)).toBe(true);
        await flush();
      }
      const expected = round >= 3 ? 1 : 0;
      for (const s of sessions) expect(s.state.spells.length).toBe(expected);
    }
    expect(events).toBe(1);
    // 6e tour de chacun : un deuxième sort
    for (let round = 4; round <= 6; round++) {
      for (let i = 0; i < 3; i++) {
        expect(order[i].shoot(edge(round + i), ((i + 1) % 3) as PlayerIndex)).toBe(true);
        await flush();
      }
    }
    for (const s of sessions) expect(s.state.spells.length).toBe(2);
    // le sort est tiré parmi ceux de la liste
    for (const s of sessions) for (const id of s.state.spells) expect(s.spellPool).toContain(id);
  });
});

describe('Munitions limitées', () => {
  const play = async (sessions: PlayerSession[], maxRounds = 80) => {
    for (let r = 0; r < maxRounds; r++) {
      if (sessions[0].phase === 'over') return;
      for (const s of sessions) {
        if (s.isMyTurn && !s.state.pending) {
          if ((s.ammoOf() ?? 0) > 0) s.shoot(edge(s.state.log.length), s.aliveOpponents[0]);
          else s.pass();
          await flush(6);
        }
      }
    }
  };

  it('décompte des tirs multiples, refus d’un tir sans munitions, fin quand tout le monde est à court', async () => {
    expect(MODE_PARAMS.ammo).toBe(15);
    const { sessions: [a, b] } = await game(2, 'ammo');
    expect(a.ammoOf()).toBe(15);
    expect(a.ammoOf(1)).toBe(15);
    // 13 tirs chacun
    for (let i = 0; i < 13; i++) {
      expect(a.shoot(edge(i), 1)).toBe(true);
      await flush(6);
      expect(b.shoot(edge(i), 0)).toBe(true);
      await flush(6);
    }
    for (const s of [a, b]) {
      expect(s.ammoOf(0)).toBe(2);
      expect(s.ammoOf(1)).toBe(2);
    }
    // une Rafale (5 lasers) est refusée avec 2 munitions ; un Double tir (2) passe et vide le chargeur
    a.state.spells.push('rafale', 'double', 'radar');
    expect(a.spellBlocked('rafale')).toMatch(/munitions/);
    expect(a.cast('rafale', { edges: [0, 1, 2, 3, 4].map((i) => ({ side: 'top' as const, index: i })) })).toBe(false);
    expect(a.cast('double', { edges: [edge(0), edge(1)] })).toBe(true);
    await flush();
    expect(a.ammoOf()).toBe(0);
    expect(b.ammoOf(0)).toBe(0); // visible de tous
    // B coule une pièce de A (une déclaration ne coûte rien)
    expect(claimOne(b, a)).toBe(true);
    await flush();
    expect(b.ammoOf()).toBe(2);
    // A, sans munition mais avec un sort qui ne tire pas, garde la main : pas de tir possible
    expect(a.isMyTurn).toBe(true);
    expect(a.shoot(edge(5), 1)).toBe(false);
    expect(a.cast('radar', { axis: 'row', index: 2 })).toBe(true);
    await flush();
    // la suite se joue : B finit ses tirs, A passe tout seul, la partie s'arrête
    await play([a, b]);
    for (const s of [a, b]) {
      expect(s.phase).toBe('over');
      expect(s.outcome.reason).toBe('ammo');
      expect(s.winner).toBe(1); // B a coulé une pièce, A aucune
      expect(s.ranking).toEqual([1, 0]);
    }
    expect(a.state.log.some((e) => e.action.kind === 'spell' && e.action.spell === 'self' && e.action.opt === 'pass')).toBe(true);
  });

  it('un passage sans que les munitions soient épuisées est refusé', async () => {
    const { sessions: [a] } = await game(2, 'ammo');
    expect(a.pass()).toBe(false);
  });

  it('à égalité de pièces coulées, celui à qui on en a coulé le moins gagne', async () => {
    const { sessions: [a, b] } = await game(2, 'ammo');
    // A coule une pièce de B, B coule une pièce de A : égalité, puis personne ne tire plus
    expect(claimOne(a, b)).toBe(true);
    await flush();
    expect(claimOne(b, a)).toBe(true);
    await flush();
    await play([a, b], 120);
    expect(a.phase).toBe('over');
    expect(a.winner).toBe(0); // égalité parfaite : la plus petite place
    expect(b.winner).toBe(0);
  });

  it('le robot respecte les munitions et ne plante pas', async () => {
    vi.stubGlobal('window', globalThis);
    try {
      const gameId = newGameId();
      const names = ['Moi', 'Robot'];
      const human = new PlayerSession(freshState('bot', 0, 'Moi', gameId, CLASSIC_SET, cfg, names, 0, 'ammo'), null, '', seededRandom(3));
      const bot = new PlayerSession(freshState('bot', 1, 'Robot', gameId, CLASSIC_SET, cfg, names, 0, 'ammo'), null, '', seededRandom(4));
      const [ta, tb] = createLocalPair();
      human.attach(ta);
      bot.attach(tb);
      const stop = driveBot(bot, 0);
      await flush();
      human.setPlacement(randomPlacement(cat, { random: seededRandom(21) }));
      human.markReady();
      await flush();
      for (let r = 0; r < 200 && human.phase !== 'over'; r++) {
        if (human.isMyTurn && !human.state.pending) {
          if ((human.ammoOf() ?? 0) > 0) human.shoot(edge(r));
          else human.pass();
        }
        await flush(6);
      }
      stop();
      expect(human.phase).toBe('over');
      expect(human.outcome.reason).toBe('ammo');
      expect(bot.ammoOf()).toBe(0);
      const shotsByBot = bot.state.log.filter((e) => e.by === 1).reduce((n, e) => n + (e.action.kind === 'shot' ? 1 : 0), 0);
      expect(shotsByBot).toBe(MODE_PARAMS.ammo);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

afterEach(() => vi.unstubAllGlobals());
