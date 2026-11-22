/** Tir de face : moteur pur (traceFront, frontCell), sans session. */
import { describe, expect, it } from 'vitest';
import { SPELLS, spellDef, spellsFor } from './spells';
import { frontArmedAt } from './spells';
import { type Grid } from './board';
import { DEFAULT_GRID_SIZE, type Corner, type Edge, type Side } from './geometry';
import { frontCell, traceFront, traceLaser } from './laser';

const N = 10;
const empty = (): Grid => Array.from({ length: N }, () => Array(N).fill(null));
const block = (g: Grid, r: number, c: number, id: string) => (g[r][c] = { pieceId: id });
const tri = (g: Grid, r: number, c: number, corner: Corner, id: string) => (g[r][c] = { pieceId: id, corner });
const E = (side: Side, index: number): Edge => ({ side, index });

describe('traceFront', () => {
  it('trouve la première pièce de la ligne, distance exacte (1 = première case)', () => {
    const g = empty();
    block(g, 3, 4, 'A');
    block(g, 7, 4, 'B'); // derrière : jamais atteinte
    const res = traceFront(g, E('top', 4));
    expect(res.hit).toMatchObject({ pieceId: 'A', dist: 4, r: 3, c: 4 });
    // depuis le bas, c'est B qui est en premier : (9 - 7) + 1 = 3 cases
    expect(traceFront(g, E('bottom', 4)).hit).toMatchObject({ pieceId: 'B', dist: 3, r: 7, c: 4 });
    // première case de la ligne = distance 1
    block(g, 0, 0, 'C');
    expect(traceFront(g, E('top', 0)).hit?.dist).toBe(1);
    expect(traceFront(g, E('left', 0)).hit?.dist).toBe(1);
    // dernière case de la ligne = distance 10
    block(g, 9, 9, 'D');
    expect(traceFront(g, E('top', 9)).hit?.dist).toBe(10);
    expect(traceFront(g, E('left', 9)).hit?.dist).toBe(10);
    expect(traceFront(g, E('right', 9)).hit?.dist).toBe(1);
  });

  it('les quatre côtés comptent la distance depuis le bord choisi', () => {
    const g = empty();
    block(g, 5, 5, 'A');
    expect(traceFront(g, E('top', 5)).hit?.dist).toBe(6);
    expect(traceFront(g, E('bottom', 5)).hit?.dist).toBe(5);
    expect(traceFront(g, E('left', 5)).hit?.dist).toBe(6);
    expect(traceFront(g, E('right', 5)).hit?.dist).toBe(5);
  });

  it('case pleine ou demi-case miroir : même résultat, sans rebond ni déviation', () => {
    const full = empty();
    block(full, 4, 2, 'A');
    const mirror = empty();
    // hypoténuse face au laser : un tir normal serait dévié, le tir de face s'arrête simplement
    tri(mirror, 4, 2, 'SW', 'A');
    const a = traceFront(full, E('top', 2));
    const b = traceFront(mirror, E('top', 2));
    expect(b.hit).toEqual(a.hit);
    expect(b.hit?.dist).toBe(5);
    // le tir normal, lui, dévie sur le miroir
    expect(traceLaser(mirror, E('top', 2)).exit).not.toEqual(E('bottom', 2));
    // aucune sortie annoncée quand une pièce est touchée : le bord de sortie vaut le bord d'entrée
    expect(b.exit).toEqual(E('top', 2));
  });

  it('une demi-case traversée de côté est aussi la première pièce', () => {
    const g = empty();
    tri(g, 6, 1, 'SW', 'M');
    expect(traceFront(g, E('left', 6)).hit).toMatchObject({ pieceId: 'M', dist: 2 });
    expect(traceFront(g, E('right', 6)).hit).toMatchObject({ pieceId: 'M', dist: 9 });
  });

  it('ligne vide : rien touché, le laser ressort en face', () => {
    const g = empty();
    block(g, 3, 4, 'A'); // sur une autre colonne
    const res = traceFront(g, E('top', 7));
    expect(res.hit).toBeNull();
    expect(res.exit).toEqual(E('bottom', 7));
    expect(traceFront(g, E('left', 2)).exit).toEqual(E('right', 2));
    expect(traceFront(g, E('bottom', 0)).exit).toEqual(E('top', 0));
    expect(traceFront(g, E('right', 9)).exit).toEqual(E('left', 9));
  });

  it('grille sans la pièce coulée retirée : la ligne est vide', () => {
    // La session construit la grille sans les pièces coulées (RULES.sunkPiecesAreRemoved) :
    // une pièce absente de la grille est ignorée, la suivante est trouvée.
    const withSunk = empty();
    block(withSunk, 2, 3, 'SUNK');
    block(withSunk, 6, 3, 'LIVE');
    expect(traceFront(withSunk, E('top', 3)).hit?.pieceId).toBe('SUNK');
    const removed = empty();
    block(removed, 6, 3, 'LIVE');
    expect(traceFront(removed, E('top', 3)).hit).toMatchObject({ pieceId: 'LIVE', dist: 7 });
    expect(traceFront(empty(), E('top', 3)).hit).toBeNull();
  });

  it('un fantôme est traversé sans s\'arrêter (seul son passage est noté)', () => {
    const g = empty();
    g[2][5] = { pieceId: 'G', ghost: true };
    block(g, 6, 5, 'A');
    const res = traceFront(g, E('top', 5));
    expect(res.hit).toMatchObject({ pieceId: 'A', dist: 7 });
    expect(res.ghosts).toEqual(['G']);
    const only = empty();
    only[2][5] = { pieceId: 'G', ghost: true };
    const none = traceFront(only, E('top', 5));
    expect(none.hit).toBeNull();
    expect(none.ghosts).toEqual(['G']);
    expect(none.exit).toEqual(E('bottom', 5));
  });

  it('trajet : du bord d\'entrée au centre de la case touchée', () => {
    const g = empty();
    block(g, 3, 4, 'A');
    const res = traceFront(g, E('top', 4));
    expect(res.path[0]).toEqual({ x: 4.5, y: 0 });
    expect(res.path[res.path.length - 1]).toEqual({ x: 4.5, y: 3.5 });
  });

  it('frontCell : retrouve la case à partir du bord et de la distance', () => {
    expect(frontCell(E('top', 4), 4, DEFAULT_GRID_SIZE)).toEqual({ r: 3, c: 4 });
    expect(frontCell(E('bottom', 4), 3, DEFAULT_GRID_SIZE)).toEqual({ r: 7, c: 4 });
    expect(frontCell(E('left', 6), 2, DEFAULT_GRID_SIZE)).toEqual({ r: 6, c: 1 });
    expect(frontCell(E('right', 6), 1, DEFAULT_GRID_SIZE)).toEqual({ r: 6, c: 9 });
  });
});

describe('Tir de face : définition du sort', () => {
  it('existe, public, sans minimum de joueurs, dans le pool', () => {
    const d = spellDef('front');
    expect(d?.name).toBe('Tir de face');
    expect(d?.visibility).toBe('public');
    expect(d?.minPlayers).toBeUndefined();
    expect(spellsFor(2).some((s) => s.id === 'front')).toBe(true);
    // le pool des Réglages vient de SPELLS : le sort y est (le total dépend des sorts des autres chantiers)
    expect(SPELLS.filter((x) => x.id === 'front')).toHaveLength(1);
  });

  it('frontArmedAt : seulement juste après un Tir de face du même joueur', () => {
    const spell = (by: number, name: string) => ({ by, action: { kind: 'spell', spell: name } });
    expect(frontArmedAt([spell(0, 'front')], 1, 0)).toBe(true);
    expect(frontArmedAt([spell(0, 'front')], 1, 1)).toBe(false); // un autre joueur
    expect(frontArmedAt([spell(0, 'front'), spell(0, 'radar')], 2, 0)).toBe(false); // un autre sort a suivi
    expect(frontArmedAt([spell(0, 'front'), spell(0, 'freeze')], 2, 0)).toBe(false);
    expect(frontArmedAt([{ by: 0, action: { kind: 'shot' } }], 1, 0)).toBe(false);
    expect(frontArmedAt([], 0, 0)).toBe(false);
  });
});
