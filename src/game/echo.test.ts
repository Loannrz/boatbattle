/** Écho : sort public qui ne prend pas le tour ; le dernier sort lancé par son auteur revient dans sa réserve. */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { describeSpell } from '../ui/spellText';
import { spellOverlays } from '../ui/spellVisual';
import { HistoryRecorder, loadHistory, replaySession } from './history';
import { isValidResult, isValidTurn } from './protocol';
import { PlayerSession } from './session';
import { Sandbox } from './sandbox';
import { MemStore, botGame, cat, cfg, flush, game, nm, playToEnd, send } from './spellTestKit';

const ROW0 = { axis: 'row' as const, index: 0 };

/** À deux : Ana lance Radar (0), Bo tire (1) ; c'est à Ana (tour 2), avec un Écho en réserve. */
async function afterRadar(opts: Parameters<typeof game>[1] = {}) {
  const g = await game(2, opts);
  const [a, b] = g.sessions;
  a.state.spells.push('radar', 'echo');
  expect(a.cast('radar', ROW0)).toBe(true); // 0
  await flush();
  b.shoot({ side: 'top', index: 0 }); // 1
  await flush();
  expect(a.isMyTurn).toBe(true);
  return { ...g, a, b };
}

describe('Écho à deux joueurs', () => {
  it('impossible tant qu’on n’a lancé aucun sort', async () => {
    const { sessions: [a] } = await game(2);
    a.state.spells.push('echo');
    expect(a.echoSpell).toBeNull();
    expect(a.spellBlocked('echo')).toBe('Tu n’as encore lancé aucun sort dans cette partie.');
    expect(a.cast('echo')).toBe(false);
    expect(a.state.spells).toEqual(['echo']);
  });

  it('rend le dernier sort et ne prend pas le tour ; les autres voient l’Écho, pas le sort', async () => {
    const { a, b, errors } = await afterRadar();
    expect(a.echoSpell).toBe('radar');
    expect(a.cast('echo')).toBe(true); // 2
    await flush();
    expect(a.state.spells).toEqual(['radar']);
    expect(a.state.selfLog['2']).toBe('radar'); // journal privé seulement
    expect(a.isMyTurn).toBe(true); // rejoue tout de suite
    for (const s of [a, b]) expect(s.state.log[2]).toMatchObject({ by: 0, target: 0, action: { kind: 'spell', spell: 'echo' }, result: { kind: 'spell', spell: 'echo' } });
    expect(JSON.stringify(b.state.log[2])).not.toContain('radar');
    expect(describeSpell(a.state.log[2], cat, 'radar', nm, 0)).toBe('Écho : Radar revient dans ta réserve');
    expect(describeSpell(b.state.log[2], cat, undefined, nm, 1)).toBe('Écho : le dernier sort de Ana revient dans sa réserve');
    expect(spellOverlays(a.state.log[2], 10)).toEqual([{ kind: 'glyph', text: '↺' }, { kind: 'caption', text: 'Écho : dernier sort récupéré' }]);
    // le sort récupéré se relance aussitôt
    expect(a.cast('radar', { axis: 'row', index: 1 })).toBe(true); // 3
    await flush();
    expect(a.isMyTurn).toBe(false);
    expect(errors.flat()).toEqual([]);
  });

  it('sort secret : il est lu dans le journal privé (Brume revient) ; Mouchard ne compte pas l’Écho', async () => {
    const { sessions: [a, b] } = await game(2);
    a.state.spells.push('fog', 'echo');
    a.cast('fog'); // 0
    await flush();
    b.shoot({ side: 'top', index: 0 }); // 1 : Brume consommée
    await flush();
    expect(a.echoSpell).toBe('fog');
    a.cast('echo'); // 2
    await flush();
    expect(a.state.spells).toEqual(['fog']);
    a.shoot({ side: 'left', index: 0 }); // 3
    await flush();
    b.state.spells.push('snitch');
    b.cast('snitch'); // 4
    await flush();
    const r = b.state.log[4].result;
    expect(r.kind === 'spell' && r.last).toEqual({ spell: 'fog', n: 0 });
  });

  it('un Écho ne rend jamais un Écho : deux Échos de suite rendent deux fois le même sort', async () => {
    const { a } = await afterRadar();
    a.state.spells.push('echo');
    a.cast('echo'); // 2
    await flush();
    expect(a.echoSpell).toBe('radar');
    a.cast('echo'); // 3
    await flush();
    expect(a.state.spells.filter((x) => x === 'radar')).toHaveLength(2);
    expect(a.state.spells).not.toContain('echo');
    expect(a.isMyTurn).toBe(true);
  });

  it('un sort contré par Contre-espionnage peut être récupéré', async () => {
    const { sessions: [a, b] } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('counterspy');
    b.cast('counterspy'); // 1
    await flush();
    a.state.spells.push('radar', 'echo');
    a.cast('radar', ROW0); // 2 : contré
    await flush();
    expect(a.state.log[2].result).toMatchObject({ countered: true });
    b.shoot({ side: 'top', index: 1 }); // 3
    await flush();
    a.cast('echo'); // 4
    await flush();
    expect(a.state.spells).toEqual(['radar']);
  });

  it('Silence : bloqué ; Tir de face armé : perdu par l’Écho, mais récupéré ; Assurance armée : récupérée, pas relançable', async () => {
    const { a, b } = await afterRadar();
    a.state.silenced = true;
    expect(a.spellBlocked('echo')).toMatch(/silence/);
    a.state.silenced = false;
    // Tir de face puis Écho : l'effet est perdu (un autre sort), le Tir de face revient
    a.state.spells.push('front');
    a.cast('front'); // 2
    await flush();
    expect(a.frontArmed).toBe(true);
    a.cast('echo'); // 3
    await flush();
    expect(a.frontArmed).toBe(false);
    expect(a.state.spells).toContain('front');
    expect(a.cast('front')).toBe(true); // 4 : relancé
    await flush();
    a.shoot({ side: 'top', index: 2 }); // 5 : tir de face
    await flush();
    expect(a.state.log[5].action).toMatchObject({ front: true });
    b.shoot({ side: 'top', index: 3 }); // 6
    await flush();
    a.state.spells.push('insurance', 'echo');
    a.cast('insurance'); // 7
    await flush();
    a.cast('echo'); // 8
    await flush();
    expect(a.state.spells).toContain('insurance');
    expect(a.spellBlocked('insurance')).toBe('Assurance déjà active.');
  });

  it('gain de sorts « tous les N tours » : l’Écho ne compte pas comme un tour', async () => {
    const { sessions: [a, b], errors } = await game(2, { spellCfg: { ...cfg, everyTurns: 1, pool: ['spy', 'echo'] } });
    a.state.spells.push('spy', 'echo');
    a.shoot({ side: 'top', index: 0 }); // 0 : +1 sort
    await flush();
    b.shoot({ side: 'top', index: 0 }); // 1
    await flush();
    a.cast('spy'); // 2 : +1 sort
    await flush();
    b.shoot({ side: 'top', index: 1 }); // 3
    await flush();
    const before = a.state.spells.length;
    expect(a.cast('echo')).toBe(true); // 4 : -1 Écho, +1 Espion récupéré, aucun sort gagné
    await flush();
    expect(a.state.spells.length).toBe(before);
    a.shoot({ side: 'top', index: 2 }); // 5 : un vrai tour, +1 sort
    await flush();
    expect(a.state.spells.length).toBe(before + 1);
    expect(errors.flat()).toEqual([]);
  });

  it('Munitions limitées : l’Écho est gratuit et garde la main', async () => {
    const { a } = await afterRadar({ mode: 'ammo' });
    a.cast('echo');
    await flush();
    expect(a.ammoOf()).toBe(15);
    expect(a.isMyTurn).toBe(true);
  });

  it('chrono : comme après un Gel, le temps repart de la durée complète', async () => {
    const { a, b } = await afterRadar({ limit: 60 });
    a.cast('echo'); // 2
    await flush();
    expect(a.clockInfo?.player).toBe(0);
    expect(a.clockInfo!.ms).toBeGreaterThan(59_000);
    expect(b.clockInfo?.player).toBe(0);
    for (const s of [a, b]) {
      s.state.turnLimit = 0; // arrête les minuteurs
      s.resumeClock();
    }
  });

  it('contre le robot : l’Écho rend la main au joueur, le robot joue ensuite', async () => {
    const { a, b } = await botGame();
    a.state.spells.push('radar', 'echo');
    a.cast('radar', ROW0); // 0
    await flush();
    b.shoot({ side: 'top', index: 0 }); // 1
    await flush();
    a.cast('echo'); // 2
    await flush();
    expect(a.isMyTurn).toBe(true);
    a.shoot({ side: 'top', index: 4 }); // 3
    await flush();
    expect(b.isMyTurn).toBe(true);
  });

  it('se passer le téléphone : après l’Écho, c’est toujours au même joueur (pas d’écran de passage à afficher)', async () => {
    const { a, b } = await botGame('local');
    a.state.spells.push('radar', 'echo');
    a.cast('radar', ROW0); // 0
    await flush();
    b.shoot({ side: 'top', index: 0 }); // 1
    await flush();
    expect(a.cast('echo')).toBe(true); // 2
    await flush();
    for (const s of [a, b]) expect(s.attackerOf(3)).toBe(0);
    expect(b.state.log[2].action).toEqual({ kind: 'spell', spell: 'echo' });
    expect(b.state.selfLog['2']).toBeUndefined(); // l'autre joueur du téléphone ne sait pas quel sort est revenu
  });

  it('mode test : l’Écho est dans la réserve (×99) et se lance après un premier sort', async () => {
    const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'standard', robots: 1, delayMs: 0 });
    sb.newGame();
    sb.start();
    sb.me.setPlacement(sb.me.randomMyPlacement());
    expect(sb.me.markReady()).toBe(true);
    for (let i = 0; i < 200 && !(sb.me.isMyTurn && !sb.me.state.pending); i++) await flush(3);
    expect(sb.me.state.spells.filter((x) => x === 'echo')).toHaveLength(99);
    expect(sb.me.spellBlocked('echo')).not.toBeNull();
    expect(sb.me.cast('spy')).toBe(true);
    for (let i = 0; i < 200 && !(sb.me.isMyTurn && !sb.me.state.pending); i++) await flush(3);
    expect(sb.me.cast('echo')).toBe(true);
    expect(sb.me.state.spells.filter((x) => x === 'spy')).toHaveLength(99);
    sb.stop();
  });
});

describe('Écho à trois et quatre joueurs', () => {
  it('la rotation reprend après le lanceur ; Diversion survit à l’Écho', async () => {
    const { sessions: [a, b, c], errors } = await game(3);
    a.state.spells.push('divert');
    a.cast('divert', { who: 2 }); // 0 : Bo devra viser Cy
    await flush();
    b.state.spells.push('spy', 'echo');
    expect(b.forcedTarget).toBe(2);
    expect(b.spellBlocked('echo')).not.toBeNull();
    b.cast('spy', {}, undefined, 2); // 1
    await flush();
    c.shoot({ side: 'top', index: 0 }, 0); // 2
    await flush();
    a.shoot({ side: 'top', index: 0 }, 1); // 3
    await flush();
    expect(b.isMyTurn).toBe(true);
    a.state.spells.push('divert');
    // Bo : Écho, il garde la main
    expect(b.cast('echo')).toBe(true); // 4
    await flush();
    for (const s of [a, b, c]) expect(s.attackerOf(5)).toBe(1);
    b.shoot({ side: 'top', index: 0 }, 2); // 5
    await flush();
    for (const s of [a, b, c]) expect(s.attackerOf(6)).toBe(2);
    expect(errors.flat()).toEqual([]);
  });

  it('Diversion en cours puis Écho : l’obligation de viser reste', async () => {
    const { sessions: [a, b, c], errors } = await game(3);
    a.state.spells.push('radar');
    a.cast('radar', ROW0, undefined, 1); // 0
    await flush();
    b.shoot({ side: 'top', index: 0 }, 2); // 1
    await flush();
    c.state.spells.push('divert');
    c.cast('divert', { who: 1 }); // 2 : Ana devra viser Bo
    await flush();
    a.state.spells.push('echo');
    expect(a.forcedTarget).toBe(1);
    a.cast('echo'); // 3
    await flush();
    expect(a.forcedTarget).toBe(1);
    expect(a.targetBlocked(2)).toMatch(/Diversion/);
    expect(errors.flat()).toEqual([]);
  });

  it('Brouillard à quatre : les autres ne voient pas l’Écho, mais l’ordre des tours est le même partout', async () => {
    const { sessions, errors } = await game(4, { mode: 'fog' });
    const [a] = sessions;
    a.state.spells.push('spy', 'echo');
    a.cast('spy', {}, undefined, 1); // 0
    await flush();
    for (let i = 1; i <= 3; i++) {
      sessions[i].shoot({ side: 'top', index: i }, 0);
      await flush();
    }
    a.cast('echo'); // 4
    await flush();
    for (const s of sessions) expect(s.attackerOf(5)).toBe(0);
    expect(a.fogOf(a.state.log[4])).toBe('full');
    for (const s of sessions.slice(1)) expect(s.fogOf(s.state.log[4])).toBe('hidden');
    expect(errors.flat()).toEqual([]);
  });
});

describe('Écho : protocole, validation, reconnexion et historique', () => {
  it('forme : aucun champ en plus (le sort récupéré n’est jamais annoncé)', () => {
    expect(isValidResult({ kind: 'spell', spell: 'echo' })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'echo', got: 'radar' })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'echo', count: 1 })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'echo', countered: true })).toBe(false);
    expect(isValidTurn({ n: 1, by: 0, target: 0, action: { kind: 'spell', spell: 'echo' }, result: { kind: 'spell', spell: 'echo' } })).toBe(true);
  });

  it('Écho reçu d’un joueur qui n’a lancé aucun sort : refusé', async () => {
    const { sessions: [a, b], hub, errors } = await game(2);
    hub.ports[0].dropOutgoing = true;
    a.shoot({ side: 'top', index: 0 }); // l'action d'Ana se perd
    hub.ports[0].dropOutgoing = false;
    // Ana prétend jouer un Écho au tour 0 sans aucun sort avant
    send(b, 0, { t: 'turn', turn: { n: 0, by: 0, target: 0, action: { kind: 'spell', spell: 'echo' }, result: { kind: 'spell', spell: 'echo' } } });
    expect(b.state.log).toHaveLength(0);
    expect(errors[1].some((m) => m.includes('Écho sans sort lancé avant'))).toBe(true);
  });

  it('Écho absent des sorts de la partie : refusé chez les autres', async () => {
    const { a, b, errors } = await afterRadar({ spellCfg: { ...cfg, pool: cfg.pool.filter((x) => x !== 'echo') } });
    a.cast('echo'); // Ana a l'Écho en main (triche ou bug) mais il n'est pas dans la partie
    await flush();
    expect(b.state.log).toHaveLength(2);
    expect(errors[1].some((m) => m.includes('sort non autorisé'))).toBe(true);
  });

  it('joueur déconnecté pendant l’Écho : il le reçoit et le valide à la reconnexion', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { a, b, hub, errors } = await afterRadar({ stores });
    hub.setConnected(1, false);
    a.cast('echo'); // 2
    await flush();
    a.shoot({ side: 'top', index: 5 }); // 3 : en attente (Bo absent)
    await flush();
    b.detach();
    const b2 = PlayerSession.load(stores[1], 'k1')!;
    hub.setConnected(1, true);
    b2.attach(hub.ports[1]);
    await flush();
    expect(b2.state.log[2].action).toEqual({ kind: 'spell', spell: 'echo' });
    expect(b2.state.log[3]?.action).toEqual({ kind: 'shot', edge: { side: 'top', index: 5 } });
    expect(b2.isMyTurn).toBe(true);
    expect(PlayerSession.load(stores[0], 'k0')!.state.selfLog['2']).toBe('radar');
    expect(errors.flat()).toEqual([]);
  });

  it('revue de la partie : le sort récupéré est connu de son auteur seulement', async () => {
    const { a, b } = await afterRadar();
    const stores = [new MemStore(), new MemStore()];
    new HistoryRecorder(stores[0], () => 1).watch([a]);
    new HistoryRecorder(stores[1], () => 1).watch([b]);
    a.cast('echo'); // 2
    await flush();
    await playToEnd([a, b]);
    const ga = loadHistory(stores[0]).games[0];
    const gb = loadHistory(stores[1]).games[0];
    expect(ga.views['0'].self['2']).toBe('radar');
    expect(gb.views['1'].self['2']).toBeUndefined(); // Bo ne sait pas quel sort est revenu
    const replay = replaySession(ga, CLASSIC_SET, 0, 3);
    expect(describeSpell(replay.state.log[2], cat, replay.state.selfLog['2'], nm, 0)).toBe('Écho : Radar revient dans ta réserve');
  });
});
