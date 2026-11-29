/** Télémètre : un tir public ordinaire qui annonce en plus la longueur du trajet du laser. */
import { describe, expect, it } from 'vitest';
import { buildGrid, oppositeEdge, pathLength, traceLaser, type Edge } from '../engine';
import { describeSpell, reflectText } from '../ui/spellText';
import { spellOverlays } from '../ui/spellVisual';
import { isValidResult, isValidTurn, parseMessage, type ShotOutcome } from './protocol';
import { PlayerSession } from './session';
import { ALL_EDGES, MemStore, botGame, cat, flush, game, nm, send } from './spellTestKit';

/** Résultat attendu sur la vraie grille de `s` (pièces coulées retirées). */
function rangeOn(s: PlayerSession, edge: Edge): ShotOutcome {
  const r = traceLaser(buildGrid(s.state.placement, cat, s.mySunk), edge);
  const colors = r.hits.map((id) => cat.pieces.find((p) => p.id === id)!.color);
  const len = pathLength(r.path);
  return r.ghosts.length ? { exit: r.exit, colors, ghosts: r.ghosts.length, len } : { exit: r.exit, colors, len };
}

/** Un bord dont le laser touche une couleur et fait un trajet différent de la ligne droite. */
const bentEdge = (s: PlayerSession) => ALL_EDGES.find((e) => rangeOn(s, e).colors.length > 0 && rangeOn(s, e).len !== 10)!;

describe('Télémètre à deux joueurs', () => {
  it('tir ordinaire + longueur du trajet ; public ; 1 munition ; le tour passe', async () => {
    const { sessions: [a, b], errors } = await game(2, { mode: 'ammo' });
    const edge = bentEdge(b);
    a.state.spells.push('range');
    expect(a.cast('range', { edges: [edge] })).toBe(true);
    await flush();
    const e = a.state.log[0];
    expect(e.result).toEqual({ kind: 'spell', spell: 'range', shots: [rangeOn(b, edge)] });
    expect(b.state.log[0].result).toEqual(e.result);
    expect(a.ammoOf()).toBe(14);
    expect(a.isMyTurn).toBe(false);
    const len = rangeOn(b, edge).len!;
    expect(describeSpell(e, cat, undefined, nm, 0)).toMatch(new RegExp(`^Télémètre : .+ → .+ \\(.+\\), trajet de ${len} cases?$`));
    expect(spellOverlays(e, 10)).toContainEqual({ kind: 'caption', text: `Trajet de ${len} case${len > 1 ? 's' : ''}` });
    expect(errors.flat()).toEqual([]);
  });

  it('Brume : ligne droite (longueur = taille), consommée ; Leurre et Miroir truqué : sans effet, conservés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('fog');
    b.cast('fog'); // 1
    await flush();
    Object.assign(b.state.fx, { decoy: true, warp: true });
    const edge = bentEdge(b);
    a.state.spells.push('range', 'range');
    a.cast('range', { edges: [edge] }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'range', shots: [{ exit: oppositeEdge(edge), colors: [], len: 10 }] });
    expect(b.state.fx).toMatchObject({ fog: false, decoy: true, warp: true });
    b.shoot({ side: 'left', index: 0 }); // 3
    await flush();
    a.cast('range', { edges: [edge] }); // 4 : vraie grille, ni fausse couleur ni fausse sortie
    await flush();
    expect(a.state.log[4].result).toEqual({ kind: 'spell', spell: 'range', shots: [rangeOn(b, edge)] });
    expect(b.state.fx).toMatchObject({ decoy: true, warp: true });
    expect(errors.flat()).toEqual([]);
  });

  it('Renvoi : la longueur est calculée sur la grille du tireur et envoyée au seul lanceur', async () => {
    const { sessions: [a, b], hub, errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edge = bentEdge(b);
    b.state.spells.push('range');
    b.cast('range', { edges: [edge] }); // 1
    hub.ports[1].dropOutgoing = true;
    await flush();
    hub.ports[1].dropOutgoing = false;
    expect(a.state.log[1].result).toEqual({ kind: 'spell', spell: 'range', reflected: true });
    const good = rangeOn(b, edge);
    expect(b.state.log[1].reflectOut).toEqual([good]);
    // sans longueur, ou avec un résultat de face : refusé
    const { len: _len, ...noLen } = good;
    send(a, 1, { t: 'reflect', n: 1, shots: [noLen] });
    send(a, 1, { t: 'reflect', n: 1, shots: [{ ...good, len: 401 }] }); // hors bornes : refusé à la lecture
    expect(a.state.log[1].reflectIn).toBeUndefined();
    expect(errors[0].map((m) => m.replace(/^.*\((.*)\).*$/, '$1'))).toEqual(['Télémètre sans longueur']);
    // reconnexion : le tireur renvoie le bon résultat
    hub.setConnected(1, false);
    hub.setConnected(1, true);
    await flush();
    expect(a.state.log[1].reflectIn).toEqual([good]);
    expect(reflectText(a.state.log[1], nm, 0)).toContain(`trajet de ${good.len} case`);
  });

  it('Contre-espionnage non consommé ; contre le robot, la partie continue', async () => {
    const { a, b } = await botGame();
    b.state.fx.counterspy = true;
    a.state.spells.push('range');
    const edge = bentEdge(b);
    a.cast('range', { edges: [edge] });
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'range', shots: [rangeOn(b, edge)] });
    expect(b.state.fx.counterspy).toBe(true);
    expect(b.isMyTurn).toBe(true);
  });
});

describe('Télémètre à trois joueurs', () => {
  it('public pour tous ; Brouillard : seulement le tireur', async () => {
    const { sessions, errors } = await game(3);
    const [a, , c] = sessions;
    a.state.spells.push('range');
    const edge = bentEdge(c);
    a.cast('range', { edges: [edge] }, undefined, 2);
    await flush();
    for (const s of sessions) expect(s.state.log[0].result).toEqual({ kind: 'spell', spell: 'range', shots: [rangeOn(c, edge)] });
    expect(errors.flat()).toEqual([]);
    const fog = await game(3, { mode: 'fog' });
    fog.sessions[0].state.spells.push('range');
    fog.sessions[0].cast('range', { edges: [edge] }, undefined, 1);
    await flush();
    expect(fog.sessions[0].fogOf(fog.sessions[0].state.log[0])).toBe('full');
    expect(fog.sessions[1].fogOf(fog.sessions[1].state.log[0])).toBe('hidden');
    expect(fog.sessions[2].fogOf(fog.sessions[2].state.log[0])).toBe('hidden');
  });
});

describe('Télémètre : protocole et sauvegarde', () => {
  const edge = { side: 'top' as const, index: 2 };
  const turn = (spell: string, shots: unknown) => ({ n: 0, by: 0, target: 1, action: { kind: 'spell', spell, edges: [edge] }, result: { kind: 'spell', spell, shots } });
  it('la longueur est obligatoire pour Télémètre, interdite partout ailleurs', () => {
    expect(isValidTurn(turn('range', [{ exit: { side: 'left', index: 5 }, colors: ['rouge'], len: 8 }]))).toBe(true);
    expect(isValidTurn(turn('range', [{ exit: { side: 'left', index: 5 }, colors: ['rouge'] }]))).toBe(false);
    expect(isValidTurn(turn('range', [{ exit: { side: 'left', index: 5 }, colors: ['rouge'], len: 401 }]))).toBe(false);
    expect(isValidTurn(turn('range', [{ exit: { side: 'left', index: 5 }, colors: ['rouge'], len: 2.5 }]))).toBe(false);
    expect(isValidTurn(turn('range', [{ exit: { side: 'left', index: 5 }, colors: [], len: 8 }, { exit: { side: 'left', index: 5 }, colors: [], len: 8 }]))).toBe(false);
    expect(isValidResult({ kind: 'shot', exit: edge, colors: [], len: 3 })).toBe(false); // tir simple
    expect(isValidResult({ kind: 'spell', spell: 'double', shots: [{ exit: edge, colors: [], len: 3 }, { exit: edge, colors: [] }] })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'range', shots: [{ exit: edge, colors: [], len: 3 }], count: 1 })).toBe(false);
    expect(isValidResult({ kind: 'spell', spell: 'range', reflected: true })).toBe(true);
    expect(parseMessage({ t: 'reflect', n: 0, shots: [{ exit: edge, colors: [], len: 12 }] })).not.toBeNull();
    expect(parseMessage({ t: 'reflect', n: 0, shots: [{ exit: edge, colors: [], front: null, len: 3 }] })).toBeNull(); // face + longueur : jamais
  });

  it('le résultat survit à la sauvegarde', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b] } = await game(2, { stores });
    a.state.spells.push('range');
    const edge2 = bentEdge(b);
    a.cast('range', { edges: [edge2] });
    await flush();
    expect(PlayerSession.load(stores[0], 'k0')!.state.log[0].result).toEqual({ kind: 'spell', spell: 'range', shots: [rangeOn(b, edge2)] });
  });
});
