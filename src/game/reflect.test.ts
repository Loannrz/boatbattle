/** Renvoi : sort secret qui renvoie le prochain tir reçu sur la grille du tireur (résultat privé au lanceur). */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_GRID_SIZE, DEFAULT_SPELL_CONFIG, SPELL_IDS, SPELLS_SINCE_LEGACY, buildGrid, catalogOf, fogLevel, randomPlacement, seededRandom, spellDef, traceFront, traceLaser, withNewSpells, type Edge, type Side } from '../engine';
import { reflectText } from '../ui/spellText';
import { activeEffects } from '../ui/spellVisual';
import { PROTOCOL_VERSION, isValidResult, isValidTurn, parseMessage, type PlayerIndex, type ShotOutcome } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent, type TurnEntry } from './session';
import { Sandbox } from './sandbox';
import { createLocalHub, createLocalPair } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
const names = ['Ana', 'Bo', 'Cy', 'Dee'];

class MemStore implements KeyValueStore {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

async function game(n: number, opts: { mode?: 'ammo' | 'fog'; stores?: (MemStore | null)[] } = {}) {
  const hub = createLocalHub(n);
  const rng = seededRandom(5);
  let used = false;
  const hostRandom = () => (used ? rng() : ((used = true), 0.5 / n)); // le joueur 0 commence
  const store = (i: number) => opts.stores?.[i] ?? null;
  const sessions: PlayerSession[] = [new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg, undefined, 0, opts.mode ?? 'standard'), store(0), 'k0', hostRandom)];
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), store(i), `k${i}`, seededRandom(100 + i)));
  const errors: string[][] = sessions.map(() => []);
  const events: SessionEvent[][] = sessions.map(() => []);
  sessions.forEach((s, i) => {
    s.onEvent((e) => {
      events[i].push(e);
      if (e.type === 'error') errors[i].push(e.message);
    });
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
  for (const list of [...errors, ...events]) list.length = 0; // la mise en place (salon à 3) peut signaler un échange avant l'arrivée de l'identifiant de partie
  return { sessions, errors, events, hub };
}

/** Résultat attendu d'un tir sur la VRAIE grille de `s` (sans pièce coulée, sans Brume ni Leurre). */
function traceOn(s: PlayerSession, edges: Edge[]): ShotOutcome[] {
  const grid = buildGrid(s.state.placement, cat);
  return edges.map((edge) => {
    const r = traceLaser(grid, edge);
    const colors = r.hits.map((id) => cat.pieces.find((p) => p.id === id)!.color);
    return r.ghosts.length ? { exit: r.exit, colors, ghosts: r.ghosts.length } : { exit: r.exit, colors };
  });
}

const ALL_EDGES: Edge[] = (['top', 'bottom', 'left', 'right'] as Side[]).flatMap((side) => Array.from({ length: DEFAULT_GRID_SIZE }, (_, index) => ({ side, index })));

/** Un bord dont le tir touche une couleur sur la grille de `shooter` et donne un autre résultat sur celle de `caster`. */
function telling(shooter: PlayerSession, caster: PlayerSession, skip = 0): Edge {
  let seen = 0;
  for (const edge of ALL_EDGES) {
    const mine = traceOn(shooter, [edge])[0];
    const theirs = traceOn(caster, [edge])[0];
    if (mine.colors.length && JSON.stringify(mine) !== JSON.stringify(theirs) && seen++ >= skip) return edge;
  }
  throw new Error('aucun bord distinctif');
}

/** Trois bords voisins (Salve) qui touchent quelque chose chez `shooter`. */
function salveEdges(shooter: PlayerSession): Edge[] {
  for (const side of ['top', 'left', 'bottom', 'right'] as Side[])
    for (let i = 0; i + 2 < DEFAULT_GRID_SIZE; i++) {
      const edges = [0, 1, 2].map((k) => ({ side, index: i + k }));
      if (traceOn(shooter, edges).some((x) => x.colors.length)) return edges;
    }
  throw new Error('aucune salve utile');
}

const nm = (i: number) => names[i];

describe('Renvoi : définition', () => {
  it('sort secret sur soi, sans paramètre, nouveau pour les anciens réglages', () => {
    expect(spellDef('reflect')).toMatchObject({ name: 'Renvoi', target: 'self', param: 'none', visibility: 'secret' });
    expect(SPELL_IDS).toContain('reflect');
    expect(SPELLS_SINCE_LEGACY).toContain('reflect');
    const saved = { ...DEFAULT_SPELL_CONFIG, pool: SPELL_IDS.filter((id) => id !== 'reflect' && id !== 'radar') };
    expect(withNewSpells(saved, SPELL_IDS.filter((id) => id !== 'reflect')).pool).toContain('reflect');
    expect(withNewSpells(saved, undefined).pool).toContain('reflect');
    expect(withNewSpells(saved, undefined).pool).not.toContain('radar');
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(7);
  });
});

describe('Renvoi : à deux joueurs', () => {
  it('tir simple : renvoyé sur la grille du tireur, résultat chez le lanceur seul, tour du tireur consommé', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    expect(a.cast('reflect')).toBe(true); // tour 0 : sort secret
    await flush();
    expect(a.state.fx.reflect).toBe(true);
    expect(b.state.log[0].action).toEqual({ kind: 'spell', spell: 'self' }); // personne ne sait que c'est un Renvoi
    expect(a.state.selfLog['0']).toBe('reflect');
    const edge = telling(b, a);
    expect(b.shoot(edge)).toBe(true); // tour 1
    await flush();
    for (const s of [a, b]) expect(s.state.log[1].result).toEqual({ kind: 'shot', reflected: true });
    const expected = traceOn(b, [edge]);
    expect(a.state.log[1].reflectIn).toEqual(expected);
    expect(a.state.log[1].secret).toBeUndefined(); // la grille du lanceur n'est pas touchée
    expect(b.state.log[1].reflectIn).toBeUndefined();
    expect(b.state.log[1].reflectOut).toEqual(expected); // gardé pour le renvoyer, jamais affiché
    expect(a.state.fx.reflect).toBe(false);
    // le tireur ne rejoue pas
    expect(a.isMyTurn).toBe(true);
    expect(b.isMyTurn).toBe(false);
    // textes : le lanceur voit le résultat, le tireur non
    const ea = a.state.log[1];
    const eb = b.state.log[1];
    expect(reflectText(ea, nm, 0)).toMatch(/^Tir de Bo renvoyé sur sa grille : /);
    expect(reflectText(eb, nm, 1)).toBe('Tir renvoyé par Ana : seul Ana voit le résultat');
    expect(reflectText(ea, nm, 0)).toContain('→');
    expect(reflectText(ea, nm, 0)).not.toContain('attente');
    expect(errors.flat()).toEqual([]);
  });

  it('Tir de face renvoyé : couleur et distance sur la grille du tireur', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    b.state.spells.push('front');
    expect(b.cast('front')).toBe(true); // 1 : ne prend pas le tour
    await flush();
    const grid = buildGrid(b.state.placement, cat);
    const edge = ALL_EDGES.find((e) => traceFront(grid, e).hit)!;
    const hit = traceFront(grid, edge).hit!;
    expect(b.shoot(edge)).toBe(true); // 2 : tir de face
    await flush();
    const turn = a.state.log[2];
    expect(turn.action).toEqual({ kind: 'shot', edge, front: true });
    expect(turn.result).toEqual({ kind: 'shot', reflected: true });
    expect(isValidTurn(turn)).toBe(true);
    expect(turn.reflectIn).toEqual([{ exit: edge, colors: [], front: { color: cat.pieces.find((p) => p.id === hit.pieceId)!.color, dist: hit.dist } }]);
    expect(reflectText(turn, nm, 0)).toMatch(/Tir de face en .* à \d+ case/);
    expect(a.isMyTurn).toBe(true);
    expect(errors.flat()).toEqual([]);
  });

  it('Salve renvoyée : les trois lasers, un résultat chacun ; munitions décomptées au tireur', async () => {
    const { sessions: [a, b], errors } = await game(2, { mode: 'ammo' });
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edges = salveEdges(b);
    b.state.spells.push('salve');
    expect(b.cast('salve', { edges })).toBe(true); // 1
    await flush();
    const turn = a.state.log[1];
    expect(turn.result).toEqual({ kind: 'spell', spell: 'salve', reflected: true });
    expect(turn.reflectIn).toEqual(traceOn(b, edges));
    expect(b.state.log[1].result).toEqual(turn.result);
    expect(b.ammoOf()).toBe(15 - 3);
    expect(a.ammoOf()).toBe(15);
    expect(errors.flat()).toEqual([]);
  });

  it('Brume du tireur appliquée et consommée, Brume et Leurre du lanceur conservés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('fog', 'reflect', 'decoy');
    b.state.spells.push('fog');
    a.cast('fog'); // 0
    await flush();
    b.cast('fog'); // 1
    await flush();
    a.cast('reflect'); // 2
    await flush();
    const edge = telling(b, a);
    b.shoot(edge); // 3
    await flush();
    expect(b.state.fx.fog).toBe(false); // consommée par le tir renvoyé
    expect(a.state.fx.fog).toBe(true); // ma grille n'a pas été touchée
    const empty = traceLaser(buildGrid([], cat), edge);
    expect(a.state.log[3].reflectIn).toEqual([{ exit: empty.exit, colors: [] }]); // grille vue vide
    // le Leurre du lanceur reste armé aussi
    a.cast('decoy'); // 4
    await flush();
    b.shoot(edge); // 5 : tir normal, ma Brume s'applique enfin
    await flush();
    expect(a.state.log[5].result).toEqual({ kind: 'shot', exit: empty.exit, colors: [expect.any(String)] }); // Brume (vide) + Leurre (fausse couleur)
    expect(a.state.fx.fog).toBe(false);
    expect(errors.flat()).toEqual([]);
  });

  it('le Renvoi du tireur ne joue pas sur son propre tir renvoyé', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    b.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    b.cast('reflect'); // 1
    await flush();
    a.shoot({ side: 'top', index: 0 }); // 2 : renvoyé par Bo sur la grille d'Ana
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'shot', reflected: true });
    expect(b.state.log[2].reflectIn).toEqual(traceOn(a, [{ side: 'top', index: 0 }]));
    expect(a.state.fx.reflect).toBe(true); // le Renvoi d'Ana attend toujours un tir reçu
    expect(errors.flat()).toEqual([]);
  });

  it('relancé pendant qu’il est armé : permis comme Brume, sans cumul', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect', 'reflect');
    b.state.spells.push('fog');
    a.cast('reflect'); // 0
    await flush();
    b.cast('fog'); // 1
    await flush();
    expect(a.spellBlocked('reflect')).toBeNull();
    expect(a.cast('reflect')).toBe(true); // 2
    await flush();
    b.shoot({ side: 'left', index: 3 }); // 3 : renvoyé
    await flush();
    a.shoot({ side: 'left', index: 3 }); // 4
    await flush();
    b.shoot({ side: 'left', index: 4 }); // 5 : plus de Renvoi
    await flush();
    expect(a.state.log[3].result).toMatchObject({ reflected: true });
    expect(a.state.log[5].result).not.toMatchObject({ reflected: true });
    expect(a.state.log[5].result.kind).toBe('shot');
    expect(errors.flat()).toEqual([]);
  });

  it('Mouchard révèle le Renvoi comme tout sort secret', async () => {
    const { sessions: [a, b] } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    b.state.spells.push('snitch');
    expect(b.cast('snitch')).toBe(true); // 1
    await flush();
    const r = b.state.log[1].result;
    expect(r.kind === 'spell' && r.last).toEqual({ spell: 'reflect', n: 0 });
  });
});

describe('Renvoi : à trois joueurs', () => {
  it('le lanceur reçoit le résultat, les autres voient « renvoyé » et ne reçoivent jamais le message privé', async () => {
    const { sessions: [a, b, c], hub, errors } = await game(3);
    const seen: string[] = [];
    const orig = hub.ports[0].onMessage!;
    hub.ports[0].onMessage = (m, f) => {
      seen.push(String(m));
      orig(m, f);
    };
    a.shoot({ side: 'top', index: 0 }, 2); // 0 : Ana → Cy
    await flush();
    b.state.spells.push('reflect');
    b.cast('reflect'); // 1 : Bo
    await flush();
    const edge = telling(c, b);
    expect(c.shoot(edge, 1)).toBe(true); // 2 : Cy → Bo, renvoyé
    await flush();
    for (const s of [a, b, c]) expect(s.state.log[2].result).toEqual({ kind: 'shot', reflected: true });
    expect(b.state.log[2].reflectIn).toEqual(traceOn(c, [edge]));
    expect(a.state.log[2].reflectIn).toBeUndefined();
    expect(a.state.log[2].reflectOut).toBeUndefined();
    expect(c.state.log[2].reflectIn).toBeUndefined();
    expect(seen.some((m) => m.includes('"t":"reflect"'))).toBe(false);
    expect(JSON.stringify(a.state.log)).not.toMatch(/reflectIn|reflectOut/); // l'hôte (tiers) ne sait rien de plus
    expect(reflectText(a.state.log[2], nm, 0)).toBe('Tir renvoyé par Bo');
    expect(a.attackerOf(3)).toBe(0); // le tour de Cy est passé
    expect(errors.flat()).toEqual([]);
  });

  it('Brouillard : les autres ne voient rien, le tireur voit son tour sans résultat, le lanceur voit son résultat', async () => {
    const { sessions: [a, b, c], events, errors } = await game(3, { mode: 'fog' });
    a.shoot({ side: 'top', index: 0 }, 2); // 0
    await flush();
    b.state.spells.push('reflect');
    b.cast('reflect'); // 1
    await flush();
    expect(activeEffects(b).some((x) => x.startsWith('Renvoi'))).toBe(true); // puce visible même en Brouillard : quand il sert, le lanceur reçoit le résultat
    const edge = telling(c, b);
    c.shoot(edge, 1); // 2
    await flush();
    const e = b.state.log[2];
    expect(a.fogOf(a.state.log[2])).toBe('hidden');
    expect(c.fogOf(c.state.log[2])).toBe('full');
    expect(b.fogOf(e)).toBe('full');
    expect(fogLevel('fog', e, 1)).toBe('full');
    expect(e.reflectIn).toEqual(traceOn(c, [edge]));
    expect(events[1].some((x) => x.type === 'reflected')).toBe(true);
    expect(reflectText(c.state.log[2], nm, 2)).toBe('Tir renvoyé par Bo : seul Bo voit le résultat');
    expect(errors.flat()).toEqual([]);
  });

  it('hors Brouillard, la puce d’effet actif est affichée', async () => {
    const { sessions: [a] } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect');
    expect(activeEffects(a)).toContain('Renvoi : le prochain tir reçu sera renvoyé sur la grille du tireur');
  });
});

describe('Renvoi : reconnexion et sauvegarde', () => {
  it('message privé perdu : le tireur le renvoie à la reconnexion, le lanceur le garde après rechargement', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b], hub, errors } = await game(2, { stores });
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edge = telling(b, a);
    b.shoot(edge); // 1 (l'action est partie)
    hub.ports[1].dropOutgoing = true; // le résultat privé sera perdu
    await flush();
    expect(b.state.log[1].reflectOut).toEqual(traceOn(b, [edge]));
    expect(a.state.log[1].reflectIn).toBeUndefined();
    hub.ports[1].dropOutgoing = false;
    hub.setConnected(1, false);
    hub.setConnected(1, true);
    await flush();
    expect(a.state.log[1].reflectIn).toEqual(traceOn(b, [edge]));
    const reloaded = PlayerSession.load(stores[0], 'k0')!;
    expect(reloaded.state.log[1].reflectIn).toEqual(traceOn(b, [edge]));
    expect(errors.flat()).toEqual([]);
  });

  it('tireur déconnecté avant le résultat public, puis rechargé : il calcule en se resynchronisant et envoie', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b], hub, errors } = await game(2, { stores });
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edge = telling(b, a);
    b.shoot(edge); // 1
    hub.setConnected(1, false); // le tour calculé par Ana ne lui parvient pas
    await flush();
    expect(a.state.log[1].result).toEqual({ kind: 'shot', reflected: true });
    expect(b.state.log.length).toBe(1);
    expect(b.state.pending).not.toBeNull();
    // Bo recharge l'app : nouvelle session lue du stockage, sur le même lien
    b.detach();
    const b2 = PlayerSession.load(stores[1], 'k1')!;
    hub.setConnected(1, true);
    b2.attach(hub.ports[1]);
    await flush();
    expect(b2.state.log[1].result).toEqual({ kind: 'shot', reflected: true });
    expect(b2.state.log[1].reflectOut).toEqual(traceOn(b2, [edge]));
    expect(a.state.log[1].reflectIn).toEqual(traceOn(b2, [edge]));
    expect(b2.state.pending).toBeNull();
    expect(errors.flat()).toEqual([]);
  });
});

describe('Renvoi : validation', () => {
  async function waiting() {
    const g = await game(3);
    const [a, b, c] = g.sessions;
    a.shoot({ side: 'top', index: 0 }, 2); // 0
    await flush();
    b.state.spells.push('reflect');
    b.cast('reflect'); // 1
    await flush();
    const edge = telling(c, b);
    c.shoot(edge, 1); // 2
    g.hub.ports[2].dropOutgoing = true; // le vrai résultat privé de Cy n'arrive pas
    await flush();
    g.hub.ports[2].dropOutgoing = false;
    expect(b.state.log[2].reflectIn).toBeUndefined();
    return { ...g, a, b, c, edge };
  }
  const send = (s: PlayerSession, from: PlayerIndex, msg: unknown) => s.receive(JSON.stringify(msg), from);

  it('résultat privé malformé ou mal adressé : refusé ; le bon est accepté, puis figé', async () => {
    const { b, c, edge, errors } = await waiting();
    const good = traceOn(c, [edge]);
    const other = cat.pieces.map((p) => p.color).find((col) => !good[0].colors.includes(col))!;
    send(b, 2, { t: 'reflect', n: 2, shots: [...good, ...good] }); // trop de résultats
    send(b, 2, { t: 'reflect', n: 2, shots: [{ ...good[0], colors: [], front: null }] }); // face pour un tir ordinaire
    send(b, 2, { t: 'reflect', n: 2, shots: [{ ...good[0], colors: ['nope'] }] }); // couleur hors palette (refusé à la lecture)
    send(b, 2, { t: 'reflect', n: 2, shots: [{ ...good[0], exit: { side: 'top', index: 10 } }] }); // bord hors de la grille
    send(b, 0, { t: 'reflect', n: 2, shots: good }); // pas le tireur
    send(b, 2, { t: 'reflect', n: 0, shots: good }); // tour qui n'est pas un tir renvoyé
    expect(b.state.log[2].reflectIn).toBeUndefined();
    expect(b.state.log[0].reflectIn).toBeUndefined();
    expect(errors[1].map((m) => m.replace(/^.*\((.*)\).*$/, '$1'))).toEqual(['nombre de résultats différent du nombre de lasers', 'résultat de face pour un tir ordinaire', 'aucun tir renvoyé par toi à ce tour', 'aucun tir renvoyé par toi à ce tour']);
    send(b, 2, { t: 'reflect', n: 2, shots: good });
    expect(b.state.log[2].reflectIn).toEqual(good);
    send(b, 2, { t: 'reflect', n: 2, shots: [{ ...good[0], colors: [other] }] }); // différent du premier : refusé
    expect(b.state.log[2].reflectIn).toEqual(good);
    expect(errors[1].length).toBe(5);
    send(b, 2, { t: 'reflect', n: 2, shots: good }); // renvoi identique (reconnexion) : sans bruit
    expect(errors[1].length).toBe(5);
  });

  it('forme : « renvoyé » seulement pour un tir, sans aucun résultat public', () => {
    expect(isValidResult({ kind: 'shot', reflected: true })).toBe(true);
    expect(isValidResult({ kind: 'shot', reflected: true, exit: { side: 'top', index: 0 }, colors: [] })).toBe(false);
    expect(isValidResult({ kind: 'shot', reflected: false })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'salve', reflected: true })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'salve', reflected: true, shots: [] })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'radar', reflected: true })).toBe(false);
    const claim = { n: 3, by: 0, target: 1, action: { kind: 'claim', claim: { color: 'red', shape: 'x', cells: [{ r: 0, c: 0 }] } }, result: { kind: 'claim', ok: false, reflected: true } };
    expect(isValidTurn(claim)).toBe(false);
    expect(isValidTurn({ n: 3, by: 0, target: 1, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', reflected: true } })).toBe(true);
    expect(parseMessage({ t: 'reflect', n: 1, shots: [] })).toBeNull();
    expect(parseMessage({ t: 'reflect', n: 1, shots: [{ exit: { side: 'top', index: 0 }, colors: [], front: { color: 'red', dist: 11 } }] })).toBeNull();
  });

  it('tour « renvoyé » refusé si le journal ne le permet pas (aucun sort secret depuis le dernier Renvoi)', async () => {
    const { sessions: [a, b], hub, errors } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0 : normal
    await flush();
    // Bo tire ; son action est perdue, et un faux « renvoyé » arrive d'Ana qui n'a lancé aucun sort secret
    hub.ports[1].dropOutgoing = true;
    b.shoot({ side: 'top', index: 1 });
    const forged = { n: 1, by: 1, target: 0, action: { kind: 'shot', edge: { side: 'top', index: 1 } }, result: { kind: 'shot', reflected: true } };
    b.receive(JSON.stringify({ t: 'turn', turn: forged }), 0);
    expect(b.state.log.length).toBe(1);
    expect(errors[1].some((m) => m.includes('Renvoi sans sort secret'))).toBe(true);
  });
});

describe('Renvoi : un seul téléphone, robot, mode test', () => {
  it('robot (ou téléphone passé) qui tire sur un joueur en Renvoi : calcul local sur la grille du robot', async () => {
    const [ta, tb] = createLocalPair();
    const gid = newGameId();
    const a = new PlayerSession(freshState('bot', 0, 'Moi', gid, CLASSIC_SET, cfg, ['Moi', 'Robot']), null, '', () => 0.1);
    const b = new PlayerSession(freshState('bot', 1, 'Robot', gid, CLASSIC_SET, cfg, ['Moi', 'Robot']), null, '', seededRandom(3));
    a.attach(ta);
    b.attach(tb);
    a.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
    b.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
    a.markReady();
    b.markReady();
    await flush();
    expect(a.isMyTurn).toBe(true);
    a.state.spells.push('reflect');
    a.cast('reflect');
    await flush();
    const edge = telling(b, a);
    expect(b.shoot(edge)).toBe(true); // ce que fait le robot à son tour
    await flush();
    expect(a.state.log[1].reflectIn).toEqual(traceOn(b, [edge]));
    expect(a.isMyTurn).toBe(true);
  });

  it('mode test : Renvoi est dans la réserve et lançable ; le tir du robot est renvoyé', async () => {
    const sb = new Sandbox({ name: 'Moi', set: CLASSIC_SET, mode: 'standard', robots: 1, delayMs: 0 });
    sb.newGame();
    sb.start();
    sb.me.setPlacement(randomPlacement(cat));
    sb.me.markReady();
    const mine = () => sb.me.isMyTurn && !sb.me.state.pending;
    for (let i = 0; i < 200 && !mine(); i++) await flush(3);
    expect(sb.me.state.spells.filter((x) => x === 'reflect').length).toBe(99);
    expect(sb.me.spellBlocked('reflect')).toBeNull();
    expect(sb.me.cast('reflect')).toBe(true);
    await flush(5);
    for (let i = 0; i < 200 && !mine(); i++) await flush(3);
    await flush(10);
    const hit = sb.me.state.log.find((e: TurnEntry) => e.by === 1 && e.result.kind === 'shot' && e.result.reflected);
    expect(hit).toBeDefined();
    expect(hit!.reflectIn).toHaveLength(1);
    sb.stop();
  });
});
