/**
 * Déclaration "j'ai trouvé ta pièce" (couler une pièce sans tirer). Module pur.
 *
 * Le joueur qui déclare indique : la couleur, la forme et toutes les cases occupées
 * (chaque case peut porter le coin d'une demi-case, utilisé seulement si
 * rules.claimNeedsOrientation est vrai).
 *
 * La déclaration est exacte s'il existe, parmi les pièces NON coulées du défenseur,
 * une pièce de même couleur, même forme, occupant exactement ces cases.
 * Pour un triangle de côté 2 ou plus, les cases suffisent à fixer l'orientation ;
 * pour un petit triangle (1 case), l'orientation n'est pas exigée par défaut.
 *
 * Pièce BLINDÉE : il faut la déclarer juste deux fois. Si l'appelant fournit `broken`
 * (les pièces dont le bouclier est déjà brisé), une déclaration juste sur une pièce blindée
 * au bouclier intact ne la coule pas : elle brise le bouclier (`shield: true`). Sans `broken`,
 * le blindage est ignoré (puzzle, tutoriel).
 */

import { RULES, type Rules } from '../config/rules';
import { placementParts, type Placement } from './board';
import { cellKey, rotateParts, type Part, type Rotation } from './geometry';
import { pieceDef, type Catalog, type PieceDef } from './pieces';

export interface Claim {
  color: string;
  shape: string;
  cells: Part[];
}

export interface ClaimCheck {
  ok: boolean;
  pieceId?: string;
  /** Pièce blindée touchée pour la première fois : bouclier brisé, pièce pas coulée. */
  shield?: boolean;
}

function sameParts(actual: readonly Part[], claimed: readonly Part[], withCorners: boolean): boolean {
  if (actual.length !== claimed.length) return false;
  const key = (p: Part) => cellKey(p) + (withCorners ? (p.corner ?? '') : '');
  const ka = new Set(actual.map(key));
  const kb = new Set(claimed.map(key));
  const cellsB = new Set(claimed.map(cellKey));
  if (ka.size !== actual.length || kb.size !== claimed.length || cellsB.size !== claimed.length) return false;
  return [...kb].every((k) => ka.has(k));
}

/**
 * Où dessiner une pièce déclarée (case de départ et rotation) pour qu'elle apparaisse comme
 * elle a été déclarée, sans pivoter. Par ordre de préférence, la forme tournée doit avoir :
 *  1. les mêmes parts dans le même ordre : la déclaration vient d'une forme posée dans le
 *     carnet, on retrouve sa rotation exacte (la lettre ne saute pas sur une barre ou un carré) ;
 *  2. les mêmes parts, coins compris, dans n'importe quel ordre ;
 *  3. les mêmes cases, coins ignorés (petit triangle juste mais mal orienté : l'orientation
 *     n'est pas exigée, voir RULES.claimNeedsOrientation).
 */
export function claimPosition(claim: Claim, shape: { parts: readonly Part[] }): { r: number; c: number; rot: Rotation } | null {
  const cells = claim.cells;
  if (!cells.length || !shape.parts.length) return null;
  const r = Math.min(...cells.map((p) => p.r));
  const c = Math.min(...cells.map((p) => p.c));
  const withCorner = (p: Part) => cellKey(p) + (p.corner ?? '');
  const keys = [
    (ps: readonly Part[]) => ps.map(withCorner).join('|'),
    (ps: readonly Part[]) => ps.map(withCorner).sort().join('|'),
    (ps: readonly Part[]) => ps.map(cellKey).sort().join('|'),
  ];
  const turned = ([0, 1, 2, 3] as const).map((rot) => ({ rot, parts: rotateParts(shape.parts, rot).map((p) => ({ ...p, r: p.r + r, c: p.c + c })) }));
  for (const key of keys) {
    const want = key(cells);
    const hit = turned.find((t) => key(t.parts) === want);
    if (hit) return { r, c, rot: hit.rot };
  }
  return null;
}

/**
 * Pièce du jeu associée à chaque déclaration juste (même couleur, même forme, chacune une seule
 * fois), pour l'affichage. Quand plusieurs pièces sont identiques, on prend d'abord celle dont la
 * forme supposée du carnet est posée exactement sur les cases déclarées (c'est elle qu'on a
 * déclarée), sinon une pièce sans forme supposée, sinon la première libre. Ainsi les autres formes
 * identiques du carnet restent où elles sont. `eligible` restreint les pièces possibles.
 */
export function claimPieces(
  claims: readonly Claim[],
  catalog: Catalog,
  guesses: readonly Placement[] = [],
  eligible: (p: PieceDef) => boolean = () => true,
): (PieceDef | undefined)[] {
  const cellsOf = (parts: readonly Part[]) => parts.map(cellKey).sort().join('|');
  const guessAt = new Map(guesses.map((g) => [g.pieceId, cellsOf(placementParts(g, catalog))]));
  const used = new Set<string>();
  const out: (PieceDef | undefined)[] = claims.map(() => undefined);
  const free = (c: Claim) => catalog.pieces.filter((p) => p.color === c.color && p.shape === c.shape && !used.has(p.id) && eligible(p));
  const take = (i: number, p: PieceDef | undefined) => {
    if (!p) return;
    out[i] = p;
    used.add(p.id);
  };
  // d'abord les déclarations faites depuis une forme du carnet (pour qu'aucune autre ne leur prenne leur pièce)
  claims.forEach((c, i) => take(i, free(c).find((p) => guessAt.get(p.id) === cellsOf(c.cells))));
  claims.forEach((c, i) => {
    if (out[i]) return;
    const left = free(c);
    take(i, left.find((p) => !guessAt.has(p.id)) ?? left[0]);
  });
  return out;
}

export function checkClaim(
  placements: readonly Placement[],
  sunk: ReadonlySet<string>,
  claim: Claim,
  catalog: Catalog,
  rules: Rules = RULES,
  broken?: ReadonlySet<string>,
): ClaimCheck {
  if (!claim || !Array.isArray(claim.cells) || claim.cells.length === 0) return { ok: false };
  for (const p of placements) {
    if (sunk.has(p.pieceId)) continue;
    const def = pieceDef(p.pieceId, catalog);
    if (!def || def.color !== claim.color || def.shape !== claim.shape) continue;
    if (!sameParts(placementParts(p, catalog), claim.cells, rules.claimNeedsOrientation)) continue;
    if (broken && def.armored === true && !broken.has(p.pieceId)) return { ok: true, pieceId: p.pieceId, shield: true };
    return { ok: true, pieceId: p.pieceId };
  }
  return { ok: false };
}
