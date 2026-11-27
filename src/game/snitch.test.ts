import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, SPELL_IDS, catalogOf, randomPlacement, seededRandom, spellDef, withNewSpells } from '../engine';
import { describeSpell } from '../ui/spellText';
import { isValidResult, isValidTurn } from './protocol';
import { PlayerSession, freshState, newGameId, type TurnEntry } from './session';
import { createLocalPair } from './transport';

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const cat = catalogOf(CLASSIC_SET);
const describeSpellText = (e: TurnEntry) => describeSpell(e, cat, undefined, (i) => (i === 0 ? 'A' : 'B'));
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

async function game() {
  const rng = seededRandom(11);
  let first = true;
  const hostRandom = () => (first ? ((first = false), 0.1) : rng());
  const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), CLASSIC_SET, cfg), null, '', hostRandom);
  const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(7));
  const [ta, tb] = createLocalPair();
  host.attach(ta);
  guest.attach(tb);
  await flush();
  host.launch();
  await flush();
  guest.acceptProposedSet();
  await flush();
  host.setPlacement(randomPlacement(cat, { random: seededRandom(1) }));
  host.markReady();
  guest.setPlacement(randomPlacement(cat, { random: seededRandom(2) }));
  guest.markReady();
  await flush();
  return { host, guest };
}

const selfTurn = (n: number, by: 0 | 1, opt?: string): TurnEntry => ({
  n,
  by,
  target: by,
  action: { kind: 'spell', spell: 'self', ...(opt ? { opt } : {}) },
  result: { kind: 'spell', spell: 'self' },
});
const shotTurn = (n: number, by: 0 | 1): TurnEntry => ({
  n,
  by,
  target: (1 - by) as 0 | 1,
  action: { kind: 'shot', edge: { side: 'top', index: 0 } },
  result: { kind: 'shot', exit: { side: 'bottom', index: 0 }, colors: [] },
});

describe('Mouchard : définition', () => {
  it('sort privé qui vise un adversaire, sans paramètre', () => {
    const d = spellDef('snitch')!;
    expect(d).toMatchObject({ name: 'Mouchard', target: 'opp', param: 'none', visibility: 'private' });
    expect(SPELL_IDS).toContain('snitch');
  });

  it('réglages enregistrés sans Mouchard : il est activé d’office, sans réactiver un sort désactivé', () => {
    const saved = { ...DEFAULT_SPELL_CONFIG, pool: SPELL_IDS.filter((id) => id !== 'snitch' && id !== 'radar') };
    const known = SPELL_IDS.filter((id) => id !== 'snitch');
    const a = withNewSpells(saved, known);
    expect(a.pool).toContain('snitch');
    expect(a.pool).not.toContain('radar');
    const b = withNewSpells(saved, undefined); // enregistrés avant la liste `known`
    expect(b.pool).toContain('snitch');
    expect(b.pool).not.toContain('radar');
  });
});

describe('Mouchard : résultat calculé par la cible', () => {
  it('aucun sort secret lancé : null', async () => {
    const { host, guest } = await game();
    host.state.spells.push('snitch');
    expect(host.cast('snitch')).toBe(true);
    await flush();
    const r = host.state.log[0].result;
    expect(r.kind === 'spell' && r.spell === 'snitch' && r.last).toBeNull();
    expect(guest.state.log[0].result).toEqual(r);
  });

  it('plusieurs sorts secrets : le dernier, avec son tour ; un tir entre deux ne compte pas', async () => {
    const { host, guest } = await game();
    host.shoot({ side: 'top', index: 0 }); // tour 0
    await flush();
    guest.state.spells.push('fog', 'decoy');
    expect(guest.cast('fog')).toBe(true); // tour 1
    await flush();
    host.shoot({ side: 'top', index: 1 }); // tour 2
    await flush();
    expect(guest.cast('decoy')).toBe(true); // tour 3
    await flush();
    host.shoot({ side: 'top', index: 2 }); // tour 4
    await flush();
    guest.shoot({ side: 'top', index: 0 }); // tour 5 : un tir, pas un sort
    await flush();
    host.state.spells.push('snitch');
    expect(host.cast('snitch')).toBe(true); // tour 6
    await flush();
    const r = host.state.log[6].result;
    expect(r.kind === 'spell' && r.last).toEqual({ spell: 'decoy', n: 3 });
    // le Mouchard lui-même ne révèle rien de plus à la cible : le sort secret reste inconnu des autres
    expect(host.state.log[3].action).toEqual({ kind: 'spell', spell: 'self' });
  });

  it('un tour passé (Munitions limitées) n’est pas un sort secret', () => {
    const s = new PlayerSession(freshState('online', 1, 'B', '', null));
    s.state.log = [shotTurn(0, 0), selfTurn(1, 1), shotTurn(2, 0), selfTurn(3, 1, 'pass'), shotTurn(4, 0)];
    s.state.selfLog = { '1': 'fog', '3': 'decoy' }; // même si une entrée traîne à un tour passé
    expect(s.lastSecretSpell(5)).toEqual({ spell: 'fog', n: 1 });
  });

  it('un lancer refusé ou annulé (selfLog sans tour joué) n’est jamais renvoyé', () => {
    const s = new PlayerSession(freshState('online', 1, 'B', '', null));
    s.state.log = [shotTurn(0, 0), selfTurn(1, 1), shotTurn(2, 0), shotTurn(3, 1), shotTurn(4, 0)];
    s.state.selfLog = { '1': 'fog', '3': 'decoy', '9': 'pivot' }; // 3 : un tir a été joué à la place ; 9 : tour inexistant
    expect(s.lastSecretSpell(5)).toEqual({ spell: 'fog', n: 1 });
    s.state.selfLog = { '3': 'decoy' }; // le tour 1 est le vrai dernier sort secret, mais son nom est perdu
    expect(s.lastSecretSpell(5)).toEqual({ spell: 'unknown', n: 1 });
    s.state.log = [shotTurn(0, 0), shotTurn(1, 1)];
    expect(s.lastSecretSpell(2)).toBeNull();
  });

  it('le sort secret d’un autre joueur ou postérieur au tour courant ne compte pas', () => {
    const s = new PlayerSession(freshState('online', 1, 'B', '', null));
    s.state.log = [selfTurn(0, 0), selfTurn(1, 1), selfTurn(2, 1)];
    s.state.selfLog = { '0': 'fog', '1': 'decoy', '2': 'draw' };
    expect(s.lastSecretSpell(2)).toEqual({ spell: 'decoy', n: 1 });
  });
});

describe('Mouchard : protocole', () => {
  const res = (last: unknown) => ({ kind: 'spell', spell: 'snitch', last });
  it('accepte null et un sort secret connu', () => {
    expect(isValidResult(res(null))).toBe(true);
    expect(isValidResult(res({ spell: 'fog', n: 3 }))).toBe(true);
    expect(isValidResult(res({ spell: 'unknown', n: 3 }))).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'snitch' })).toBe(false); // `last` obligatoire
  });
  it('refuse un id inconnu, public, privé, « self », ou un tour invalide', () => {
    for (const spell of ['nope', 'radar', 'freeze', 'self', 'hidden', '__proto__', 7]) expect(isValidResult(res({ spell, n: 1 }))).toBe(false);
    for (const n of [-1, 1.5, '2', 5001, null, NaN]) expect(isValidResult(res({ spell: 'fog', n }))).toBe(false);
    expect(isValidResult(res('fog'))).toBe(false);
    expect(isValidResult(res({ spell: 'fog' }))).toBe(false);
    expect(isValidResult(res(undefined))).toBe(false);
  });
  it('le champ n’existe que pour le Mouchard, et vise un tour antérieur', () => {
    expect(isValidResult({ kind: 'spell', spell: 'spy', count: 1, last: null })).toBe(false);
    const turn = (n: number, last: number) => ({ n, by: 0, target: 1, action: { kind: 'spell', spell: 'snitch' }, result: res({ spell: 'fog', n: last }) });
    expect(isValidTurn(turn(5, 4))).toBe(true);
    expect(isValidTurn(turn(5, 5))).toBe(false);
    expect(isValidTurn(turn(5, 9))).toBe(false);
  });
});

describe('Mouchard : sort inconnu de la cible honnête', () => {
  it('selfLog manquant : le tour est renvoyé avec « unknown »', () => {
    const s = new PlayerSession(freshState('online', 1, 'B', '', null));
    s.state.log = [selfTurn(0, 1), shotTurn(1, 0), selfTurn(2, 1), shotTurn(3, 0)];
    s.state.selfLog = { '0': 'fog' }; // le tour 2 n'a pas d'entrée : on ne renvoie pas le sort plus ancien
    expect(s.lastSecretSpell(4)).toEqual({ spell: 'unknown', n: 2 });
  });
});

describe('Mouchard : textes', () => {
  it('quand la cible est moi : « tu »', () => {
    const base = { n: 8, by: 0 as const, target: 1 as const, action: { kind: 'spell' as const, spell: 'snitch' } };
    const some: TurnEntry = { ...base, result: { kind: 'spell', spell: 'snitch', last: { spell: 'fog', n: 3 } } };
    const none: TurnEntry = { ...base, result: { kind: 'spell', spell: 'snitch', last: null } };
    const unk: TurnEntry = { ...base, result: { kind: 'spell', spell: 'snitch', last: { spell: 'unknown', n: 3 } } };
    const nm = (i: number) => (i === 0 ? 'A' : 'B');
    expect(describeSpell(some, cat, undefined, nm, 1)).toBe('Mouchard : tu as lancé Brume au tour n°4 (il y a 5 tours)');
    expect(describeSpell(none, cat, undefined, nm, 1)).toBe('Mouchard : tu n’as lancé aucun sort secret');
    expect(describeSpell(unk, cat, undefined, nm)).toBe('Mouchard : B a lancé un sort secret au tour n°4 (il y a 5 tours), sans qu’on sache lequel');
  });
  it('nom du sort, numéro du tour et ancienneté ; null : aucun sort secret', () => {
    const base = { n: 8, by: 0 as const, target: 1 as const, action: { kind: 'spell' as const, spell: 'snitch' } };
    const some: TurnEntry = { ...base, result: { kind: 'spell', spell: 'snitch', last: { spell: 'fog', n: 3 } } };
    const none: TurnEntry = { ...base, result: { kind: 'spell', spell: 'snitch', last: null } };
    expect(describeSpellText(some)).toBe('Mouchard : B a lancé Brume au tour n°4 (il y a 5 tours)');
    expect(describeSpellText(none)).toBe('Mouchard : B n’a lancé aucun sort secret');
  });
});
