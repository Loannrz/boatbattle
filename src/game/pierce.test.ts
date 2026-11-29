/** Laser perçant : un tir public qui traverse tout en ligne droite et annonce les couleurs dans l'ordre. */
import { describe, expect, it } from 'vitest';
import { BUILTIN_SHAPES, CLASSIC_SET } from '../config/pieces';
import { buildGrid, catalogOf, oppositeEdge, traceFront, traceLaser, tracePierce, type Edge, type PieceSet } from '../engine';
import { describeSpell, reflectText } from '../ui/spellText';
import { spellOverlays } from '../ui/spellVisual';
import { isValidAction, isValidResult, isValidTurn, parseMessage, type ShotOutcome } from './protocol';
import { PlayerSession } from './session';
import { ALL_EDGES, MemStore, botGame, cat, claimOf, flush, game, nm, send } from './spellTestKit';

/** Résultat attendu sur la grille de `s` (pièces coulées retirées). */
function pierceOn(s: PlayerSession, edge: Edge, sunk = s.mySunk): ShotOutcome {
  const c = s.catalog ?? cat;
  const r = tracePierce(buildGrid(s.state.placement, c, sunk), edge);
  const colors = r.hits.map((id) => c.pieces.find((p) => p.id === id)!.color);
  return r.ghosts.length ? { exit: r.exit, colors, ghosts: r.ghosts.length } : { exit: r.exit, colors };
}

/** Un bord qui traverse au moins `min` pièces chez `s`. */
const richEdge = (s: PlayerSession, min = 2) => ALL_EDGES.find((e) => pierceOn(s, e).colors.length >= min)!;

describe('Laser perçant à deux joueurs', () => {
  it('traverse tout droit : couleurs dans l’ordre, sortie en face, public ; 1 munition', async () => {
    const { sessions: [a, b], errors } = await game(2, { mode: 'ammo' });
    const edge = richEdge(b);
    a.state.spells.push('pierce');
    expect(a.spellBlocked('pierce')).toBeNull();
    expect(a.cast('pierce', { edges: [edge] })).toBe(true);
    await flush();
    const e = a.state.log[0];
    expect(e.action).toEqual({ kind: 'spell', spell: 'pierce', edges: [edge] });
    expect(e.result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(b, edge)] });
    expect((e.result as { shots: ShotOutcome[] }).shots[0].exit).toEqual(oppositeEdge(edge));
    expect(b.state.log[0].secret?.paths).toHaveLength(1); // la cible voit le trajet sur sa grille
    expect(a.ammoOf()).toBe(14);
    expect(a.isMyTurn).toBe(false);
    const text = describeSpell(e, cat, undefined, nm, 0);
    expect(text).toMatch(/^Laser perçant en .+, tout droit : \S+( puis \S+)+$/);
    const overlay = spellOverlays(e, 10)[0] as { kind: string; text: string };
    expect(overlay.kind).toBe('band');
    expect(overlay.text.split(' ')).toHaveLength(pierceOn(b, edge).colors.length);
    expect(errors.flat()).toEqual([]);
  });

  it('Munitions limitées : bloqué sans munition', async () => {
    const { sessions: [a] } = await game(2, { mode: 'ammo' });
    a.state.spells.push('pierce');
    // 15 tirs d'Ana, chacun suivi d'un tour de Bo : c'est de nouveau à Ana, sans munition
    for (let i = 0; i < 30; i++) a.state.log.push({ n: i, by: (i % 2) as 0 | 1, target: (1 - (i % 2)) as 0 | 1, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', exit: { side: 'top', index: 0 }, colors: [] } });
    expect(a.isMyTurn).toBe(true);
    expect(a.ammoOf()).toBe(0);
    expect(a.spellBlocked('pierce')).toMatch(/munitions/);
    expect(a.cast('pierce', { edges: [{ side: 'top', index: 1 }] })).toBe(false);
  });

  it('Brume : rien traversé (consommée) ; Leurre et Miroir truqué : sans effet et conservés', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('fog');
    b.cast('fog'); // 1
    await flush();
    b.state.fx.decoy = true;
    b.state.fx.warp = true;
    const edge = richEdge(b);
    a.state.spells.push('pierce', 'pierce');
    a.cast('pierce', { edges: [edge] }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [{ exit: oppositeEdge(edge), colors: [] }] });
    expect(b.state.fx).toMatchObject({ fog: false, decoy: true, warp: true });
    expect(describeSpell(a.state.log[2], cat, undefined, nm, 0)).toMatch(/: rien traversé$/);
    b.shoot({ side: 'left', index: 0 }); // 3
    await flush();
    a.cast('pierce', { edges: [edge] }); // 4 : sans Brume, toujours pas de fausse couleur
    await flush();
    expect(a.state.log[4].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(b, edge)] });
    expect(b.state.fx).toMatchObject({ decoy: true, warp: true });
    expect(errors.flat()).toEqual([]);
  });

  it('pièce coulée retirée : elle n’est plus traversée', async () => {
    const { sessions: [a, b], errors } = await game(2);
    const edge = richEdge(b);
    const first = tracePierce(buildGrid(b.state.placement, cat), edge).hits[0];
    a.claim(claimOf(b, first)); // 0
    await flush();
    b.shoot({ side: 'top', index: 0 }); // 1
    await flush();
    a.state.spells.push('pierce');
    a.cast('pierce', { edges: [edge] }); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(b, edge, new Set([first]))] });
    expect(errors.flat()).toEqual([]);
  });

  it('Renvoi : le laser perçant repart sur la grille du tireur ; seul le lanceur du Renvoi voit le résultat', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edge = richEdge(b);
    b.state.spells.push('pierce');
    b.cast('pierce', { edges: [edge] }); // 1
    await flush();
    expect(a.state.log[1].result).toEqual({ kind: 'spell', spell: 'pierce', reflected: true });
    expect(b.state.log[1].result).toEqual({ kind: 'spell', spell: 'pierce', reflected: true });
    expect(a.state.log[1].reflectIn).toEqual([pierceOn(b, edge)]);
    expect(reflectText(a.state.log[1], nm, 0)).toMatch(/^Tir de Bo renvoyé sur sa grille : .+, tout droit : /);
    expect(describeSpell(b.state.log[1], cat, undefined, nm, 1)).toBe('Laser perçant : tir renvoyé par Ana : seul Ana voit le résultat');
    expect(a.isMyTurn).toBe(true);
    expect(errors.flat()).toEqual([]);
  });

  it('Renvoi : un résultat privé qui ne ressort pas en face, ou avec une longueur, est refusé', async () => {
    const { sessions: [a, b], hub, errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edge = richEdge(b);
    b.state.spells.push('pierce');
    b.cast('pierce', { edges: [edge] }); // 1
    hub.ports[1].dropOutgoing = true; // le vrai résultat privé est perdu…
    await flush();
    hub.ports[1].dropOutgoing = false;
    expect(a.state.log[1].reflectIn).toBeUndefined();
    const good = pierceOn(b, edge);
    send(a, 1, { t: 'reflect', n: 1, shots: [{ ...good, exit: edge }] });
    send(a, 1, { t: 'reflect', n: 1, shots: [{ ...good, len: 4 }] });
    expect(a.state.log[1].reflectIn).toBeUndefined();
    expect(errors[0].map((m) => m.replace(/^.*\((.*)\).*$/, '$1'))).toEqual(['Laser perçant qui ne ressort pas en face', 'longueur pour un tir sans Télémètre']);
    send(a, 1, { t: 'reflect', n: 1, shots: [good] });
    expect(a.state.log[1].reflectIn).toEqual([good]);
  });

  it('Contre-espionnage : ce n’est pas un sort privé, rien n’est contré ni consommé', async () => {
    const { sessions: [a, b] } = await game(2);
    a.shoot({ side: 'top', index: 0 });
    await flush();
    b.state.spells.push('counterspy');
    b.cast('counterspy');
    await flush();
    a.state.spells.push('pierce');
    const edge = richEdge(b, 1);
    a.cast('pierce', { edges: [edge] });
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(b, edge)] });
    expect(b.state.fx.counterspy).toBe(true);
  });

  it('fantômes : jamais de couleur, seulement leur nombre', async () => {
    const ghostSet: PieceSet = { ...CLASSIC_SET, id: 'classique-fantome', shapes: [...CLASSIC_SET.shapes, BUILTIN_SHAPES.find((s) => s.id === 'fantome')!], entries: [...CLASSIC_SET.entries, { shape: 'fantome', color: 'gris', count: 1 }] };
    const { sessions: [a, b], errors } = await game(2, { set: ghostSet });
    const gcat = catalogOf(ghostSet);
    expect(b.state.placement.some((p) => gcat.pieces.find((d) => d.id === p.pieceId)?.shape === 'fantome')).toBe(true);
    const edge = ALL_EDGES.find((e) => (pierceOn(b, e).ghosts ?? 0) > 0)!; // un fantôme de 3 × 3 croise forcément des lignes
    a.state.spells.push('pierce');
    a.cast('pierce', { edges: [edge] });
    await flush();
    const shot = (a.state.log[0].result as { shots: ShotOutcome[] }).shots[0];
    expect(shot.ghosts).toBe(1);
    expect(shot.colors).not.toContain('gris');
    expect(describeSpell(a.state.log[0], gcat, undefined, nm, 0)).toMatch(/fantôme traversé/);
    expect(errors.flat()).toEqual([]);
  });

  it('robot (un seul téléphone) : le robot calcule et rejoue', async () => {
    const { a, b } = await botGame();
    a.state.spells.push('pierce');
    const edge = richEdge(b, 1);
    a.cast('pierce', { edges: [edge] });
    await flush();
    expect(a.state.log[0].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(b, edge)] });
    expect(b.isMyTurn).toBe(true);
  });
});

describe('Laser perçant à trois et quatre joueurs', () => {
  it('public : tous voient le résultat ; Brouillard : seulement le tireur', async () => {
    const { sessions } = await game(3);
    const [a, b, c] = sessions;
    a.state.spells.push('pierce');
    const edge = richEdge(c, 1);
    a.cast('pierce', { edges: [edge] }, undefined, 2);
    await flush();
    for (const s of sessions) expect(s.state.log[0].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(c, edge)] });
    expect(b.state.log[0].action).toEqual({ kind: 'spell', spell: 'pierce', edges: [edge] });

    const fog = await game(4, { mode: 'fog' });
    const [f0, f1, f2] = fog.sessions;
    f0.state.spells.push('pierce');
    f0.cast('pierce', { edges: [{ side: 'top', index: 3 }] }, undefined, 2);
    await flush();
    expect(f0.fogOf(f0.state.log[0])).toBe('full');
    expect(f1.fogOf(f1.state.log[0])).toBe('hidden');
    expect(f2.fogOf(f2.state.log[0])).toBe('hidden');
    expect(fog.errors.flat()).toEqual([]);
  });
});

describe('Renvoi après l’ajout des nouveaux tirs : Double tir et Tir de face toujours renvoyés', () => {
  it('Double tir renvoyé : deux résultats, sans longueur, calculés sur la grille du tireur', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    const edges = [{ side: 'top' as const, index: 1 }, { side: 'left' as const, index: 6 }];
    b.state.spells.push('double');
    b.cast('double', { edges }); // 1
    await flush();
    expect(a.state.log[1].result).toEqual({ kind: 'spell', spell: 'double', reflected: true });
    const grid = buildGrid(b.state.placement, cat);
    const expected = edges.map((e) => {
      const r = traceLaser(grid, e);
      const colors = r.hits.map((id) => cat.pieces.find((p) => p.id === id)!.color);
      return r.ghosts.length ? { exit: r.exit, colors, ghosts: r.ghosts.length } : { exit: r.exit, colors };
    });
    expect(a.state.log[1].reflectIn).toEqual(expected);
    expect(errors.flat()).toEqual([]);
  });

  it('Tir de face renvoyé : couleur et distance, sans longueur', async () => {
    const { sessions: [a, b], errors } = await game(2);
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    b.state.spells.push('front');
    b.cast('front'); // 1
    await flush();
    const grid = buildGrid(b.state.placement, cat);
    const edge = ALL_EDGES.find((e) => traceFront(grid, e).hit)!;
    b.shoot(edge); // 2
    await flush();
    const hit = traceFront(grid, edge).hit!;
    expect(a.state.log[2].reflectIn).toEqual([{ exit: edge, colors: [], front: { color: cat.pieces.find((p) => p.id === hit.pieceId)!.color, dist: hit.dist } }]);
    expect(errors.flat()).toEqual([]);
  });
});

describe('Laser perçant : protocole et reconnexion', () => {
  const edge = { side: 'left' as const, index: 3 };
  const turn = (shots: unknown, extra: Record<string, unknown> = {}) => ({ n: 0, by: 0, target: 1, action: { kind: 'spell', spell: 'pierce', edges: [edge] }, result: { kind: 'spell', spell: 'pierce', shots, ...extra } });
  it('forme stricte : un laser, sortie en face, au plus une pièce par case de la ligne', () => {
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: ['rouge', 'bleu', 'rouge'] }]))).toBe(true);
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 4 }, colors: [] }]))).toBe(false); // pas en face
    expect(isValidTurn(turn([{ exit: { side: 'left', index: 3 }, colors: ['rouge'] }]))).toBe(false); // revenu au départ : impossible
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: Array(11).fill('rouge') }]))).toBe(false);
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: [] }, { exit: { side: 'right', index: 3 }, colors: [] }]))).toBe(false);
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: [], len: 10 }]))).toBe(false); // pas de longueur
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: [], front: null }]))).toBe(false);
    expect(isValidTurn(turn([{ exit: { side: 'right', index: 3 }, colors: [] }], { count: 2 }))).toBe(false);
    expect(isValidTurn(turn(undefined))).toBe(false); // résultat obligatoire
    expect(isValidResult({ kind: 'spell', spell: 'pierce', reflected: true })).toBe(true);
    expect(isValidResult({ kind: 'spell', spell: 'pierce', countered: true })).toBe(false); // un tir n'est jamais contré
    expect(isValidAction({ kind: 'spell', spell: 'pierce', edges: [edge, edge] })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'pierce', edges: [] })).toBe(false);
    expect(isValidAction({ kind: 'spell', spell: 'pierce', edge })).toBe(false);
    expect(parseMessage({ t: 'action', n: 0, target: 1, action: { kind: 'spell', spell: 'pierce', edges: [{ side: 'left', index: 10 }] } })).toBeNull();
  });

  it('résultat perdu : rattrapé à la reconnexion', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { sessions: [a, b], hub, errors } = await game(2, { stores });
    a.shoot({ side: 'top', index: 0 }); // 0
    await flush();
    b.state.spells.push('pierce');
    const e2 = richEdge(a, 1);
    b.cast('pierce', { edges: [e2] }); // 1
    hub.setConnected(1, false);
    await flush();
    hub.setConnected(1, true);
    await flush();
    expect(b.state.log[1].result).toEqual({ kind: 'spell', spell: 'pierce', shots: [pierceOn(a, e2)] });
    expect(PlayerSession.load(stores[1], 'k1')!.state.log[1].result).toEqual(b.state.log[1].result);
    expect(errors.flat()).toEqual([]);
  });
});

