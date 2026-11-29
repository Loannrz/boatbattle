/**
 * Sorts : définitions, réglages et calculs purs (sans DOM ni réseau).
 *
 * Un sort remplace le tir du tour. Deux familles :
 *  - « opp » : vise la grille adverse. C'est le DÉFENSEUR qui calcule le résultat sur son
 *    plateau (comme pour un tir) et n'en renvoie que la partie publique.
 *  - « self » : agit sur mon propre plateau ou mon propre état. L'adversaire reçoit
 *    seulement « un sort secret a été lancé » (action `spell: 'self'`).
 */

import { RULES, type Rules } from '../config/rules';
import { shapePartsRotated, validatePlacement, type Grid, type Placement } from './board';
import { rotationCount, type Cell } from './geometry';
import { pieceDef, type Catalog } from './pieces';

/**
 * Paramètre d'un sort. `edge1` : un laser tiré par un bord (`edges: [bord]`, compte comme un tir) ;
 * `edge` : un bord sondé sans tirer (`edge`, ne coûte aucune munition).
 */
export type SpellParam = 'none' | 'cell' | 'line' | 'axis' | 'edge2' | 'edge1' | 'edge' | 'run' | 'color' | 'half' | 'diag' | 'piece' | 'revived' | 'player';

/**
 * Qui voit quoi quand le sort est lancé :
 *  - public : tout le monde voit le sort, ses paramètres et son résultat (sorts qui changent
 *    la grille du lanceur, tirs multiples, sorts qui changent l'ordre des tours) ;
 *  - private : seuls le lanceur et la cible voient le détail, les autres voient
 *    « A a lancé un sort sur B » ;
 *  - secret : sort du lanceur sur lui-même, les autres voient seulement « sort secret ».
 */
export type SpellVisibility = 'public' | 'private' | 'secret';

export interface SpellDef {
  id: string;
  name: string;
  desc: string;
  /**
   * opp : vise un adversaire (le défenseur calcule le résultat sur sa grille) ;
   * self : agit en secret sur mon plateau ;
   * own : agit sur ma grille ou sur l'ordre des tours, au vu de tous (résultat calculé par
   * le lanceur et vérifié par chacun).
   */
  target: 'opp' | 'self' | 'own';
  param: SpellParam;
  visibility: SpellVisibility;
  /** Nombre de bords voisins pour un tir en rafale (param 'run'). */
  count?: number;
  /** Nombre minimal de joueurs dans la partie pour que le sort existe (2 par défaut). */
  minPlayers?: number;
}

export const SPELLS: readonly SpellDef[] = [
  { id: 'reveal', name: 'Révélation', desc: 'Dévoile une case de la grille visée : vide ou occupée, et la couleur de la pièce.', target: 'opp', param: 'cell', visibility: 'private' },
  { id: 'loupe', name: 'Loupe', desc: 'Dévoile un bloc de 2 × 2 cases, case par case (vide ou occupée, avec la couleur).', target: 'opp', param: 'cell', visibility: 'private' },
  { id: 'radar', name: 'Radar', desc: 'Compte les cases occupées d’une ligne ou d’une colonne de la grille visée.', target: 'opp', param: 'line', visibility: 'private' },
  { id: 'histo', name: 'Histogramme', desc: 'Compte les cases occupées de toutes les lignes, ou de toutes les colonnes, de la grille visée.', target: 'opp', param: 'axis', visibility: 'private' },
  { id: 'prisme', name: 'Prisme', desc: 'Donne les couleurs présentes dans une ligne ou une colonne de la grille visée (sans les positions).', target: 'opp', param: 'line', visibility: 'private' },
  { id: 'sonar', name: 'Sonar', desc: 'Compte les cases occupées et les couleurs dans un carré de 3 × 3 autour d’une case.', target: 'opp', param: 'cell', visibility: 'private' },
  { id: 'hint', name: 'Indice', desc: 'Dévoile une case occupée au hasard (avec sa couleur).', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'diag', name: 'Diagonale', desc: 'Compte les cases occupées sur une grande diagonale de la grille visée.', target: 'opp', param: 'diag', visibility: 'private' },
  { id: 'half', name: 'Moitié', desc: 'Compte les cases occupées dans une moitié de la grille visée (haut, bas, gauche ou droite). Sur une grille de taille impaire, la ligne ou la colonne du milieu n’en fait pas partie.', target: 'opp', param: 'half', visibility: 'private' },
  { id: 'ring', name: 'Périmètre', desc: 'Compte les cases occupées sur le contour de la grille visée (toutes les cases du bord : 36 sur une grille de 10 × 10).', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'center', name: 'Centre', desc: 'Compte les cases occupées dans le carré central de la grille visée (4 × 4 sur une grille de 10 × 10 ; il suit la taille de la grille : 2 × 2 sur 6 × 6, 6 × 6 sur 14 × 14).', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'colorscan', name: 'Détecteur', desc: 'Choisis une couleur : tu apprends combien de cases elle occupe encore chez le joueur visé.', target: 'opp', param: 'color', visibility: 'private' },
  { id: 'double', name: 'Double tir', desc: 'Tire par deux bords différents en un seul tour. Comme tout tir, tout le monde voit le résultat.', target: 'opp', param: 'edge2', visibility: 'public' },
  { id: 'salve', name: 'Salve', desc: 'Tire par trois bords voisins en un seul tour. Comme tout tir, tout le monde voit le résultat.', target: 'opp', param: 'run', count: 3, visibility: 'public' },
  { id: 'rafale', name: 'Rafale', desc: 'Tire par cinq bords voisins en un seul tour. Comme tout tir, tout le monde voit le résultat.', target: 'opp', param: 'run', count: 5, visibility: 'public' },
  { id: 'spy', name: 'Espion', desc: 'Tu apprends combien de sorts le joueur visé a en réserve.', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'snitch', name: 'Mouchard', desc: 'Tu apprends le dernier sort secret lancé par le joueur visé, et à quel tour.', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'steal', name: 'Vol de sort', desc: 'Prend un sort au hasard dans la réserve du joueur visé.', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'sabotage', name: 'Sabotage', desc: 'Détruit un sort au hasard dans la réserve du joueur visé.', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'silence', name: 'Silence', desc: 'Le joueur visé ne pourra pas lancer de sort à son prochain tour.', target: 'opp', param: 'none', visibility: 'private' },
  { id: 'freeze', name: 'Gel', desc: 'Ne prend pas ton tour : tu rejoues tout de suite, et le joueur visé saute son prochain tour. (À deux : tu joues deux tours de suite.)', target: 'opp', param: 'none', visibility: 'public' },
  { id: 'front', name: 'Tir de face', desc: 'Ne prend pas ton tour : tu tires juste après. Ton prochain tir part tout droit et s’arrête sur la première pièce rencontrée : tu apprends seulement sa couleur et sa distance en cases depuis le bord (1 = la première case), sans rebond ni sortie. Si tu lances un autre sort ou déclares une pièce, l’effet est perdu.', target: 'own', param: 'none', visibility: 'public' },
  { id: 'addpiece', name: 'Renfort', desc: 'Ajoute une pièce de ton choix à TA grille, où tu veux : tes adversaires ont une pièce de plus à trouver. Ils la voient apparaître dans leur carnet, mais pas où elle est.', target: 'own', param: 'piece', visibility: 'public' },
  { id: 'shuffle', name: 'Tempête', desc: 'Déplace au hasard jusqu’à 3 de TES pièces encore en jeu, à des emplacements secrets (une pièce peut se poser sur une pièce coulée). Les pièces coulées restent coulées. Tout le monde voit la Tempête et le nombre de pièces déplacées, pas lesquelles ni où ; les carnets ne changent pas.', target: 'own', param: 'none', visibility: 'public' },
  { id: 'relocate', name: 'Déménagement', desc: 'Déplace une de tes pièces à flot au hasard sur un nouvel emplacement libre, sans que personne le sache.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'pivot', name: 'Pivot', desc: 'Fait pivoter une de tes pièces à flot sur place, sans que personne le sache.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'revive', name: 'Résurrection', desc: 'Ressuscite une de tes pièces coulées, au hasard. Tout le monde voit laquelle revient en jeu (elle n’est plus « coulée » dans les carnets) et peut la couler de nouveau. Elle revient à un emplacement libre choisi au hasard, que les adversaires ne connaissent pas.', target: 'own', param: 'revived', visibility: 'public' },
  { id: 'fog', name: 'Brume', desc: 'Le prochain tir reçu traverse ta grille comme si elle était vide : il ressort tout droit en face, sans aucune couleur.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'decoy', name: 'Leurre', desc: 'Le prochain tir reçu annoncera une fausse couleur en plus des vraies.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'camouflage', name: 'Camouflage', desc: 'La prochaine déclaration visant ta grille sera refusée, même si elle est juste : son auteur perd son tour.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'draw', name: 'Pioche', desc: 'Pioche tout de suite deux nouveaux sorts au hasard.', target: 'self', param: 'none', visibility: 'secret' },
  // ---- sorts réservés aux parties à 3 ou 4 joueurs (ordre des tours) ----
  { id: 'skip', name: 'Saut', desc: 'Le joueur suivant saute son tour.', target: 'own', param: 'none', visibility: 'public', minPlayers: 3 },
  { id: 'doubleskip', name: 'Double saut', desc: 'Les deux joueurs suivants sautent leur tour (à trois, tu rejoues donc tout de suite).', target: 'own', param: 'none', visibility: 'public', minPlayers: 3 },
  { id: 'reverse', name: 'Inversion', desc: 'Inverse le sens de rotation des tours pour le reste de la partie (jusqu’à une autre Inversion).', target: 'own', param: 'none', visibility: 'public', minPlayers: 3 },
  { id: 'relay', name: 'Relais', desc: 'Le joueur que tu désignes joue juste après toi, puis la rotation reprend à partir de lui.', target: 'own', param: 'player', visibility: 'public', minPlayers: 3 },
  { id: 'divert', name: 'Diversion', desc: 'Le joueur suivant est obligé de viser le joueur que tu désignes (si celui-ci est encore en jeu et n’est pas le joueur suivant lui-même).', target: 'own', param: 'player', visibility: 'public', minPlayers: 3 },
  { id: 'silenceall', name: 'Silence général', desc: 'Aucun de tes adversaires ne pourra lancer de sort à son prochain tour.', target: 'own', param: 'none', visibility: 'public', minPlayers: 3 },
  { id: 'insurance', name: 'Assurance', desc: 'Ne prend pas ton tour. Ta prochaine déclaration fausse, sur n’importe quelle cible, ne te fait pas perdre ton tour : tu rejoues tout de suite. Une déclaration juste ne l’utilise pas.', target: 'own', param: 'none', visibility: 'public' },
  // ---- sort secret ajouté après coup (existe à partir de 2 joueurs) ----
  { id: 'counterspy', name: 'Contre-espionnage', desc: 'Le prochain sort privé qu’un adversaire lance sur toi ne donne rien : il n’apprend rien, ne vole ni ne détruit rien, et tu sais lequel il a lancé.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'reflect', name: 'Renvoi', desc: 'Le prochain tir reçu ne traverse pas ta grille : il repart des mêmes bords sur la grille du tireur. Toi seul vois le résultat, le tireur perd son tour. Marche contre tous les tirs : simple, de face, Double tir, Salve, Rafale, Laser perçant, Télémètre.', target: 'self', param: 'none', visibility: 'secret' },
  // ---- six sorts ajoutés ensemble (tous à partir de 2 joueurs) ----
  { id: 'mirrors', name: 'Miroirs', desc: 'Compte les demi-cases miroirs d’une ligne ou d’une colonne de la grille visée (les cases pleines ne comptent pas).', target: 'opp', param: 'line', visibility: 'private' },
  { id: 'bounce', name: 'Ricochets', desc: 'Choisis un bord : tu apprends combien de fois le laser parti de là rebondirait ou serait dévié dans la grille visée. Tu ne vois ni sa sortie ni ses couleurs. Ce n’est pas un tir.', target: 'opp', param: 'edge', visibility: 'private' },
  { id: 'pierce', name: 'Laser perçant', desc: 'Tire un laser qui ignore les miroirs : il traverse tout en ligne droite, ressort en face et annonce dans l’ordre les couleurs des pièces traversées. Comme tout tir, tout le monde voit le résultat.', target: 'opp', param: 'edge1', visibility: 'public' },
  { id: 'range', name: 'Télémètre', desc: 'Un tir ordinaire qui annonce en plus la longueur du trajet du laser, en cases traversées. Comme tout tir, tout le monde voit le résultat.', target: 'opp', param: 'edge1', visibility: 'public' },
  { id: 'warp', name: 'Miroir truqué', desc: 'Le prochain tir reçu qui touche une couleur annonce une fausse sortie. Les couleurs restent vraies.', target: 'self', param: 'none', visibility: 'secret' },
  { id: 'echo', name: 'Écho', desc: 'Ne prend pas ton tour : le dernier sort que tu as lancé dans la partie (autre qu’Écho) revient dans ta réserve. Les autres voient l’Écho, pas le sort récupéré.', target: 'own', param: 'none', visibility: 'public' },
];

export const SPELL_IDS: readonly string[] = SPELLS.map((s) => s.id);
const BY_ID: Record<string, SpellDef> = Object.fromEntries(SPELLS.map((s) => [s.id, s]));

export function spellDef(id: string): SpellDef | undefined {
  return Object.prototype.hasOwnProperty.call(BY_ID, id) ? BY_ID[id] : undefined;
}

/** Sorts qui existent dans une partie à `players` joueurs. */
export function spellsFor(players: number): SpellDef[] {
  return SPELLS.filter((s) => (s.minPlayers ?? 2) <= players);
}

/** Sorts dont le lanceur calcule lui-même le résultat (sa grille, l'ordre des tours, son secret). */
export function isOwnSpell(id: string): boolean {
  const d = spellDef(id);
  return !!d && (d.target === 'own' || d.target === 'self');
}

/**
 * Tir de face armé : le tour `n` appartient à `by` et le tour juste avant (n - 1) est un Tir de
 * face lancé par `by`. Le sort ne prend pas le tour, donc `by` joue tout de suite après. Tout
 * autre tour entre les deux (autre sort, Gel, déclaration, tour passé) fait perdre l'effet.
 */
export function frontArmedAt(log: readonly { by: number; action: { kind: string; spell?: string } }[], n: number, by: number): boolean {
  const prev = n > 0 ? log[n - 1] : undefined;
  return !!prev && prev.by === by && prev.action.kind === 'spell' && prev.action.spell === 'front';
}

/**
 * Écho : numéro du dernier tour, avant le tour `n`, où `by` a lancé un sort autre qu'Écho (un tour
 * passé n'est pas un sort), ou null. Lisible sur le journal public de chacun : un sort privé masqué
 * (`hidden`) ou secret (`self`) compte comme un sort lancé, sans qu'on sache lequel.
 */
export function lastSpellTurnAt(log: readonly { n: number; by: number; action: { kind: string; spell?: string; opt?: string } }[], n: number, by: number): number | null {
  for (let i = Math.min(n, log.length) - 1; i >= 0; i--) {
    const e = log[i];
    if (e.by !== by || e.action.kind !== 'spell' || e.action.spell === 'echo') continue;
    if (e.action.spell === 'self' && e.action.opt === 'pass') continue; // Munitions limitées : tour passé
    return e.n;
  }
  return null;
}

// ---------- réglages ----------

export interface SpellConfig {
  /** Les sorts sont-ils actifs dans la partie ? */
  enabled: boolean;
  /** Un sort tous les N tours du joueur (0 = jamais). */
  everyTurns: number;
  /** Un sort à chaque pièce adverse coulée. */
  onSink: boolean;
  /** Sorts qui peuvent apparaître. */
  pool: string[];
}

export const DEFAULT_SPELL_CONFIG: SpellConfig = { enabled: false, everyTurns: 3, onSink: true, pool: [...SPELL_IDS] };

export function cloneSpellConfig(c: SpellConfig): SpellConfig {
  return { ...c, pool: [...c.pool] };
}

/** Réglages reçus ou lus du stockage : forme vérifiée, ou null. */
export function sanitizeSpellConfig(x: unknown): SpellConfig | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.enabled !== 'boolean' || typeof o.onSink !== 'boolean') return null;
  if (!Number.isInteger(o.everyTurns) || (o.everyTurns as number) < 0 || (o.everyTurns as number) > 20) return null;
  if (!Array.isArray(o.pool)) return null;
  const known = o.pool.filter((p) => p !== 'mirage'); // sort supprimé : réglages anciens tolérés
  if (known.length > SPELLS.length) return null;
  const pool = [...new Set(known.filter((p): p is string => typeof p === 'string' && SPELL_IDS.includes(p)))];
  if (pool.length !== new Set(known).size) return null;
  return { enabled: o.enabled, everyTurns: o.everyTurns as number, onSink: o.onSink, pool };
}

/** Sorts ajoutés depuis les premiers réglages enregistrés (sans liste `known`) : Tir de face, Mouchard, Renvoi… */
export const SPELLS_SINCE_LEGACY: readonly string[] = ['front', 'snitch', 'reflect', 'counterspy', 'insurance', 'mirrors', 'bounce', 'pierce', 'range', 'warp', 'echo'];

/**
 * Réglages lus de ce téléphone : les sorts NOUVEAUX (inconnus de la liste `known` enregistrée avec
 * les réglages) sont activés d'office, sans réactiver ceux que le joueur avait désactivés. Sans liste
 * (réglages enregistrés avant qu'on la garde), seuls SPELLS_SINCE_LEGACY sont considérés nouveaux.
 * Réservé au stockage local : jamais appliqué aux réglages reçus d'un hôte (son pool fait foi).
 */
export function withNewSpells(cfg: SpellConfig, known: unknown): SpellConfig {
  const was = Array.isArray(known) ? known.filter((x): x is string => typeof x === 'string') : SPELL_IDS.filter((id) => !SPELLS_SINCE_LEGACY.includes(id));
  const added = SPELL_IDS.filter((id) => !was.includes(id) && !cfg.pool.includes(id));
  return added.length ? { ...cfg, pool: [...cfg.pool, ...added] } : cfg;
}

// ---------- géométrie des zones ----------

export type LineAxis = 'row' | 'col';
export type HalfName = 'top' | 'bottom' | 'left' | 'right';
export type DiagName = 'main' | 'anti';
export const HALVES: readonly string[] = ['top', 'bottom', 'left', 'right'];
export const DIAGS: readonly string[] = ['main', 'anti'];

// Toutes ces zones reçoivent le côté de la grille de la partie (`size`) : aucune taille cachée.
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export function lineCells(axis: LineAxis, index: number, size: number): Cell[] {
  return range(size).map((i) => (axis === 'row' ? { r: index, c: i } : { r: i, c: index }));
}

export function diagCells(kind: DiagName, size: number): Cell[] {
  return range(size).map((i) => ({ r: i, c: kind === 'main' ? i : size - 1 - i }));
}

/**
 * Moitié de la grille : floor(size / 2) lignes (ou colonnes) de chaque côté. Sur une grille
 * de taille impaire, la ligne (ou colonne) du milieu n'appartient à aucune moitié : les deux
 * moitiés ont ainsi toujours la même taille.
 */
export function halfCells(half: HalfName, size: number): Cell[] {
  const k = Math.floor(size / 2);
  const out: Cell[] = [];
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      if ((half === 'top' && r < k) || (half === 'bottom' && r >= size - k) || (half === 'left' && c < k) || (half === 'right' && c >= size - k)) out.push({ r, c });
    }
  return out;
}

export function zoneCells(r: number, c: number, size: number): Cell[] {
  const out: Cell[] = [];
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < size && cc >= 0 && cc < size) out.push({ r: rr, c: cc });
    }
  return out;
}

// ---------- lecture d'une grille ----------

export function cellColor(grid: Grid, cat: Catalog, cell: Cell): string | null {
  const occ = grid[cell.r]?.[cell.c];
  return occ ? (pieceDef(occ.pieceId, cat)?.color ?? null) : null;
}

/** Miroirs : cases de `cells` occupées par une demi-case (miroir à 45°). Une pièce fantôme n'en a jamais. */
export function mirrorCells(grid: Grid, cells: readonly Cell[]): Cell[] {
  return cells.filter((c) => !!grid[c.r]?.[c.c]?.corner);
}

export function occupiedCells(grid: Grid, cells: readonly Cell[]): Cell[] {
  return cells.filter((c) => !!grid[c.r]?.[c.c]);
}

export function colorsIn(grid: Grid, cat: Catalog, cells: readonly Cell[]): string[] {
  const out: string[] = [];
  for (const cell of cells) {
    const col = cellColor(grid, cat, cell);
    if (col && !out.includes(col)) out.push(col);
  }
  return out;
}

// ---------- placement ----------

/** Emplacement libre au hasard pour la pièce `pieceId` (qui doit exister dans `cat`), sur la grille du jeu (cat.size). */
export function randomSpot(others: readonly Placement[], cat: Catalog, pieceId: string, random: () => number = Math.random, rules: Rules = RULES): Placement | null {
  const def = pieceDef(pieceId, cat);
  const shape = def && cat.shapes[def.shape];
  if (!shape) return null;
  const rots = rotationCount(shape.parts);
  for (let i = 0; i < 600; i++) {
    const rot = Math.floor(random() * rots) as 0 | 1 | 2 | 3;
    const parts = shapePartsRotated(shape, rot);
    const h = Math.max(...parts.map((p) => p.r)) + 1;
    const w = Math.max(...parts.map((p) => p.c)) + 1;
    if (h > cat.size || w > cat.size) return null;
    const cand: Placement = { pieceId, r: Math.floor(random() * (cat.size - h + 1)), c: Math.floor(random() * (cat.size - w + 1)), rot };
    if (validatePlacement([...others, cand], cat, { rules }).length === 0) return cand;
  }
  return null;
}

export function ringCells(size: number): Cell[] {
  const out: Cell[] = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (r === 0 || c === 0 || r === size - 1 || c === size - 1) out.push({ r, c });
  return out;
}

/**
 * Côté du carré central (sort Centre) : environ 40 % du côté de la grille (4 sur 10), de même
 * parité que la grille pour rester exactement centré ; à égalité, le plus petit.
 * 6 → 2, 7 → 3, 8 → 4, 9 → 3, 10 → 4, 11 → 5, 12 → 4, 13 → 5, 14 → 6.
 */
export function centerSpan(size: number): number {
  const target = size * 0.4;
  let best = size % 2 === 0 ? 2 : 1;
  for (let k = best; k <= size; k += 2) if (Math.abs(k - target) < Math.abs(best - target) - 1e-9) best = k;
  return best;
}

export function centerCells(size: number): Cell[] {
  const span = centerSpan(size);
  const out: Cell[] = [];
  const lo = (size - span) / 2;
  for (let r = lo; r < lo + span; r++) for (let c = lo; c < lo + span; c++) out.push({ r, c });
  return out;
}

/** Bloc de 2 × 2 dont le coin haut-gauche est ramené dans la grille. */
export function blockCells(r: number, c: number, size: number): Cell[] {
  const r0 = Math.min(r, size - 2);
  const c0 = Math.min(c, size - 2);
  return [
    { r: r0, c: c0 },
    { r: r0, c: c0 + 1 },
    { r: r0 + 1, c: c0 },
    { r: r0 + 1, c: c0 + 1 },
  ];
}

/** Rotations possibles d'une pièce posée, sur place (même coin haut-gauche). */
export function pivotSpot(others: readonly Placement[], cat: Catalog, current: Placement, random: () => number = Math.random): Placement | null {
  const def = pieceDef(current.pieceId, cat);
  const shape = def && cat.shapes[def.shape];
  if (!shape) return null;
  const rots = rotationCount(shape.parts);
  const options = ([0, 1, 2, 3] as const).filter((rot) => rot < rots && rot !== current.rot).map((rot) => ({ ...current, rot }));
  const valid = options.filter((cand) => validatePlacement([...others, cand], cat).length === 0);
  return valid.length ? valid[Math.floor(random() * valid.length)] : null;
}
