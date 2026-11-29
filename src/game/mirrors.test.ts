/** Miroirs : sort privé qui compte les demi-cases miroirs d'une ligne ou d'une colonne de la grille visée. */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, SPELL_IDS, buildGrid, lineCells, mirrorCells, withNewSpells, type LineAxis } from '../engine';
import { describeSpell } from '../ui/spellText';
import { spellOverlays } from '../ui/spellVisual';
import { isValidAction, isValidResult, isValidTurn } from './protocol';
import { PlayerSession } from './session';
import { MemStore, botGame, cat, claimOf, flush, game, nm, send } from './spellTestKit';

const mirrorsOn = (s: PlayerSession, axis: LineAxis, index: number, sunk = new Set<string>()) => mirrorCells(buildGrid(s.state.placement, cat, sunk), lineCells(axis, index, s.gridSize)).length;

/** Une ligne (ou colonne) de `s` qui contient au moins un miroir. */
function mirrorLine(s: PlayerSession): { axis: LineAxis; index: number } {
  for (const axis of ['row', 'col'] as LineAxis[]) for (let index = 0; index < s.gridSize; index++) if (mirrorsOn(s, axis, index) > 0) return { axis, index };
  throw new Error('aucun miroir');
}

describe('Miroirs : définition et réglages', () => {
  it('nouveau sort activé d’office pour les anciens réglages, sans réactiver un sort désactivé', () => {
    const saved = { ...DEFAULT_SPELL_CONFIG, pool: SPELL_IDS.filter((id) => id !== 'mirrors' && id !== 'radar') };
    expect(withNewSpells(saved, SPELL_IDS.filter((id) => id !== 'mirrors')).pool).toContain('mirrors');
    expect(withNewSpells(saved, undefined).pool).toContain('mirrors');
    expect(withNewSpells(saved, undefined).pool).not.toContain('radar');
  });
});

describe('Miroirs à deux joueurs', () => {
  it('la cible compte ses demi-cases de la ligne ; résultat privé, sort et tour consommés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    const line = mirrorLine(b);
    a.state.spells.push('mirrors');
    expect(a.cast('mirrors', line)).toBe(true);
    await flush();
    const r = a.state.log[0].result;
    expect(r).toEqual({ kind: 'spell', spell: 'mirrors', count: mirrorsOn(b, line.axis, line.index) });
    expect(b.state.log[0].result).toEqual(r);
    expect(a.state.spells).toEqual([]);
    expect(a.isMyTurn).toBe(false);
    expect(a.ammoOf()).toBeNull();
    const where = line.axis === 'col' ? `colonne ${'ABCDEFGHIJ'[line.index]}` : `ligne ${line.index + 1}`;
    expect(describeSpell(a.state.log[0], cat, undefined, nm, 0)).toMatch(new RegExp(`^Miroirs ${where} : \\d+ demi-cases? miroirs?$`));
    expect(spellOverlays(a.state.log[0], 10)).toEqual([{ kind: 'band', axis: line.axis, index: line.index, text: `${(r as { count: number }).count} ◩` }]);
    expect(errors.flat()).toEqual([]);
  });

  it('ligne sans miroir : « aucun miroir »', async () => {
    const { sessions: [a, b] } = await game(2);
    let index = -1;
    for (let i = 0; i < 10 && index < 0; i++) if (mirrorsOn(b, 'row', i) === 0) index = i;
    expect(index).toBeGreaterThanOrEqual(0);
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'row', index });
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'mirrors', count: 0 });
    expect(describeSpell(a.state.log[0], cat, undefined, nm, 0)).toBe(`Miroirs ligne ${index + 1} : aucun miroir`);
  });

  it('une pièce coulée est retirée de la grille : son miroir ne compte plus', async () => {
    const { sessions: [a, b], errors } = await game(2);
    // un triangle de Bo, et sa ligne
    const tri = b.state.placement.find((p) => cat.pieces.find((d) => d.id === p.pieceId)!.shape === 'tri1')!;
    const before = mirrorsOn(b, 'row', tri.r);
    expect(a.claim(claimOf(b, tri.pieceId))).toBe(true); // 0 : coulée
    await flush();
    expect(b.mySunk.has(tri.pieceId)).toBe(true);
    b.shoot({ side: 'top', index: 0 }); // 1
    await flush();
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'row', index: tri.r }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'mirrors', count: before - 1 });
    expect(errors.flat()).toEqual([]);
  });

  it('ce n’est pas un tir : Brume, Leurre, Renvoi et Miroir truqué de la cible restent armés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('fog');
    b.cast('fog'); // 1
    await flush();
    b.state.fx.decoy = true;
    b.state.fx.reflect = true;
    b.state.fx.warp = true;
    a.state.spells.push('mirrors');
    const line = mirrorLine(b);
    a.cast('mirrors', line); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'mirrors', count: mirrorsOn(b, line.axis, line.index) }); // la vraie grille, malgré la Brume
    expect(b.state.fx).toMatchObject({ fog: true, decoy: true, reflect: true, warp: true });
    expect(errors.flat()).toEqual([]);
  });

  it('Contre-espionnage : contré, rien appris, effet consommé', async () => {
    const { sessions: [a, b] } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('counterspy');
    b.cast('counterspy'); // 1
    await flush();
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'col', index: 3 }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'mirrors', countered: true });
    expect(b.state.fx.counterspy).toBe(false);
    expect(describeSpell(b.state.log[2], cat, undefined, nm, 1)).toBe('Ana a lancé Miroirs sur toi : contré, il n’a rien appris');
  });

  it('Silence : impossible de le lancer ; Munitions limitées : gratuit', async () => {
    const { sessions: [a] } = await game(2, { mode: 'ammo' });
    a.state.spells.push('mirrors');
    a.state.silenced = true;
    expect(a.spellBlocked('mirrors')).toMatch(/silence/);
    a.state.silenced = false;
    expect(a.cast('mirrors', { axis: 'row', index: 0 })).toBe(true);
    await flush();
    expect(a.ammoOf()).toBe(15);
  });

  it('contre le robot (un seul téléphone) : la grille du robot répond', async () => {
    const { a, b } = await botGame();
    a.state.spells.push('mirrors');
    const line = mirrorLine(b);
    expect(a.cast('mirrors', line)).toBe(true);
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'mirrors', count: mirrorsOn(b, line.axis, line.index) });
    expect(b.isMyTurn).toBe(true); // le robot peut jouer ensuite
  });
});

describe('Miroirs à trois et quatre joueurs', () => {
  it('à trois : seuls le lanceur et la cible voient le résultat ; Brouillard : la cible ne voit rien', async () => {
    const { sessions: [a, b, c], errors } = await game(3);
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'row', index: 2 }, undefined, 2); // sur Cy
    await flush();
    expect(c.state.log[0].result).toMatchObject({ spell: 'mirrors', count: mirrorsOn(c, 'row', 2) });
    expect(b.state.log[0].action).toEqual({ kind: 'spell', spell: 'hidden' });
    expect(describeSpell(b.state.log[0], cat, undefined, nm, 1)).toBe('Sort privé sur Cy (détail connu du lanceur et de la cible)');
    expect(errors.flat()).toEqual([]);
  });

  it('Brouillard à quatre : le lanceur voit tout, la cible et les autres rien', async () => {
    const { sessions: [a, b, c, d], errors } = await game(4, { mode: 'fog' });
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'col', index: 5 }, undefined, 3);
    await flush();
    expect(a.fogOf(a.state.log[0])).toBe('full');
    expect(d.fogOf(d.state.log[0])).toBe('hidden');
    expect(b.fogOf(b.state.log[0])).toBe('hidden');
    expect(c.state.log[0].action).toEqual({ kind: 'spell', spell: 'hidden' });
    expect(errors.flat()).toEqual([]);
  });
});

describe('Miroirs : protocole, validation et reconnexion', () => {
  it('forme : compte obligatoire, entier de 0 à la taille de la grille, aucun champ en trop', () => {
    const r = (x: Record<string, unknown>) => ({ kind: 'spell', spell: 'mirrors', ...x });
    expect(isValidResult(r({ count: 0 }))).toBe(true);
    expect(isValidResult(r({ count: 10 }))).toBe(true);
    expect(isValidResult(r({ count: 11 }))).toBe(false);
    expect(isValidResult(r({ count: 11 }), 12)).toBe(true);
    expect(isValidResult(r({}))).toBe(false);
    expect(isValidResult(r({ count: 1.5 }))).toBe(false);
    expect(isValidResult(r({ count: 2, colors: ['rouge'] }))).toBe(false);
    expect(isValidResult(r({ countered: true }))).toBe(true);
    expect(isValidResult(r({ countered: true, count: 1 }))).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'mirrors', axis: 'row', index: 9 })).toBe(true);
    expect(isValidAction({ kind: 'spell', spell: 'mirrors', axis: 'row', index: 10 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'mirrors', axis: 'diag', index: 1 })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'mirrors', axis: 'row', index: 1, edge: { side: 'top', index: 0 } })).toBe(false);
    expect(isValidTurn({ n: 0, by: 0, target: 1, action: { kind: 'spell', spell: 'mirrors', axis: 'col', index: 0 }, result: r({ count: 3 }) })).toBe(true);
  });

  it('réponse forgée par la cible (compte hors grille, champ en trop) : refusée, le coup reste en attente', async () => {
    const { sessions: [a, b], hub, errors } = await game(2);
    hub.ports[1].dropOutgoing = true; // la vraie réponse de Bo n'arrive pas
    a.state.spells.push('mirrors');
    a.cast('mirrors', { axis: 'row', index: 0 });
    await flush();
    hub.ports[1].dropOutgoing = false;
    const turn = (result: unknown) => ({ t: 'turn', turn: { n: 0, by: 0, target: 1, action: { kind: 'spell', spell: 'mirrors', axis: 'row', index: 0 }, result } });
    send(a, 1, turn({ kind: 'spell', spell: 'mirrors', count: 42 }));
    send(a, 1, turn({ kind: 'spell', spell: 'mirrors', count: 1, colors: ['rouge'] }));
    send(a, 1, turn({ kind: 'spell', spell: 'mirrors' }));
    expect(a.state.log).toHaveLength(0); // refusées dès la lecture du message
    expect(a.state.pending).not.toBeNull();
    // la vraie réponse, redemandée : acceptée
    a.resendPending();
    await flush();
    expect(a.state.log[0].result).toEqual(b.state.log[0].result);
    expect(a.state.pending).toBeNull();
    expect(errors[1]).toEqual([]);
  });

  it('résultat perdu : le lanceur le reçoit à la reconnexion, et le garde après rechargement', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b], hub, errors } = await game(2, { stores });
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('mirrors');
    const line = mirrorLine(a);
    b.cast('mirrors', line); // 1 : l'action part
    hub.setConnected(1, false); // le résultat calculé par Ana ne revient pas
    await flush();
    expect(b.state.log).toHaveLength(1);
    expect(b.state.pending).not.toBeNull();
    b.detach();
    const b2 = PlayerSession.load(stores[1], 'k1')!;
    hub.setConnected(1, true);
    b2.attach(hub.ports[1]);
    await flush();
    expect(b2.state.log[1].result).toEqual({ kind: 'spell', spell: 'mirrors', count: mirrorsOn(a, line.axis, line.index) });
    expect(b2.state.pending).toBeNull();
    expect(PlayerSession.load(stores[1], 'k1')!.state.log[1].result).toEqual(b2.state.log[1].result);
    expect(errors.flat()).toEqual([]);
  });

  it('grille de 12 × 12 : la ligne 12 existe et le compte reste borné par la taille', async () => {
    const big = { ...CLASSIC_SET, id: 'classique-12', gridSize: 12 };
    const { sessions: [a, b], errors } = await game(2, { set: big });
    expect(a.gridSize).toBe(12);
    a.state.spells.push('mirrors');
    expect(a.cast('mirrors', { axis: 'col', index: 11 })).toBe(true);
    await flush();
    const r = a.state.log[0].result as { count: number };
    expect(r.count).toBe(mirrorCells(buildGrid(b.state.placement, b.catalog!), lineCells('col', 11, 12)).length);
    expect(errors.flat()).toEqual([]);
  });
});

