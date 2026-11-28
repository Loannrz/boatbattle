import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, SPELLS, SPELL_IDS, catalogOf, randomPlacement, seededRandom, spellDef, type GameModeId } from '../engine';
import { describeSpell } from '../ui/spellText';
import { isValidResult, isValidTurn, type PlayerIndex } from './protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore, type SessionEvent } from './session';
import { createLocalHub } from './transport';

const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };
const names = ['Ana', 'Bo', 'Cy'];
const nm = (i: number) => names[i];

/** Partie à n joueurs (le joueur 0 commence), sans sort au départ. */
async function game(n: number, mode: GameModeId = 'standard') {
  const hub = createLocalHub(n);
  const sessions: PlayerSession[] = [];
  let used = false;
  const rng = seededRandom(5);
  const hostRandom = () => (used ? rng() : ((used = true), 0.1 / n));
  sessions.push(new PlayerSession(freshState('online', 0, names[0], newGameId(), CLASSIC_SET, cfg, undefined, 0, mode), null, '', hostRandom));
  for (let i = 1; i < n; i++) sessions.push(new PlayerSession(freshState('online', i as PlayerIndex, names[i], '', null), null, '', seededRandom(100 + i)));
  const evs = sessions.map((s) => {
    const out: SessionEvent[] = [];
    s.onEvent((e) => out.push(e));
    return out;
  });
  sessions.forEach((s, i) => s.attach(hub.ports[i]));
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
  return { sessions, evs };
}

const give = (s: PlayerSession, ...ids: string[]) => s.state.spells.push(...ids);
const edge = (i: number) => ({ side: 'top' as const, index: i });

/** À deux : Ana tire (0), Bo lance Contre-espionnage (1), Ana tire (2), Bo tire (3) ; Ana joue le tour 4. */
async function armedPair(anaSpells: string[], boSpells: string[] = []) {
  const g = await game(2);
  const [a, b] = g.sessions;
  give(a, ...anaSpells);
  give(b, 'counterspy', ...boSpells);
  a.shoot(edge(0));
  await flush();
  expect(b.cast('counterspy')).toBe(true);
  await flush();
  a.shoot(edge(1));
  await flush();
  b.shoot(edge(1));
  await flush();
  expect(a.isMyTurn).toBe(true);
  return g;
}

describe('Contre-espionnage : définition', () => {
  it('sort secret sur soi, sans paramètre, présent à deux joueurs', () => {
    expect(spellDef('counterspy')).toMatchObject({ name: 'Contre-espionnage', target: 'self', param: 'none', visibility: 'secret' });
    expect(spellDef('counterspy')!.minPlayers).toBeUndefined();
    expect(SPELL_IDS).toContain('counterspy');
    expect(SPELLS.filter((d) => d.id === 'counterspy')).toHaveLength(1);
  });
});

describe('Contre-espionnage à deux joueurs', () => {
  it('Radar contré : rien chez le lanceur, avertissement chez la cible, effet consommé', async () => {
    const { sessions: [a, b], evs } = await armedPair(['radar', 'radar']);
    expect(b.state.fx.counterspy).toBe(true);
    expect(a.cast('radar', { axis: 'row', index: 0 })).toBe(true); // tour 4
    await flush();
    const ra = a.state.log[4];
    expect(ra.result).toEqual({ kind: 'spell', spell: 'radar', countered: true });
    expect(b.state.log[4].result).toEqual(ra.result);
    expect(b.state.fx.counterspy).toBe(false);
    expect(evs[1].some((e) => e.type === 'incoming' && e.entry.n === 4 && e.entry.result.kind === 'spell' && e.entry.result.countered === true)).toBe(true);
    expect(describeSpell(b.state.log[4], cat, undefined, nm, 1)).toBe('Ana a lancé Radar sur toi : contré, il n’a rien appris');
    expect(describeSpell(ra, cat, undefined, nm, 0)).toBe('Contré par Contre-espionnage : ton sort n’a rien donné (Radar)');
    // le sort et le tour du lanceur sont consommés
    expect(a.state.spells).toEqual(['radar']);
    expect(a.isMyTurn).toBe(false);
    // l'effet ne sert qu'une fois : le Radar suivant donne un vrai résultat
    b.shoot(edge(2)); // 5
    await flush();
    expect(a.cast('radar', { axis: 'row', index: 0 })).toBe(true); // 6
    await flush();
    const r2 = a.state.log[6].result;
    expect(r2.kind === 'spell' && r2.countered).toBeUndefined();
    expect(r2.kind === 'spell' && typeof r2.count).toBe('number');
  });

  it('Révélation contrée : rien n’est noté dans le carnet du lanceur', async () => {
    const { sessions: [a] } = await armedPair(['reveal']);
    expect(a.cast('reveal', { r: 0, c: 0 })).toBe(true);
    await flush();
    expect(a.state.log[4].result).toEqual({ kind: 'spell', spell: 'reveal', countered: true });
    expect(a.state.notes['1']?.marks ?? {}).toEqual({});
  });

  it('Vol de sort contré : les réserves ne changent pas', async () => {
    const { sessions: [a, b] } = await armedPair(['steal'], ['draw', 'fog']);
    const before = [...b.state.spells];
    expect(a.cast('steal')).toBe(true);
    await flush();
    expect(a.state.log[4].result).toEqual({ kind: 'spell', spell: 'steal', countered: true });
    expect(a.state.spells).toEqual([]); // rien volé, le Vol de sort est dépensé
    expect(b.state.spells).toEqual(before);
  });

  it('Sabotage contré : rien n’est détruit', async () => {
    const { sessions: [a, b] } = await armedPair(['sabotage'], ['draw']);
    expect(a.cast('sabotage')).toBe(true);
    await flush();
    expect(b.state.spells).toEqual(['draw']);
  });

  it('Silence contré : la cible peut lancer un sort à son tour', async () => {
    const { sessions: [a, b] } = await armedPair(['silence'], ['draw']);
    expect(a.cast('silence')).toBe(true);
    await flush();
    expect(b.state.silenced).toBe(false);
    expect(b.spellBlocked('draw')).toBeNull();
  });

  it('Mouchard contré : rien de révélé ; non contré, il révèle Contre-espionnage', async () => {
    const { sessions: [a, b] } = await armedPair(['snitch', 'snitch']);
    expect(a.cast('snitch')).toBe(true); // 4 : contré
    await flush();
    expect(a.state.log[4].result).toEqual({ kind: 'spell', spell: 'snitch', countered: true });
    b.shoot(edge(2)); // 5
    await flush();
    expect(a.cast('snitch')).toBe(true); // 6 : non contré
    await flush();
    const r = a.state.log[6].result;
    expect(r.kind === 'spell' && r.last).toEqual({ spell: 'counterspy', n: 1 });
  });

  it('un tir ne consomme pas l’effet, ni un sort public (Gel, Double tir)', async () => {
    const { sessions: [a, b] } = await armedPair(['freeze', 'double', 'radar']);
    expect(a.cast('freeze')).toBe(true); // 4 : ne prend pas le tour
    await flush();
    expect(b.state.fx.counterspy).toBe(true);
    expect(a.shoot(edge(2))).toBe(true); // 5 : tir
    await flush();
    expect(b.state.fx.counterspy).toBe(true);
    expect(a.isMyTurn).toBe(true); // Bo est gelé
    expect(a.cast('double', { edges: [edge(3), { side: 'left', index: 2 }] })).toBe(true); // 6 : sort public
    await flush();
    expect(b.state.fx.counterspy).toBe(true);
    b.shoot(edge(4)); // 7
    await flush();
    expect(a.cast('radar', { axis: 'row', index: 0 })).toBe(true); // 8 : le premier sort privé est contré
    await flush();
    expect(a.state.log[8].result).toEqual({ kind: 'spell', spell: 'radar', countered: true });
  });

  it('relancer pendant qu’il est armé : comme Brume, accepté (une seule charge)', async () => {
    const { sessions: [a, b] } = await game(2);
    give(b, 'counterspy', 'counterspy', 'fog', 'fog');
    a.shoot(edge(0));
    await flush();
    expect(b.cast('counterspy')).toBe(true);
    await flush();
    a.shoot(edge(1));
    await flush();
    expect(b.cast('counterspy')).toBe(true);
    expect(b.state.fx.counterspy).toBe(true);
    await flush();
    a.shoot(edge(2));
    await flush();
    expect(b.cast('fog')).toBe(true);
    await flush();
    a.shoot(edge(3));
    await flush();
    expect(b.cast('fog')).toBe(true); // Brume non plus n'est pas refusée
  });

  it('réserve de test (99 exemplaires) : le sort se lance', async () => {
    const { sessions: [a, b] } = await game(2);
    give(b, ...Array.from({ length: 99 }, () => 'counterspy'));
    a.shoot(edge(0));
    await flush();
    expect(b.spellBlocked('counterspy')).toBeNull();
  });
});

describe('Contre-espionnage à trois joueurs', () => {
  async function three(mode: GameModeId = 'standard') {
    const g = await game(3, mode);
    const [a, b, c] = g.sessions;
    give(a, 'radar', 'radar');
    give(b, 'counterspy');
    a.shoot(edge(0), 2); // 0
    await flush();
    expect(b.cast('counterspy')).toBe(true); // 1
    await flush();
    c.shoot(edge(0), 0); // 2
    await flush();
    return g;
  }

  it('Radar contré : les autres ne voient que le sort privé masqué', async () => {
    const { sessions: [a, b, c], evs } = await three();
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 1)).toBe(true); // 3
    await flush();
    expect(a.state.log[3].result).toEqual({ kind: 'spell', spell: 'radar', countered: true });
    expect(b.state.log[3].result).toEqual({ kind: 'spell', spell: 'radar', countered: true });
    expect(c.state.log[3].action).toEqual({ kind: 'spell', spell: 'hidden' });
    expect(c.state.log[3].result).toEqual({ kind: 'spell', spell: 'hidden' });
    expect(evs[1].some((e) => e.type === 'incoming' && e.entry.n === 3)).toBe(true);
    expect(b.state.fx.counterspy).toBe(false);
  });

  it('seul le sort lancé sur moi compte : un sort privé sur un tiers ne consomme rien', async () => {
    const { sessions: [a, b] } = await three();
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 2)).toBe(true); // sur Cy, pas sur Bo
    await flush();
    expect(b.state.fx.counterspy).toBe(true);
    const r = a.state.log[3].result;
    expect(r.kind === 'spell' && r.countered).toBeUndefined();
  });

  it('Brouillard : la cible reçoit l’avertissement, le tiers ne voit rien', async () => {
    const { sessions: [a, b, c] } = await three('fog');
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 1)).toBe(true);
    await flush();
    expect(b.state.log[3].result).toEqual({ kind: 'spell', spell: 'radar', countered: true });
    expect(b.fogOf(b.state.log[3])).toBe('full'); // la cible : avertissement
    expect(a.fogOf(a.state.log[3])).toBe('full'); // le lanceur : son propre tour
    expect(c.fogOf(c.state.log[3])).toBe('hidden'); // le tiers : rien
  });

  it('Brouillard : un sort privé ordinaire reste caché à sa cible', async () => {
    const { sessions: [a, b] } = await three('fog');
    b.state.fx.counterspy = false;
    expect(a.cast('radar', { axis: 'row', index: 0 }, undefined, 1)).toBe(true);
    await flush();
    expect(b.fogOf(b.state.log[3])).toBe('hidden');
  });
});

describe('Contre-espionnage : sauvegarde et protocole', () => {
  it('le drapeau survit à la sauvegarde (comme Brume)', () => {
    const items = new Map<string, string>();
    const store: KeyValueStore = { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k) };
    const st = freshState('online', 1, 'Bo', newGameId(), CLASSIC_SET, cfg);
    st.fx.counterspy = true;
    st.fx.fog = true;
    store.setItem('k', JSON.stringify(st));
    const back = PlayerSession.load(store, 'k')!;
    expect(back.state.fx).toMatchObject({ counterspy: true, fog: true });
  });

  const res = (extra: Record<string, unknown>, spell = 'radar') => ({ kind: 'spell', spell, ...extra });
  it('accepte countered seul, sur un sort privé qui vise un adversaire', () => {
    for (const spell of ['reveal', 'loupe', 'radar', 'histo', 'prisme', 'sonar', 'hint', 'diag', 'half', 'ring', 'center', 'colorscan', 'spy', 'snitch', 'steal', 'sabotage', 'silence']) {
      expect(isValidResult(res({ countered: true }, spell))).toBe(true);
    }
  });
  it('refuse countered sur un tir, une déclaration, un sort public, secret ou masqué', () => {
    expect(isValidResult({ kind: 'shot', exit: edge(0), colors: [], countered: true })).toBe(false);
    expect(isValidResult({ kind: 'claim', ok: false, countered: true })).toBe(false);
    for (const spell of ['freeze', 'double', 'salve', 'rafale', 'fog', 'counterspy', 'skip', 'self', 'hidden', 'front']) expect(isValidResult(res({ countered: true }, spell))).toBe(false);
  });
  it('refuse countered avec un contenu, ou autre que true', () => {
    expect(isValidResult(res({ countered: true, count: 3 }))).toBe(false);
    expect(isValidResult(res({ countered: true, colors: ['red'] }))).toBe(false);
    expect(isValidResult(res({ countered: true, occ: false }))).toBe(false);
    expect(isValidResult(res({ countered: true, got: 'fog' }, 'steal'))).toBe(false);
    expect(isValidResult(res({ countered: true, last: null }, 'snitch'))).toBe(false);
    expect(isValidResult(res({ countered: false }))).toBe(false);
    expect(isValidResult(res({ countered: 1 }))).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'snitch' })).toBe(false); // le Mouchard non contré garde `last` obligatoire
  });
  it('un tour contré est valide', () => {
    expect(isValidTurn({ n: 3, by: 0, target: 1, action: { kind: 'spell', spell: 'radar', axis: 'row', index: 0 }, result: res({ countered: true }) })).toBe(true);
  });
});
