/** Pièce fantôme en partie : résultat public d'un tir, déclaration, Brume, compatibilité réseau. */
import { describe, expect, it } from 'vitest';
import { BUILTIN_SHAPES } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, placementCells, seededRandom, type Placement, type PieceSet } from '../engine';
import { isValidPieceSet, isValidResult } from './protocol';
import { createLocalPair } from './transport';
import { PlayerSession, freshState, newGameId } from './session';

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
};
const SET: PieceSet = {
  id: 'fant',
  name: 'Fantômes',
  shapes: BUILTIN_SHAPES.filter((s) => ['carre', 'fantome'].includes(s.id)),
  entries: [
    { shape: 'fantome', color: 'turquoise', count: 1 },
    { shape: 'carre', color: 'rouge', count: 1 },
  ],
};
const cat = catalogOf(SET);
const G = 'fantome.turquoise.1';
const R = 'carre.rouge.1';
const mine: Placement[] = [{ pieceId: G, r: 2, c: 2, rot: 0 }, { pieceId: R, r: 3, c: 8, rot: 0 }];
const cfg = { ...DEFAULT_SPELL_CONFIG, enabled: true, everyTurns: 0, onSink: false };

async function game() {
  const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), SET, cfg), null, '', seededRandom(3));
  const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(7));
  const [ta, tb] = createLocalPair();
  host.attach(ta);
  guest.attach(tb);
  await flush();
  host.launch();
  await flush();
  guest.acceptProposedSet();
  await flush();
  host.setPlacement([{ pieceId: G, r: 6, c: 6, rot: 0 }, { pieceId: R, r: 0, c: 0, rot: 0 }]);
  host.markReady();
  guest.setPlacement(mine);
  guest.markReady();
  await flush();
  // les deux premiers tours : celui qui commence tire dans le vide pour laisser la main si besoin
  return { host, guest };
}

async function turnOf(a: PlayerSession, b: PlayerSession, who: PlayerSession) {
  if (!who.isMyTurn) {
    const other = who === a ? b : a;
    other.shoot({ side: 'top', index: 0 }, who.state.me);
    await flush();
  }
  expect(who.isMyTurn).toBe(true);
}

describe('fantôme en partie', () => {
  it('un tir à travers un fantôme donne le même résultat chez tous, avec « fantôme traversé » et sans sa couleur', async () => {
    const { host, guest } = await game();
    await turnOf(host, guest, host);
    expect(host.shoot({ side: 'left', index: 3 })).toBe(true);
    await flush();
    const a = host.state.log[host.state.log.length - 1].result;
    const b = guest.state.log[guest.state.log.length - 1].result;
    expect(a).toEqual(b);
    expect(a).toEqual({ kind: 'shot', exit: { side: 'left', index: 3 }, colors: ['rouge'], ghosts: 1 });
    expect(isValidResult(a)).toBe(true);
  });

  it('tir qui ne traverse que le fantôme : aucune couleur, un fantôme traversé', async () => {
    const { host, guest } = await game();
    await turnOf(host, guest, host);
    host.shoot({ side: 'top', index: 3 });
    await flush();
    const res = host.state.log[host.state.log.length - 1].result;
    expect(res).toEqual({ kind: 'shot', exit: { side: 'bottom', index: 3 }, colors: [], ghosts: 1 });
    expect(guest.state.log[guest.state.log.length - 1].result).toEqual(res);
  });

  it('sans fantôme sur le trajet : pas de champ ghosts', async () => {
    const { host, guest } = await game();
    await turnOf(host, guest, host);
    host.shoot({ side: 'top', index: 9 });
    await flush();
    expect(guest.state.log[guest.state.log.length - 1].result).toEqual({ kind: 'shot', exit: { side: 'bottom', index: 9 }, colors: [] });
  });

  it('sous Brume, aucun fantôme n’est annoncé', async () => {
    const { host, guest } = await game();
    await turnOf(host, guest, guest);
    guest.state.spells.push('fog');
    expect(guest.cast('fog')).toBe(true);
    await flush();
    await turnOf(host, guest, host);
    host.shoot({ side: 'top', index: 3 });
    await flush();
    const res = guest.state.log[guest.state.log.length - 1].result;
    expect(res).toEqual({ kind: 'shot', exit: { side: 'bottom', index: 3 }, colors: [] });
  });

  it('la déclaration du fantôme le coule ; il n’est plus signalé ensuite', async () => {
    const { host, guest } = await game();
    await turnOf(host, guest, host);
    const claim = { color: 'turquoise', shape: 'fantome', cells: placementCells(mine[0], cat) };
    expect(host.claim(claim)).toBe(true);
    await flush();
    const res = host.state.log[host.state.log.length - 1].result;
    expect(res.kind === 'claim' && res.ok).toBe(true);
    expect(guest.mySunk.has(G)).toBe(true);
    await turnOf(host, guest, host);
    host.shoot({ side: 'top', index: 3 });
    await flush();
    expect(guest.state.log[guest.state.log.length - 1].result).toEqual({ kind: 'shot', exit: { side: 'bottom', index: 3 }, colors: [] });
  });
});

describe('fantôme : protocole et compatibilité', () => {
  it('le jeu reçu est validé (fantôme avec diagonale refusé)', () => {
    expect(isValidPieceSet(SET)).toBe(true);
    const bad = { ...SET, shapes: SET.shapes.map((s) => (s.id === 'fantome' ? { ...s, parts: [{ r: 0, c: 0 }, { r: 1, c: 0, corner: 'NW' }] } : s)) };
    expect(isValidPieceSet(bad)).toBe(false);
    const worse = { ...SET, shapes: SET.shapes.map((s) => (s.id === 'fantome' ? { ...s, ghost: 'x' } : s)) };
    expect(isValidPieceSet(worse)).toBe(false);
  });

  it('un ancien jeu sans le champ est non fantôme : le laser touche la pièce', async () => {
    const old: PieceSet = { ...SET, shapes: SET.shapes.map((s) => ({ id: s.id, name: s.name, parts: s.parts })) };
    expect(isValidPieceSet(old)).toBe(true);
    const host = new PlayerSession(freshState('online', 0, 'A', newGameId(), old, cfg), null, '', seededRandom(3));
    const guest = new PlayerSession(freshState('online', 1, 'B', '', null), null, '', seededRandom(7));
    const [ta, tb] = createLocalPair();
    host.attach(ta);
    guest.attach(tb);
    await flush();
    host.launch();
    await flush();
    guest.acceptProposedSet();
    await flush();
    host.setPlacement([{ pieceId: G, r: 6, c: 6, rot: 0 }, { pieceId: R, r: 0, c: 0, rot: 0 }]);
    host.markReady();
    guest.setPlacement(mine);
    guest.markReady();
    await flush();
    await turnOf(host, guest, host);
    host.shoot({ side: 'top', index: 3 });
    await flush();
    expect(guest.state.log[guest.state.log.length - 1].result).toEqual({ kind: 'shot', exit: { side: 'top', index: 3 }, colors: ['turquoise'] });
  });

  it('le résultat d’un tir refuse un nombre de fantômes invalide', () => {
    const ok = { kind: 'shot', exit: { side: 'top', index: 1 }, colors: [] };
    expect(isValidResult({ ...ok, ghosts: 2 })).toBe(true);
    expect(isValidResult({ ...ok, ghosts: -1 })).toBe(false);
    expect(isValidResult({ ...ok, ghosts: 'a' })).toBe(false);
    expect(isValidResult({ ...ok, ghosts: 1.5 })).toBe(false);
  });
});
