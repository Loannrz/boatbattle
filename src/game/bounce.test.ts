/** Ricochets : sort privé qui donne le nombre de rebonds et déviations d'un laser depuis un bord, sans tirer. */
import { describe, expect, it } from 'vitest';
import { buildGrid, traceLaser, type Edge } from '../engine';
import { describeSpell } from '../ui/spellText';
import { spellOverlays } from '../ui/spellVisual';
import { isValidAction, isValidResult, isValidTurn, parseMessage } from './protocol';
import { PlayerSession } from './session';
import { ALL_EDGES, MemStore, botGame, cat, claimOf, flush, game, gridOf, nm, send } from './spellTestKit';

const bouncesOn = (s: PlayerSession, edge: Edge, sunk = s.mySunk) => traceLaser(buildGrid(s.state.placement, cat, sunk), edge).events.length;

/** Un bord dont le laser rebondit au moins `min` fois sur la grille de `s`. */
function busyEdge(s: PlayerSession, min = 2): Edge {
  const e = ALL_EDGES.find((x) => bouncesOn(s, x) >= min);
  if (!e) throw new Error('aucun bord assez chargé');
  return e;
}

describe('Ricochets à deux joueurs', () => {
  it('nombre de contacts du laser sur la vraie grille ; ni sortie ni couleur ; pas un tir', async () => {
    const { sessions: [a, b], errors } = await game(2, { mode: 'ammo' });
    const edge = busyEdge(b);
    a.state.spells.push('bounce');
    expect(a.cast('bounce', { edge })).toBe(true);
    await flush();
    const e = a.state.log[0];
    expect(e.action).toEqual({ kind: 'spell', spell: 'bounce', edge });
    expect(e.result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect(b.state.log[0].secret?.path ?? []).toEqual([]); // rien de tracé sur la grille de Bo : ce n'est pas un tir
    expect(a.ammoOf()).toBe(15); // aucune munition
    expect(a.isMyTurn).toBe(false);
    const count = (e.result as { count: number }).count;
    expect(describeSpell(e, cat, undefined, nm, 0)).toBe(`Ricochets depuis ${edge.side === 'top' || edge.side === 'bottom' ? 'ABCDEFGHIJ'[edge.index] : edge.index + 1} ${{ top: 'haut', bottom: 'bas', left: 'gauche', right: 'droite' }[edge.side]} : ${count} rebond${count > 1 ? 's' : ''}`);
    expect(spellOverlays(e, 10)).toContainEqual({ kind: 'caption', text: `${count} rebond${count > 1 ? 's' : ''}` });
    expect(errors.flat()).toEqual([]);
  });

  it('aucun contact : « aucun rebond »', async () => {
    const { sessions: [a, b] } = await game(2);
    const edge = ALL_EDGES.find((x) => bouncesOn(b, x) === 0)!;
    a.state.spells.push('bounce');
    a.cast('bounce', { edge });
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'bounce', count: 0 });
    expect(describeSpell(a.state.log[0], cat, undefined, nm, 0)).toMatch(/: aucun rebond$/);
  });

  it('Brume, Leurre, Miroir truqué et Renvoi de la cible : sans effet et conservés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('reflect');
    b.cast('reflect'); // 1
    await flush();
    Object.assign(b.state.fx, { fog: true, decoy: true, warp: true });
    const edge = busyEdge(b);
    a.state.spells.push('bounce');
    a.cast('bounce', { edge }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect(b.state.fx).toMatchObject({ fog: true, decoy: true, warp: true, reflect: true });
    expect(errors.flat()).toEqual([]);
  });

  it('pièce coulée retirée : ses rebonds ne comptent plus', async () => {
    const { sessions: [a, b], errors } = await game(2);
    // un bord qui touche d'abord une pièce que l'on va couler
    const grid = gridOf(b);
    const edge = ALL_EDGES.find((x) => traceLaser(grid, x).events.length >= 1)!;
    const first = traceLaser(grid, edge).events[0].pieceId;
    a.claim(claimOf(b, first)); // 0
    await flush();
    b.shoot({ side: 'left', index: 0 }); // 1
    await flush();
    a.state.spells.push('bounce');
    a.cast('bounce', { edge }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect((a.state.log[2].result as { count: number }).count).toBe(traceLaser(buildGrid(b.state.placement, cat, new Set([first])), edge).events.length);
    expect(errors.flat()).toEqual([]);
  });

  it('Contre-espionnage : contré', async () => {
    const { sessions: [a, b] } = await game(2);
    a.shoot({ side: 'top', index: 0 });
    await flush();
    b.state.spells.push('counterspy');
    b.cast('counterspy');
    await flush();
    a.state.spells.push('bounce');
    a.cast('bounce', { edge: { side: 'left', index: 4 } });
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'bounce', countered: true });
  });

  it('robot : la cible robot répond et la partie continue', async () => {
    const { a, b } = await botGame();
    const edge = busyEdge(b, 1);
    a.state.spells.push('bounce');
    expect(a.cast('bounce', { edge })).toBe(true);
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect(b.isMyTurn).toBe(true);
  });
});

describe('Ricochets à trois joueurs', () => {
  it('privé : le tiers voit un sort masqué, la cible voit le détail ; Brouillard : seulement le lanceur', async () => {
    const { sessions: [a, b, c], errors } = await game(3, { mode: 'fog' });
    a.state.spells.push('bounce');
    const edge = busyEdge(b, 1);
    a.cast('bounce', { edge }, undefined, 1);
    await flush();
    expect(b.state.log[0].result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect(c.state.log[0].action).toEqual({ kind: 'spell', spell: 'hidden' });
    expect(a.fogOf(a.state.log[0])).toBe('full');
    expect(b.fogOf(b.state.log[0])).toBe('hidden');
    expect(c.fogOf(c.state.log[0])).toBe('hidden');
    expect(errors.flat()).toEqual([]);
  });
});

describe('Ricochets : protocole et reconnexion', () => {
  it('action : un bord dans la grille, jamais dans `edges` (ce n’est pas un tir)', () => {
    expect(isValidAction({ kind: 'spell', spell: 'bounce', edge: { side: 'top', index: 9 } })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'bounce', edge: { side: 'top', index: 10 } })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'bounce', edge: { side: 'top', index: 10 } }, 12)).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'bounce' })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'bounce', edge: { side: 'up', index: 1 } })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'bounce', edge: { side: 'top', index: 1 }, edges: [{ side: 'top', index: 1 }] })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'radar', axis: 'row', index: 1, edge: { side: 'top', index: 1 } })).toBe(false); // `edge` réservé à Ricochets
  });

  it('résultat : compte obligatoire et borné, aucun champ en trop', () => {
    const r = (x: Record<string, unknown>) => ({ kind: 'spell', spell: 'bounce', ...x });
    expect(isValidResult(r({ count: 0 }))).toBe(true);
    expect(isValidResult(r({ count: 400 }))).toBe(true);
    expect(isValidResult(r({ count: 401 }))).toBe(false);
    expect(isValidResult(r({ count: -1 }))).toBe(false);
    expect(isValidResult(r({}))).toBe(false);
    expect(isValidResult(r({ count: 1, shots: [] }))).toBe(false);
    expect(isValidResult(r({ count: 1, colors: [] }))).toBe(false);
    expect(isValidTurn({ n: 0, by: 1, target: 0, action: { kind: 'spell', spell: 'bounce', edge: { side: 'left', index: 2 } }, result: r({ count: 3 }) })).toBe(true);
    expect(parseMessage({ t: 'action', n: 0, target: 1, action: { kind: 'spell', spell: 'bounce', edge: { side: 'left', index: 12 } } })).toBeNull();
  });

  it('action forgée reçue par la cible (sans bord) : refusée, rien n’est calculé', async () => {
    const { sessions: [a, b] } = await game(2);
    a.state.spells.push('bounce');
    send(b, 0, { t: 'action', n: 0, target: 1, action: { kind: 'spell', spell: 'bounce' } });
    await flush();
    expect(b.state.log).toHaveLength(0);
  });

  it('cible déconnectée au moment du sort : il est calculé à la reconnexion', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b], hub, errors } = await game(2, { stores });
    hub.setConnected(1, false);
    a.state.spells.push('bounce');
    const edge = busyEdge(b, 1);
    expect(a.cast('bounce', { edge })).toBe(true);
    await flush();
    expect(a.state.log).toHaveLength(0);
    hub.setConnected(1, true);
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'bounce', count: bouncesOn(b, edge) });
    expect(PlayerSession.load(stores[0], 'k0')!.state.log[0].action).toEqual({ kind: 'spell', spell: 'bounce', edge });
    expect(errors.flat()).toEqual([]);
  });
});
