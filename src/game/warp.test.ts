/** Miroir truqué : sort secret ; le prochain tir reçu qui touche une couleur annonce une fausse sortie. */
import { describe, expect, it } from 'vitest';
import { buildGrid, edgeLabel, isValidEdge, sameEdge, traceFront, traceLaser, type Edge } from '../engine';
import { describeSpell } from '../ui/spellText';
import { activeEffects } from '../ui/spellVisual';
import { HistoryRecorder, loadHistory, replaySession } from './history';
import { isValidTurn } from './protocol';
import { PlayerSession } from './session';
import { CLASSIC_SET, TRIANGLES_SET } from '../config/pieces';
import { ALL_EDGES, MemStore, botGame, cat, flush, game, gridOf, nm, playToEnd } from './spellTestKit';

const realOn = (s: PlayerSession, edge: Edge) => traceLaser(buildGrid(s.state.placement, cat, s.mySunk), edge);
/** Un bord qui touche au moins une couleur chez `s` (n-ième, pour en avoir plusieurs). */
const hitEdge = (s: PlayerSession, skip = 0) => ALL_EDGES.filter((e) => realOn(s, e).hits.length > 0)[skip];
/** Un bord qui ne touche rien chez `s`. */
const missEdge = (s: PlayerSession) => ALL_EDGES.find((e) => realOn(s, e).hits.length === 0 && realOn(s, e).ghosts.length === 0)!;

/** À deux : Ana tire (0), Bo lance Miroir truqué (1) ; c'est à Ana (tour 2). */
async function armed(opts: Parameters<typeof game>[1] = {}) {
  const g = await game(2, opts);
  const [a, b] = g.sessions;
  a.shoot({ side: 'top', index: 0 }); // 0
  await flush();
  b.state.spells.push('warp');
  expect(b.cast('warp')).toBe(true); // 1
  await flush();
  return { ...g, a, b };
}

describe('Miroir truqué à deux joueurs', () => {
  it('sort secret : l’adversaire ne voit qu’un « sort secret » ; Mouchard le révèle', async () => {
    const { a, b } = await armed();
    expect(a.state.log[1].action).toEqual({ kind: 'spell', spell: 'self' });
    expect(b.state.selfLog['1']).toBe('warp');
    expect(b.state.fx.warp).toBe(true);
    expect(describeSpell(b.state.log[1], cat, 'warp', nm, 1)).toBe('Sort secret : Miroir truqué');
    a.state.spells.push('snitch');
    a.cast('snitch'); // 2
    await flush();
    const r = a.state.log[2].result;
    expect(r.kind === 'spell' && r.last).toEqual({ spell: 'warp', n: 1 });
  });

  it('tir qui touche une couleur : fausse sortie annoncée, couleurs vraies ; la vraie reste chez la cible ; effet consommé', async () => {
    const { a, b, errors } = await armed();
    const edge = hitEdge(b);
    const real = realOn(b, edge);
    a.shoot(edge); // 2
    await flush();
    const r = a.state.log[2].result as { exit: Edge; colors: string[] };
    expect(r.colors).toEqual(real.hits.map((id) => cat.pieces.find((p) => p.id === id)!.color));
    expect(sameEdge(r.exit, real.exit)).toBe(false);
    expect(isValidEdge(r.exit, 10)).toBe(true);
    expect(b.state.log[2].secret?.warp).toEqual({ i: 0, exit: real.exit });
    expect(b.state.log[2].secret?.path).toEqual(real.path); // le vrai trajet sur ma grille
    expect(a.state.log[2].secret).toBeUndefined(); // le tireur ne sait rien de plus
    expect(isValidTurn(a.state.log[2])).toBe(true);
    expect(b.state.fx.warp).toBe(false);
    // le tir suivant est honnête
    b.shoot({ side: 'left', index: 0 }); // 3
    await flush();
    const edge2 = hitEdge(b, 1);
    a.shoot(edge2); // 4
    await flush();
    expect((a.state.log[4].result as { exit: Edge }).exit).toEqual(realOn(b, edge2).exit);
    expect(errors.flat()).toEqual([]);
  });

  it('tir qui ne touche rien : vraie sortie (une autre se verrait), l’effet reste armé', async () => {
    const { a, b } = await armed();
    const edge = missEdge(b);
    a.shoot(edge); // 2
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'shot', exit: realOn(b, edge).exit, colors: [] });
    expect(b.state.fx.warp).toBe(true);
    expect(b.state.log[2].secret?.warp).toBeUndefined();
  });

  it('avec Brume : grille vide, rien touché, Miroir truqué conservé ; avec Leurre : la fausse couleur rend la ruse possible', async () => {
    const { a, b } = await armed();
    b.state.fx.fog = true;
    const edge = hitEdge(b);
    a.shoot(edge); // 2
    await flush();
    expect(a.state.log[2].result).toMatchObject({ colors: [] });
    expect(b.state.fx).toMatchObject({ fog: false, warp: true });
    b.state.fx.decoy = true;
    b.shoot({ side: 'left', index: 0 }); // 3
    await flush();
    const miss = missEdge(b);
    a.shoot(miss); // 4 : Leurre ajoute une couleur, la sortie peut alors être fausse
    await flush();
    const r = a.state.log[4].result as { exit: Edge; colors: string[] };
    expect(r.colors).toHaveLength(1);
    expect(sameEdge(r.exit, realOn(b, miss).exit)).toBe(false);
    expect(b.state.fx).toMatchObject({ decoy: false, warp: false });
  });

  it('Double tir : seul le premier laser qui touche une couleur ment ; la cible lit la vraie sortie', async () => {
    const { a, b } = await armed();
    const first = missEdge(b);
    const second = hitEdge(b);
    a.state.spells.push('double');
    a.cast('double', { edges: [first, second] }); // 2
    await flush();
    const shots = (a.state.log[2].result as { shots: { exit: Edge }[] }).shots;
    expect(shots[0].exit).toEqual(realOn(b, first).exit);
    expect(sameEdge(shots[1].exit, realOn(b, second).exit)).toBe(false);
    expect(b.state.log[2].secret?.warp).toEqual({ i: 1, exit: realOn(b, second).exit });
    expect(describeSpell(b.state.log[2], cat, undefined, nm, 1)).toContain(`(Miroir truqué : vraie sortie du tir n°2 en ${edgeLabel(realOn(b, second).exit)})`);
    expect(describeSpell(a.state.log[2], cat, undefined, nm, 0)).not.toContain('Miroir truqué');
  });

  it('une seule couleur annoncée : la fausse sortie reste vraisemblable (départ ou côté perpendiculaire)', async () => {
    const { a, b, errors } = await armed();
    const singles = ALL_EDGES.filter((e) => realOn(b, e).hits.length === 1);
    expect(singles.length).toBeGreaterThan(4);
    b.state.spells.push('warp', 'warp', 'warp', 'warp');
    for (let k = 0; k < 5; k++) {
      const edge = singles[k];
      expect(a.shoot(edge)).toBe(true);
      await flush();
      const e = a.state.log[a.state.log.length - 1];
      const exit = (e.result as { exit: Edge }).exit;
      const vertical = edge.side === 'top' || edge.side === 'bottom';
      const perpendicular = vertical ? exit.side === 'left' || exit.side === 'right' : exit.side === 'top' || exit.side === 'bottom';
      expect(sameEdge(exit, realOn(b, edge).exit)).toBe(false);
      expect(sameEdge(exit, edge) || perpendicular).toBe(true);
      if (k < 4) {
        expect(b.cast('warp')).toBe(true); // réarmé
        await flush();
      }
    }
    expect(errors.flat()).toEqual([]);
  });

  it('couleur dont aucune pièce n’a de miroir : seul le retour au départ est possible, pas de mensonge, effet conservé', async () => {
    const { a, b } = await armed({ set: TRIANGLES_SET });
    const tcat = b.catalog!;
    const grid = buildGrid(b.state.placement, tcat);
    const plain = new Set(tcat.pieces.filter((p) => !tcat.shapes[p.shape].parts.some((x) => x.corner)).map((p) => p.id)); // carré turquoise, barre grise
    const edge = ALL_EDGES.find((e) => {
      const r = traceLaser(grid, e);
      return r.hits.length === 1 && plain.has(r.hits[0]);
    });
    expect(edge).toBeDefined();
    a.shoot(edge!); // 2
    await flush();
    expect((a.state.log[2].result as { exit: Edge }).exit).toEqual(edge);
    expect(b.state.fx.warp).toBe(true);
  });

  it('Tir de face : sans effet (sa sortie n’est pas annoncée), conservé', async () => {
    const { a, b } = await armed();
    a.state.spells.push('front');
    a.cast('front'); // 2
    await flush();
    const edge = ALL_EDGES.find((e) => traceFront(gridOf(b), e).hit)!;
    a.shoot(edge); // 3
    await flush();
    expect(a.state.log[3].result).toMatchObject({ front: expect.any(Object) });
    expect(b.state.fx.warp).toBe(true);
  });

  it('Renvoi de la cible : le tir ne touche pas sa grille, Miroir truqué reste armé', async () => {
    const { a, b } = await armed();
    b.state.fx.reflect = true;
    a.shoot(hitEdge(b)); // 2 : renvoyé
    await flush();
    expect(a.state.log[2].result).toEqual({ kind: 'shot', reflected: true });
    expect(b.state.fx).toMatchObject({ reflect: false, warp: true });
  });

  it('Renvoi de l’adversaire : le Miroir truqué du tireur s’applique à son tir renvoyé (comme sa Brume)', async () => {
    const g = await game(2);
    const [a, b] = g.sessions;
    a.state.spells.push('reflect');
    a.cast('reflect'); // 0
    await flush();
    b.state.fx.warp = true; // Bo, le tireur, a un Miroir truqué armé
    const edge = hitEdge(b);
    b.shoot(edge); // 1 : renvoyé sur la grille de Bo
    await flush();
    const shot = a.state.log[1].reflectIn![0];
    expect(sameEdge(shot.exit, realOn(b, edge).exit)).toBe(false);
    expect(b.state.fx.warp).toBe(false);
    expect(g.errors.flat()).toEqual([]);
  });

  it('relancé pendant qu’il est armé : permis, sans cumul ; puce d’effet hors Brouillard seulement', async () => {
    const { a, b } = await armed();
    expect(activeEffects(b)).toContain('Miroir truqué : le prochain tir reçu qui touche une couleur annoncera une fausse sortie');
    a.shoot(missEdge(b)); // 2
    await flush();
    b.state.spells.push('warp');
    expect(b.spellBlocked('warp')).toBeNull();
    expect(b.cast('warp')).toBe(true); // 3
    await flush();
    a.shoot(hitEdge(b)); // 4 : ment
    await flush();
    b.shoot({ side: 'left', index: 0 }); // 5
    await flush();
    const e2 = hitEdge(b, 2);
    a.shoot(e2); // 6 : honnête (une seule charge)
    await flush();
    expect((a.state.log[6].result as { exit: Edge }).exit).toEqual(realOn(b, e2).exit);
    const fog = await armed({ mode: 'fog' });
    expect(fog.b.state.fx.warp).toBe(true);
    expect(activeEffects(fog.b).some((x) => x.startsWith('Miroir truqué'))).toBe(false); // sa disparition trahirait un tir reçu
  });

  it('robot qui tire sur moi : la fausse sortie lui est annoncée', async () => {
    const { a, b } = await botGame();
    a.state.spells.push('warp');
    a.cast('warp'); // 0
    await flush();
    const edge = hitEdge(a);
    b.shoot(edge); // 1 : ce que fait le robot à son tour
    await flush();
    expect(sameEdge((b.state.log[1].result as { exit: Edge }).exit, realOn(a, edge).exit)).toBe(false);
    expect(a.isMyTurn).toBe(true);
  });
});

describe('Miroir truqué à trois joueurs', () => {
  it('le tiers voit la même fausse sortie que le tireur ; seule la cible connaît la vraie', async () => {
    const { sessions: [a, b, c], errors } = await game(3);
    a.shoot({ side: 'top', index: 0 }, 2); // 0
    await flush();
    b.state.spells.push('warp');
    b.cast('warp'); // 1
    await flush();
    const edge = hitEdge(b);
    c.shoot(edge, 1); // 2
    await flush();
    expect(a.state.log[2].result).toEqual(c.state.log[2].result);
    expect(sameEdge((a.state.log[2].result as { exit: Edge }).exit, realOn(b, edge).exit)).toBe(false);
    expect(b.state.log[2].secret?.warp?.exit).toEqual(realOn(b, edge).exit);
    expect(a.state.log[2].secret).toBeUndefined();
    expect(errors.flat()).toEqual([]);
  });
});

describe('Miroir truqué : sauvegarde, reconnexion et historique', () => {
  it('l’effet armé et la vraie sortie survivent au rechargement ; la reconnexion n’y change rien', async () => {
    const stores = [new MemStore(), new MemStore()];
    const { a, b, hub, errors } = await armed({ stores });
    expect(PlayerSession.load(stores[1], 'k1')!.state.fx.warp).toBe(true);
    const edge = hitEdge(b);
    a.shoot(edge); // 2
    await flush();
    const reloaded = PlayerSession.load(stores[1], 'k1')!;
    expect(reloaded.state.fx.warp).toBe(false);
    expect(reloaded.state.log[2].secret?.warp?.exit).toEqual(realOn(b, edge).exit);
    hub.setConnected(0, false);
    hub.setConnected(0, true);
    await flush();
    expect(a.state.log[2].result).toEqual(b.state.log[2].result); // le résultat public ne change pas
    expect(errors.flat()).toEqual([]);
  });

  it('revue de la partie : la vraie sortie est gardée dans le secret de mon tour', async () => {
    const { a, b } = await armed();
    const store = new MemStore();
    new HistoryRecorder(store, () => 1_700_000_000_000).watch([b]);
    const edge = hitEdge(b);
    const real = realOn(b, edge).exit; // avant que les pièces ne soient coulées
    a.shoot(edge); // 2
    await flush();
    await playToEnd([a, b]);
    const g = loadHistory(store).games[0];
    expect(g).toBeDefined();
    expect(g.views['1'].sec['2'].w).toEqual({ i: 0, x: real });
    expect(g.views['1'].self['1']).toBe('warp');
    const replay = replaySession(g, CLASSIC_SET, 1, 3);
    expect(replay.state.log[2].secret?.warp).toEqual({ i: 0, exit: real });
  });
});
