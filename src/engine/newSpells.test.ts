/** Moteur pur des sorts Miroirs, Ricochets, Laser perçant, Télémètre et Écho (sans session). */
import { describe, expect, it } from 'vitest';
import { BUILTIN_SHAPES } from '../config/pieces';
import { type Grid } from './board';
import { rotateParts, sameEdge, type Corner, type Edge, type Side } from './geometry';
import { oppositeEdge, pathLength, tracePierce, traceLaser } from './laser';
import { laserCostOfSpell, lasersIn } from './modes';
import { SPELLS, SPELLS_SINCE_LEGACY, lastSpellTurnAt, lineCells, mirrorCells, spellDef, spellsFor } from './spells';
import { attackerAt, forcedTargetAt, keepsTurn, keepsTurnAt, type PlayerIndex } from './turns';

const N = 10;
const empty = (n = N): Grid => Array.from({ length: n }, () => Array(n).fill(null));
const block = (g: Grid, r: number, c: number, id: string) => (g[r][c] = { pieceId: id });
const tri = (g: Grid, r: number, c: number, corner: Corner, id: string) => (g[r][c] = { pieceId: id, corner });
const ghost = (g: Grid, r: number, c: number, id: string) => (g[r][c] = { pieceId: id, ghost: true });
const E = (side: Side, index: number): Edge => ({ side, index });
const NEW = ['mirrors', 'bounce', 'pierce', 'range', 'warp', 'echo'];

describe('registre des six sorts', () => {
  it('définitions, visibilité, paramètres et disponibilité à deux joueurs', () => {
    expect(spellDef('mirrors')).toMatchObject({ name: 'Miroirs', target: 'opp', param: 'line', visibility: 'private' });
    expect(spellDef('bounce')).toMatchObject({ name: 'Ricochets', target: 'opp', param: 'edge', visibility: 'private' });
    expect(spellDef('pierce')).toMatchObject({ name: 'Laser perçant', target: 'opp', param: 'edge1', visibility: 'public' });
    expect(spellDef('range')).toMatchObject({ name: 'Télémètre', target: 'opp', param: 'edge1', visibility: 'public' });
    expect(spellDef('warp')).toMatchObject({ name: 'Miroir truqué', target: 'self', param: 'none', visibility: 'secret' });
    expect(spellDef('echo')).toMatchObject({ name: 'Écho', target: 'own', param: 'none', visibility: 'public' });
    for (const id of NEW) {
      expect(SPELLS.filter((d) => d.id === id)).toHaveLength(1);
      expect(spellDef(id)!.minPlayers).toBeUndefined();
      expect(spellsFor(2).some((d) => d.id === id)).toBe(true);
      expect(SPELLS_SINCE_LEGACY).toContain(id); // activés d'office pour les anciens réglages
      expect(spellDef(id)!.desc.length).toBeLessThan(260);
    }
    expect(SPELLS.map((d) => d.id)).not.toContain('mirage'); // nom d'un sort supprimé : jamais réutilisé
  });

  it('munitions : Laser perçant et Télémètre coûtent 1 laser, Ricochets et Miroirs aucun', () => {
    expect(laserCostOfSpell('pierce')).toBe(1);
    expect(laserCostOfSpell('range')).toBe(1);
    expect(laserCostOfSpell('bounce')).toBe(0);
    expect(laserCostOfSpell('mirrors')).toBe(0);
    expect(laserCostOfSpell('echo')).toBe(0);
    expect(lasersIn({ kind: 'spell', spell: 'pierce', edges: [E('top', 0)] })).toBe(1);
    expect(lasersIn({ kind: 'spell', spell: 'bounce' })).toBe(0); // le bord sondé n'est pas dans `edges`
  });
});

describe('mirrorCells (Miroirs)', () => {
  it('compte seulement les demi-cases, jamais les cases pleines ni les fantômes', () => {
    const g = empty();
    tri(g, 2, 0, 'SW', 'A');
    tri(g, 2, 1, 'NE', 'A');
    block(g, 2, 2, 'A');
    block(g, 2, 3, 'B');
    ghost(g, 2, 4, 'G');
    tri(g, 2, 9, 'SE', 'C');
    expect(mirrorCells(g, lineCells('row', 2, N)).length).toBe(3);
    expect(mirrorCells(g, lineCells('col', 0, N)).length).toBe(1);
    expect(mirrorCells(g, lineCells('row', 5, N)).length).toBe(0);
  });
});

describe('tracePierce (Laser perçant)', () => {
  it('traverse tout en ligne droite, pièces dans l’ordre, chacune une fois, sortie en face', () => {
    const g = empty();
    block(g, 4, 1, 'A');
    block(g, 4, 2, 'A'); // même pièce sur deux cases : une seule fois
    tri(g, 4, 5, 'SW', 'B'); // un miroir ne dévie pas le laser perçant
    block(g, 4, 8, 'C');
    const r = tracePierce(g, E('left', 4));
    expect(r.hits).toEqual(['A', 'B', 'C']);
    expect(r.exit).toEqual(E('right', 4));
    expect(r.ghosts).toEqual([]);
    // dans l'autre sens, l'ordre s'inverse
    expect(tracePierce(g, E('right', 4)).hits).toEqual(['C', 'B', 'A']);
    // le laser ordinaire, lui, s'arrête sur la première face
    expect(traceLaser(g, E('left', 4)).exit).toEqual(E('left', 4));
  });

  it('une pièce croisée deux fois (forme en U) n’est annoncée qu’une fois ; fantômes seulement comptés', () => {
    const g = empty();
    block(g, 0, 3, 'U');
    ghost(g, 1, 3, 'G');
    block(g, 2, 3, 'U');
    ghost(g, 3, 3, 'G');
    block(g, 9, 3, 'D');
    const r = tracePierce(g, E('top', 3));
    expect(r.hits).toEqual(['U', 'D']);
    expect(r.ghosts).toEqual(['G']);
    expect(r.exit).toEqual(E('bottom', 3));
  });

  it('ligne vide : rien traversé ; trajet droit d’un bord à l’autre', () => {
    const r = tracePierce(empty(), E('bottom', 7));
    expect(r.hits).toEqual([]);
    expect(r.exit).toEqual(E('top', 7));
    expect(pathLength(r.path)).toBe(N);
  });

  it('marche sur toutes les tailles de grille (6 à 14)', () => {
    for (const n of [6, 7, 11, 14]) {
      const g = empty(n);
      block(g, n - 1, n - 1, 'Z');
      expect(tracePierce(g, E('top', n - 1))).toMatchObject({ hits: ['Z'], exit: E('bottom', n - 1) });
      expect(tracePierce(g, E('left', n - 1))).toMatchObject({ hits: ['Z'], exit: E('right', n - 1) });
    }
  });
});

describe('oppositeEdge', () => {
  it('bord d’en face, même indice', () => {
    expect(oppositeEdge(E('top', 3))).toEqual(E('bottom', 3));
    expect(oppositeEdge(E('bottom', 0))).toEqual(E('top', 0));
    expect(oppositeEdge(E('left', 9))).toEqual(E('right', 9));
    expect(oppositeEdge(E('right', 5))).toEqual(E('left', 5));
  });
});

describe('pathLength (Télémètre)', () => {
  it('ligne vide : la longueur vaut la taille de la grille', () => {
    expect(pathLength(traceLaser(empty(), E('top', 2)).path)).toBe(N);
  });

  it('face plate : le laser revient sans entrer dans la case', () => {
    const g = empty();
    block(g, 3, 4, 'A');
    const r = traceLaser(g, E('top', 4));
    expect(r.exit).toEqual(E('top', 4));
    expect(pathLength(r.path)).toBe(6); // 3 cases à l'aller, 3 au retour
    block(g, 0, 0, 'B');
    expect(pathLength(traceLaser(g, E('top', 0)).path)).toBe(0); // renvoyé dès le bord
  });

  it('miroir : la demi-case compte pour une case', () => {
    const g = empty();
    tri(g, 4, 2, 'SW', 'A'); // laser venant du haut, dévié
    const r = traceLaser(g, E('top', 2));
    expect(r.events.map((x) => x.kind)).toEqual(['miroir']);
    // 4 cases avant le miroir + la demi-case + le reste de la ligne jusqu'au bord
    const out = r.exit;
    const rest = out.side === 'right' ? N - 1 - 2 : 2;
    expect(out.side === 'left' || out.side === 'right').toBe(true);
    expect(pathLength(r.path)).toBe(4 + 1 + rest);
  });

  it('les fantômes sont traversés comme du vide', () => {
    const g = empty();
    ghost(g, 5, 5, 'G');
    expect(pathLength(traceLaser(g, E('left', 5)).path)).toBe(N);
  });
});

describe('Ricochets : nombre de contacts du laser', () => {
  it('compte faces et miroirs, sans dédoublonner une même pièce', () => {
    const g = empty();
    expect(traceLaser(g, E('top', 1)).events.length).toBe(0);
    block(g, 5, 1, 'A');
    expect(traceLaser(g, E('top', 1)).events.length).toBe(1);
    // miroir (dévié vers l'est), face plate (demi-tour), même miroir (remonté vers le haut) : 3 contacts, 2 pièces
    const m = empty();
    tri(m, 4, 2, 'SW', 'M');
    block(m, 4, 6, 'F');
    const r = traceLaser(m, E('top', 2));
    expect(r.events.map((x) => `${x.pieceId}:${x.kind}`)).toEqual(['M:miroir', 'F:face', 'M:miroir']);
    expect(r.hits).toEqual(['M', 'F']);
    expect(r.exit).toEqual(E('top', 2));
  });
});

describe('Miroir truqué : quelles sorties sont vraisemblables avec une seule couleur', () => {
  it('formes prédéfinies : une seule pièce touchée ⇒ retour au départ ou côté perpendiculaire ; sans demi-case ⇒ retour au départ', () => {
    let checked = 0;
    let bent = 0;
    for (const shape of BUILTIN_SHAPES.filter((s) => !s.ghost)) {
      const mirrored = shape.parts.some((p) => p.corner);
      for (const rot of [0, 1, 2, 3] as const) {
        const parts = rotateParts(shape.parts, rot);
        for (let r0 = 0; r0 < 6; r0 += 2)
          for (let c0 = 0; c0 < 6; c0 += 3) {
            const g = empty();
            for (const p of parts) g[r0 + p.r][c0 + p.c] = p.corner ? { pieceId: 'P', corner: p.corner } : { pieceId: 'P' };
            for (const side of ['top', 'bottom', 'left', 'right'] as Side[])
              for (let i = 0; i < N; i++) {
                const entry = E(side, i);
                const res = traceLaser(g, entry);
                if (res.hits.length !== 1) continue;
                const vertical = side === 'top' || side === 'bottom';
                const perpendicular = vertical ? res.exit.side === 'left' || res.exit.side === 'right' : res.exit.side === 'top' || res.exit.side === 'bottom';
                expect(sameEdge(res.exit, entry) || (mirrored && perpendicular)).toBe(true);
                checked++;
                if (!sameEdge(res.exit, entry)) bent++;
              }
          }
      }
    }
    expect(checked).toBeGreaterThan(500); // le test porte bien sur des tirs qui touchent
    expect(bent).toBeGreaterThan(50); // dont des déviations par miroir
  });
});

describe('Écho : ordre des tours et dernier sort', () => {
  type T = { n: number; by: PlayerIndex; target: PlayerIndex; action: { kind: string; spell?: string; opt?: string; who?: number }; result: { kind: string; spell?: string; ok?: boolean } };
  const shot = (n: number, by: PlayerIndex): T => ({ n, by, target: (1 - by) as PlayerIndex, action: { kind: 'shot' }, result: { kind: 'shot' } });
  const spell = (n: number, by: PlayerIndex, id: string, target: PlayerIndex = by, opt?: string): T => ({ n, by, target, action: { kind: 'spell', spell: id, ...(opt ? { opt } : {}) }, result: { kind: 'spell', spell: id } });

  it('ne prend pas le tour, comme Gel et Assurance', () => {
    expect(keepsTurn({ result: { kind: 'spell', spell: 'echo' } })).toBe(true);
    const log = [shot(0, 0), spell(1, 1, 'echo'), shot(2, 1)];
    expect(keepsTurnAt(log, 1)).toBe(true);
    expect(attackerAt(0, log, 1)).toBe(1);
    expect(attackerAt(0, log, 2)).toBe(1); // Bo rejoue après son Écho
    expect(attackerAt(0, log, 3)).toBe(0);
  });

  it('à trois : la rotation reprend normalement, Diversion survit à l’Écho', () => {
    const log: T[] = [{ ...spell(0, 0, 'divert'), action: { kind: 'spell', spell: 'divert', who: 2 } }, spell(1, 1, 'echo'), shot(2, 1)];
    expect(attackerAt(0, log, 2, undefined, 3)).toBe(1);
    expect(forcedTargetAt(0, log, 2, 3)).toBe(2); // toujours obligé de viser Cy
    expect(attackerAt(0, log, 3, undefined, 3)).toBe(2);
  });

  it('lastSpellTurnAt : dernier sort du joueur, hors Écho et tour passé ; un sort masqué compte', () => {
    const log = [spell(0, 0, 'radar', 1), shot(1, 1), spell(2, 0, 'self'), shot(3, 1), spell(4, 0, 'echo'), spell(5, 1, 'hidden', 0), spell(6, 0, 'self', 0, 'pass')];
    expect(lastSpellTurnAt(log, 0, 0)).toBeNull();
    expect(lastSpellTurnAt(log, 1, 0)).toBe(0);
    expect(lastSpellTurnAt(log, 3, 0)).toBe(2);
    expect(lastSpellTurnAt(log, 7, 0)).toBe(2); // ni l'Écho (4) ni le tour passé (6)
    expect(lastSpellTurnAt(log, 7, 1)).toBe(5); // un sort privé vu masqué compte comme un sort
    expect(lastSpellTurnAt(log, 5, 1)).toBeNull();
  });
});
