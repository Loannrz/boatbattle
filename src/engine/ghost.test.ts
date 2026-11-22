/** Pièce fantôme : le laser la traverse ; elle occupe quand même ses cases (placement, sorts d'information). */
import { describe, expect, it } from 'vitest';
import { BUILTIN_SHAPES, CLASSIC_SET, TRIANGLES_SET } from '../config/pieces';
import { buildGrid, placementCells, randomPlacement, seededRandom, validatePlacement, catalogFits, type Grid, type Placement } from './board';
import { checkClaim } from './claim';
import { DEFAULT_GRID_SIZE, type Edge, type Side } from './geometry';
import { traceLaser } from './laser';
import { LIMITS, catalogOf, canonicalSet, isGhostPiece, pieceSetErrors, setHash, shapeError, type PieceSet, type ShapeDef } from './pieces';
import { occupiedCells, colorsIn, randomSpot, lineCells } from './spells';
import { COLOR_IDS } from '../config/pieces';

const E = (side: Side, index: number): Edge => ({ side, index });
const fantome = BUILTIN_SHAPES.find((s) => s.id === 'fantome')!;
const SET: PieceSet = {
  id: 'fant',
  name: 'Fantômes',
  shapes: BUILTIN_SHAPES.filter((s) => ['carre', 'tri1', 'fantome', 'barre2'].includes(s.id)),
  entries: [
    { shape: 'fantome', color: 'turquoise', count: 1 },
    { shape: 'carre', color: 'rouge', count: 1 },
    { shape: 'tri1', color: 'bleu', count: 1 },
    { shape: 'barre2', color: 'vert', count: 1 },
  ],
};
const cat = catalogOf(SET);
const G = 'fantome.turquoise.1';
const R = 'carre.rouge.1';
const T = 'tri1.bleu.1';
const B = 'barre2.vert.1';
// fantôme sur lignes 2 à 4, colonnes 2 à 4
const board: Placement[] = [
  { pieceId: G, r: 2, c: 2, rot: 0 },
  { pieceId: R, r: 3, c: 8, rot: 0 },
  { pieceId: T, r: 7, c: 4, rot: 0 }, // coin SW : hypoténuse vers le haut-gauche... voir test
  { pieceId: B, r: 9, c: 0, rot: 0 },
];
const grid = (removed: string[] = []): Grid => buildGrid(board, cat, new Set(removed));

describe('forme fantôme prédéfinie', () => {
  it('est un carré 3 × 3 de cases pleines, valide, marqué fantôme', () => {
    expect(fantome.ghost).toBe(true);
    expect(fantome.parts).toHaveLength(9);
    expect(fantome.parts.some((p) => p.corner)).toBe(false);
    expect(shapeError(fantome)).toBeNull();
  });

  it('n’est dans aucun jeu prédéfini (parties existantes inchangées)', () => {
    for (const set of [CLASSIC_SET, TRIANGLES_SET]) expect(set.shapes.some((s) => s.id === 'fantome' || s.ghost)).toBe(false);
  });

  it('un jeu qui la contient respecte les limites et tient sur la grille', () => {
    expect(pieceSetErrors(SET, COLOR_IDS, (c) => catalogFits(c))).toEqual([]);
    const max: PieceSet = { id: 'm', name: 'Max', shapes: [fantome], entries: [{ shape: 'fantome', color: 'rouge', count: 5 }] };
    expect(pieceSetErrors(max, COLOR_IDS, () => true)).toEqual([]); // 45 cases
    const trop: PieceSet = { ...max, entries: [{ shape: 'fantome', color: 'rouge', count: 6 }] };
    expect(pieceSetErrors(trop, COLOR_IDS, () => true).join()).toContain(`au plus ${LIMITS.maxTotalCells}`);
  });
});

describe('forme fantôme : validation', () => {
  const withCorner: ShapeDef = { id: 'x', name: 'Mixte', ghost: true, parts: [{ r: 0, c: 0 }, { r: 1, c: 0, corner: 'NW' }] };
  it('refuse une forme fantôme avec une diagonale', () => {
    expect(shapeError(withCorner)).toMatch(/fantôme/);
    expect(shapeError({ ...withCorner, ghost: false })).toBeNull();
    expect(shapeError({ ...withCorner, ghost: undefined })).toBeNull();
  });
  it('refuse un champ fantôme qui n’est pas un booléen', () => {
    expect(shapeError({ ...fantome, ghost: 'oui' as unknown as boolean })).not.toBeNull();
    expect(shapeError({ ...fantome, ghost: 1 as unknown as boolean })).not.toBeNull();
  });
  it('le champ fantôme change l’empreinte du jeu ; son absence = non fantôme (ancien format inchangé)', () => {
    const plain: PieceSet = { ...SET, shapes: SET.shapes.map((s) => (s.id === 'fantome' ? { id: s.id, name: s.name, parts: s.parts } : s)) };
    expect(setHash(plain)).not.toBe(setHash(SET));
    expect(canonicalSet(plain)).not.toContain('ghost');
    expect(isGhostPiece(catalogOf(plain), G)).toBe(false);
    expect(isGhostPiece(cat, G)).toBe(true);
    expect(isGhostPiece(cat, R)).toBe(false);
    // un jeu sans fantôme garde exactement la même empreinte qu'avant
    expect(canonicalSet(CLASSIC_SET)).not.toContain('ghost');
  });
});

describe('laser et fantôme', () => {
  it('traverse un fantôme en ligne droite, sans rien toucher', () => {
    const res = traceLaser(grid(), E('top', 3));
    expect(res.exit).toEqual(E('bottom', 3));
    expect(res.hits).toEqual([]);
    expect(res.events).toEqual([]);
    expect(res.ghosts).toEqual([G]);
    expect(res.path).toEqual([{ x: 3.5, y: 0 }, { x: 3.5, y: 10 }]);
  });

  it('ne signale rien sans fantôme', () => {
    expect(traceLaser(grid(), E('top', 0)).ghosts).toEqual([]);
  });

  it('fantôme puis pièce pleine : rebond, couleur de la pleine seulement, fantôme traversé une seule fois', () => {
    const res = traceLaser(grid(), E('left', 3)); // traverse le fantôme, touche le carré rouge (3,8), revient en le retraversant
    expect(res.exit).toEqual(E('left', 3));
    expect(res.hits).toEqual([R]);
    expect(res.ghosts).toEqual([G]);
  });

  it('fantôme puis miroir : bonne sortie', () => {
    // tri1 en (7,4), rot 0 = coin SW : hypoténuse NE. Tir depuis le haut en colonne 4 : traverse le fantôme (2..4), entre par le haut.
    const res = traceLaser(grid(), E('top', 4));
    expect(res.ghosts).toEqual([G]);
    expect(res.hits).toEqual([T]);
    expect(res.exit).toEqual(E('right', 7));
  });

  it('un tir qui ne traverse pas de fantôme ne le signale pas, même s’il passe à côté', () => {
    const res = traceLaser(grid(), E('top', 1));
    expect(res.ghosts).toEqual([]);
  });

  it('un fantôme coulé et retiré n’est plus signalé', () => {
    const res = traceLaser(grid([G]), E('top', 3));
    expect(res.ghosts).toEqual([]);
    expect(res.exit).toEqual(E('bottom', 3));
  });

  it('sous Brume (grille vide), rien n’est signalé', () => {
    expect(traceLaser(buildGrid([], cat), E('top', 3)).ghosts).toEqual([]);
  });
});

describe('fantôme : occupation et placement', () => {
  it('le fantôme occupe ses cases, avec sa couleur, pour les sorts d’information', () => {
    const g = grid();
    expect(g[3][3]).toEqual({ pieceId: G, ghost: true });
    expect(occupiedCells(g, lineCells('row', 3, DEFAULT_GRID_SIZE)).length).toBe(4); // 3 cases du fantôme + le carré
    expect(colorsIn(g, cat, lineCells('row', 3, DEFAULT_GRID_SIZE))).toContain('turquoise');
  });

  it('aucune pièce ne se superpose à une pièce fantôme', () => {
    const errs = validatePlacement([...board.slice(0, 1), { pieceId: R, r: 3, c: 3, rot: 0 }], cat);
    expect(errs.some((e) => e.kind === 'overlap')).toBe(true);
    expect(validatePlacement(board, cat)).toEqual([]);
  });

  it('les placements au hasard (Tempête, Déménagement, Résurrection) évitent le fantôme à flot', () => {
    const rnd = seededRandom(5);
    const ghostCells = new Set(placementCells(board[0], cat).map((c) => `${c.r},${c.c}`));
    for (let i = 0; i < 60; i++) {
      const spot = randomSpot(board.filter((p) => p.pieceId !== R), cat, R, rnd);
      expect(spot).not.toBeNull();
      expect(placementCells(spot!, cat).some((c) => ghostCells.has(`${c.r},${c.c}`))).toBe(false);
    }
  });

  it('placement aléatoire complet avec fantôme : valide', () => {
    for (let s = 1; s <= 10; s++) expect(validatePlacement(randomPlacement(cat, { random: seededRandom(s) }), cat, { requireAll: true })).toEqual([]);
  });

  it('un fantôme se déclare et se coule comme une autre pièce', () => {
    const claim = { color: 'turquoise', shape: 'fantome', cells: placementCells(board[0], cat) };
    expect(checkClaim(board, new Set(), claim, cat)).toEqual({ ok: true, pieceId: G });
    expect(checkClaim(board, new Set([G]), claim, cat).ok).toBe(false);
    expect(checkClaim(board, new Set(), { ...claim, color: 'rouge' }, cat).ok).toBe(false);
  });
});
