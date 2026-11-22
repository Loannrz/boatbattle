/**
 * TUTORIEL INTERACTIF (module pur, sans DOM ni réseau, testé dans tutorial.test.ts)
 * ==============================================================================
 *
 * Sept leçons courtes, chacune sur une grille préparée à l'avance avec de vraies pièces du jeu
 * Classique. Le joueur agit : tirer, lire un résultat, noter, déclarer, lancer un sort.
 *
 * Tout le calcul passe par le VRAI moteur (traceLaser, buildGrid, checkClaim, lineCells…).
 * Chaque étape porte un résultat ATTENDU écrit en dur (`expect`) : les textes affichés en sont
 * tirés, et les tests comparent ces valeurs au moteur. Si quelqu'un change le moteur ou une
 * règle, un test échoue et signale le tutoriel devenu faux.
 *
 * Le rendu (boardView, pieceEditor) et la navigation sont dans src/ui/screens/tutorial.ts.
 */

import { CLASSIC_SET, COLORS } from '../config/pieces';
import { RULES } from '../config/rules';
import {
  COL_LABELS,
  DEFAULT_GRID_SIZE,
  buildGrid,
  catalogOf,
  cellColor,
  cellKey,
  cellLabel,
  checkClaim,
  edgeLabel,
  lineCells,
  occupiedCells,
  pieceDef,
  placementParts,
  sameEdge,
  spellDef,
  traceLaser,
  type Cell,
  type Edge,
  type Grid,
  type PieceSet,
  type Placement,
} from '../engine';
import type { KeyValueStore } from './session';

// ---------- jeu de pièces du tutoriel ----------

/** Quelques pièces du jeu Classique (mêmes formes, mêmes couleurs). */
const WANTED = ['carre.orange', 'tri1.rouge', 'tri1.orange', 'barre2.jaune', 'barre3.bleu', 'barre2.vert', 'L3.mauve'];

/** Le tutoriel se joue toujours sur une grille de 10 × 10 (leçons écrites pour cette taille). */
export const TUTORIAL_GRID_SIZE = DEFAULT_GRID_SIZE;

export const TUTORIAL_SET: PieceSet = {
  id: 'tutoriel',
  name: 'Tutoriel',
  shapes: CLASSIC_SET.shapes,
  entries: CLASSIC_SET.entries.filter((e) => WANTED.includes(`${e.shape}.${e.color}`)),
  gridSize: TUTORIAL_GRID_SIZE, // le tutoriel garde toujours une grille de 10 × 10
};

export const TUTORIAL_CATALOG = catalogOf(TUTORIAL_SET);

export const P = {
  carreOrange: 'carre.orange.1',
  triRouge: 'tri1.rouge.1',
  triOrange: 'tri1.orange.1',
  barreJaune: 'barre2.jaune.1',
  barreBleue: 'barre3.bleu.1',
  barreVerte: 'barre2.vert.1',
  lMauve: 'L3.mauve.1',
} as const;

// ---------- état local d'une leçon ----------

export type Mark = 'x' | 'o' | '?';

export interface ShotRecord {
  edge: Edge;
  exit: Edge;
  /** Couleurs annoncées, dans l'ordre (comme dans une vraie partie). */
  colors: string[];
  /** Nature de chaque contact : face plate ou miroir. */
  contacts: ('face' | 'miroir')[];
  path: { x: number; y: number }[];
}

export interface RevealRecord {
  cell: Cell;
  occupied: boolean;
  color: string | null;
}

export interface LabState {
  shots: ShotRecord[];
  marks: Record<string, Mark>;
  /** Formes supposées posées dans le carnet. */
  guesses: Placement[];
  /** Pièces coulées (par déclaration). */
  sunk: string[];
  claims: number;
  badClaims: number;
  reveal: RevealRecord | null;
}

// ---------- leçons ----------

export interface ShotExpect {
  edge: Edge;
  exit: Edge;
  /** Identifiants de couleur annoncés, dans l'ordre. */
  colors: string[];
}

interface StepBase {
  id: string;
  title: string;
  /** Texte de la bulle d'explication (court, tutoiement). */
  text: string;
}

export type Step =
  | (StepBase & { kind: 'read' })
  /** Tirer depuis un bord précis. `after` : ce qu'on retient une fois le tir fait. */
  | (StepBase & { kind: 'shoot'; expect: ShotExpect; after: string })
  /** Défi : trouver un tir qui ressort en `target`. `solution` est unique (trajets réversibles). */
  | (StepBase & { kind: 'aim'; target: Edge; solution: ShotExpect; after: string; hints: string[] })
  /** Poser une marque de chaque sorte dans le carnet. */
  | (StepBase & { kind: 'mark'; after: string })
  /** Poser une forme supposée. */
  | (StepBase & { kind: 'guess'; pieceId: string; after: string })
  /** Déclarer une pièce. `answer` : la bonne déclaration. `wrong` : on attend plutôt une déclaration fausse. */
  | (StepBase & { kind: 'claim'; pieceId: string; answer: Placement; wrong?: boolean; after: string; hint: string })
  /** Lancer Révélation. `suggest` : la case conseillée, `expect` ce qu'elle révèle. */
  | (StepBase & { kind: 'spell'; spell: 'reveal'; suggest: Cell; expect: { occupied: boolean; color: string | null }; after: string })
  /** Mini-partie : couler toutes les pièces. */
  | (StepBase & { kind: 'play'; goals: string[] });

export interface Lesson {
  id: string;
  title: string;
  /** Une phrase pour l'écran de bilan. */
  recap: string;
  /** Grille cachée de la leçon (la « grille adverse »). */
  placements: Placement[];
  /** Leçons 1 à 3 : on voit les pièces et le fil du laser. En vraie partie, on ne les voit pas. */
  reveal: boolean;
  /** Tirs déjà joués au début de la leçon (ils apparaissent dans la marge). */
  presets: Edge[];
  steps: Step[];
}

const e = (side: Edge['side'], index: number): Edge => ({ side, index });
const colorName = (id: string) => COLORS[id]?.name ?? id;
const pieceColor = (id: string) => pieceDef(id, TUTORIAL_CATALOG)?.color ?? '';
const colorList = (ids: string[]) => ids.map(colorName).join(', ');
const route = (x: ShotExpect) => `${edgeLabel(x.edge)} → ${edgeLabel(x.exit)}`;

/** Phrase sur la règle « tour après une déclaration juste » (lue dans src/config/rules.ts). */
export function claimRuleSentence(): string {
  return RULES.correctClaimPassesTurn
    ? 'Si c’est juste, la pièce est coulée et le tour passe à l’adversaire. Si c’est faux, tu perds ton tour.'
    : 'Si c’est juste, la pièce est coulée et tu rejoues. Si c’est faux, tu perds ton tour.';
}

// Leçon 1 : grille vide.
const L1_A: ShotExpect = { edge: e('top', 1), exit: e('bottom', 1), colors: [] };
const L1_B: ShotExpect = { edge: e('left', 3), exit: e('right', 3), colors: [] };

// Leçon 2 : une barre bleue (D5 à F5) et un carré orange (H8).
const L2_PLACEMENTS: Placement[] = [
  { pieceId: P.barreBleue, r: 4, c: 3, rot: 0 },
  { pieceId: P.carreOrange, r: 7, c: 7, rot: 0 },
];
const L2_A: ShotExpect = { edge: e('left', 4), exit: e('left', 4), colors: ['bleu'] };
const L2_B: ShotExpect = { edge: e('top', 7), exit: e('top', 7), colors: ['orange'] };

// Leçon 3 : un triangle rouge en E5 (angle droit en bas à gauche), un triangle orange en G8 (angle droit en haut à droite).
const L3_PLACEMENTS: Placement[] = [
  { pieceId: P.triRouge, r: 4, c: 4, rot: 0 },
  { pieceId: P.triOrange, r: 7, c: 6, rot: 2 },
];
const L3_A: ShotExpect = { edge: e('top', 4), exit: e('right', 4), colors: ['rouge'] };
const L3_B: ShotExpect = { edge: e('left', 7), exit: e('bottom', 6), colors: ['orange'] };

// Leçon 5 : un carré orange en C7 (deux tirs déjà joués le désignent) et une barre verte en G2-H2.
const L5_PLACEMENTS: Placement[] = [
  { pieceId: P.carreOrange, r: 6, c: 2, rot: 0 },
  { pieceId: P.barreVerte, r: 1, c: 6, rot: 0 },
];
export const L5_PRESETS: ShotExpect[] = [
  { edge: e('left', 6), exit: e('left', 6), colors: ['orange'] },
  { edge: e('top', 2), exit: e('top', 2), colors: ['orange'] },
];

// Leçon 6 : une barre verte en F4-G4 et une barre bleue en B7-D7.
const L6_PLACEMENTS: Placement[] = [
  { pieceId: P.barreVerte, r: 3, c: 5, rot: 0 },
  { pieceId: P.barreBleue, r: 6, c: 1, rot: 0 },
];

// Leçon 7 : une barre jaune en G3-H3 et un L mauve en B7, B8, C8.
const L7_PLACEMENTS: Placement[] = [
  { pieceId: P.barreJaune, r: 2, c: 6, rot: 0 },
  { pieceId: P.lMauve, r: 6, c: 1, rot: 0 },
];

/** Tirs de référence de la mini-partie : ils localisent les deux pièces sans hésitation. */
export const L7_REFERENCE: ShotExpect[] = [
  { edge: e('left', 2), exit: e('left', 2), colors: ['jaune'] },
  { edge: e('top', 6), exit: e('top', 6), colors: ['jaune'] },
  { edge: e('right', 2), exit: e('right', 2), colors: ['jaune'] },
  { edge: e('left', 7), exit: e('left', 7), colors: ['mauve'] },
  { edge: e('right', 7), exit: e('right', 7), colors: ['mauve'] },
  { edge: e('top', 1), exit: e('top', 1), colors: ['mauve'] },
  { edge: e('bottom', 1), exit: e('bottom', 1), colors: ['mauve'] },
];

const L5_ANSWER: Placement = { pieceId: P.carreOrange, r: 6, c: 2, rot: 0 };

export const LESSONS: Lesson[] = [
  {
    id: 'laser',
    title: 'Le laser',
    recap: 'Un laser entre par un bord et ressort par un bord, noté « entrée → sortie ».',
    placements: [],
    reveal: true,
    presets: [],
    steps: [
      {
        id: 'laser-but',
        kind: 'read',
        title: 'Le jeu en deux mots',
        text: 'Chaque joueur cache des pièces sur une grille de 10 × 10. À ton tour, tu tires un laser dans la grille de l’adversaire pour deviner où sont ses pièces. Le premier qui les a toutes coulées gagne. On commence par le laser.',
      },
      {
        id: 'laser-colonne',
        kind: 'shoot',
        title: 'Ton premier tir',
        text: `Les colonnes ont une lettre (A à J), les lignes un chiffre (1 à 10). Touche le bord « ${edgeLabel(L1_A.edge)} », puis « Tirer ».`,
        expect: L1_A,
        after: `Le laser a traversé la grille tout droit : ${route(L1_A)}. Une case vide ne l’arrête pas. En vraie partie, on note un tir « entrée → sortie ». Ici tu vois aussi son fil rouge, mais pas en vrai.`,
      },
      {
        id: 'laser-ligne',
        kind: 'shoot',
        title: 'Par le côté',
        text: `Même chose en ligne : touche le bord « ${edgeLabel(L1_B.edge)} », puis « Tirer ».`,
        expect: L1_B,
        after: `Entrée ${edgeLabel(L1_B.edge)}, sortie ${edgeLabel(L1_B.exit)}. Regarde la marge de la grille : un point marque l’entrée de chaque tir, un rond sa sortie. Ils t’aident à te souvenir de tes tirs.`,
      },
    ],
  },
  {
    id: 'pleine',
    title: 'Toucher une pièce',
    recap: 'Une face pleine renvoie le laser par où il est venu, et on annonce la couleur touchée.',
    placements: L2_PLACEMENTS,
    reveal: true,
    presets: [],
    steps: [
      {
        id: 'pleine-bleue',
        kind: 'shoot',
        title: 'Une face pleine',
        text: `Voici deux pièces (en vrai, tu ne les vois pas). Tire depuis « ${edgeLabel(L2_A.edge)} » : le laser va toucher la barre bleue.`,
        expect: L2_A,
        after: `Le côté plein de la pièce a renvoyé le laser : il repart en sens inverse et ressort là où il est entré (${edgeLabel(L2_A.exit)}). On annonce la couleur touchée : ${colorList(L2_A.colors)}. Tu sais qu’il y a du bleu sur cette ligne, pas où exactement.`,
      },
      {
        id: 'pleine-orange',
        kind: 'shoot',
        title: 'Une autre pièce',
        text: `Maintenant, tire depuis « ${edgeLabel(L2_B.edge)} ».`,
        expect: L2_B,
        after: `Même principe : le laser revient en ${edgeLabel(L2_B.exit)} et on annonce ${colorList(L2_B.colors)}. Un tir qui revient à son point de départ a toujours heurté une face pleine.`,
      },
    ],
  },
  {
    id: 'miroirs',
    title: 'Les miroirs',
    recap: 'La diagonale d’un triangle dévie le laser de 90°.',
    placements: L3_PLACEMENTS,
    reveal: true,
    presets: [],
    steps: [
      {
        id: 'miroirs-devie',
        kind: 'shoot',
        title: 'Une demi-case en diagonale',
        text: `Un triangle (une demi-case en diagonale) est un miroir : le laser tourne à 90°. Tire depuis « ${edgeLabel(L3_A.edge)} » : il va rebondir sur le triangle rouge.`,
        expect: L3_A,
        after: `Le laser a tourné : ${route(L3_A)}. Le miroir est annoncé aussi (${colorList(L3_A.colors)}). Attention : sur les deux côtés pleins du triangle (ceux de l’angle droit), le laser repart en arrière, comme sur une pièce pleine.`,
      },
      {
        id: 'miroirs-defi',
        kind: 'aim',
        title: 'Mini-défi',
        text: `Fais ressortir le laser en « ${edgeLabel(L3_B.exit)} ». De quel bord faut-il tirer ? Aide-toi du triangle orange. Tu peux essayer autant de fois que tu veux.`,
        target: L3_B.exit,
        solution: L3_B,
        after: `Bravo ! Depuis ${edgeLabel(L3_B.edge)}, le laser tourne sur le triangle ${colorName(L3_B.colors[0]).toLowerCase()} et ressort en ${edgeLabel(L3_B.exit)}. Astuce : pars de la sortie voulue et remonte le chemin à l’envers. Les trajets sont réversibles.`,
        hints: [
          'Le triangle orange envoie vers le bas ce qui arrive de la gauche.',
          `Tire depuis « ${edgeLabel(L3_B.edge)} », sur la ligne du triangle orange.`,
        ],
      },
    ],
  },
  {
    id: 'carnet',
    title: 'Prendre des notes',
    recap: 'Le carnet garde tes marques (croix, vide, doute) et tes formes supposées.',
    placements: L2_PLACEMENTS,
    reveal: false,
    presets: [L2_A.edge],
    steps: [
      {
        id: 'carnet-marques',
        kind: 'mark',
        title: 'Les marques',
        text: 'Le carnet sert à ne rien oublier. Ton tir depuis 5 gauche est revenu avec du bleu : le laser a traversé A5, B5 et C5, puis heurté D5. Pose une marque de chaque sorte : un rond (vide) sur A5, B5 ou C5, une croix sur D5, un « ? » où tu veux.',
        after: 'Croix, vide et doute : à toi de choisir ton code, c’est ton carnet. Seul toi le vois. La gomme efface une case.',
      },
      {
        id: 'carnet-formes',
        kind: 'guess',
        title: 'Les formes supposées',
        pieceId: P.barreBleue,
        text: 'Avec l’outil Formes, tu poses la forme d’une pièce que tu soupçonnes. Prends la barre bleue dans le bac (glisse-la, ou touche-la puis une case) et pose-la sur la ligne 5, à partir de D5.',
        after: 'La forme supposée apparaît en pointillé. Tu peux la déplacer, la pivoter ou la retirer. Rien n’est annoncé à l’adversaire : c’est un brouillon. Pour l’annoncer, il faut la déclarer.',
      },
    ],
  },
  {
    id: 'declarer',
    title: 'Déclarer une pièce',
    recap: 'Déclarer une pièce juste la coule. Une fausse déclaration fait perdre ton tour.',
    placements: L5_PLACEMENTS,
    reveal: false,
    presets: L5_PRESETS.map((p) => p.edge),
    steps: [
      {
        id: 'declarer-juste',
        kind: 'claim',
        title: 'Une déclaration juste',
        pieceId: P.carreOrange,
        answer: L5_ANSWER,
        text: `Deux tirs sont revenus avec ${colorName('orange')} : ${edgeLabel(L5_PRESETS[0].edge)} et ${edgeLabel(L5_PRESETS[1].edge)}. La pièce est à leur croisement : ${cellLabel({ r: L5_ANSWER.r, c: L5_ANSWER.c })}. Au lieu de tirer, tu peux déclarer une pièce : sa forme et ses cases. Pose le carré orange sur cette case, puis touche « Déclarer ».`,
        hint: `Croise la ligne ${L5_ANSWER.r + 1} et la colonne ${COL_LABELS[L5_ANSWER.c]}.`,
        after: `Juste ! La pièce est coulée : elle disparaît du jeu. ${claimRuleSentence()}`,
      },
      {
        id: 'declarer-fausse',
        kind: 'claim',
        title: 'Une déclaration fausse',
        pieceId: P.barreVerte,
        answer: L5_PLACEMENTS[1],
        wrong: true,
        text: 'Pour voir ce qui arrive en cas d’erreur, déclare la barre verte à un endroit où tu es sûr qu’elle n’est pas (par exemple en bas à gauche), puis touche « Déclarer ».',
        hint: 'Pose la barre verte sur la grille avant de la déclarer.',
        after: 'Raté. Ici, tu ne perds rien. En vraie partie, tu perdrais ton tour et tout le monde verrait ton essai. Déclare seulement quand tu es sûr.',
      },
    ],
  },
  {
    id: 'sorts',
    title: 'Les sorts',
    recap: 'Un sort remplace ton tir : il donne une information ou change la partie.',
    placements: L6_PLACEMENTS,
    reveal: false,
    presets: [],
    steps: [
      {
        id: 'sorts-quoi',
        kind: 'read',
        title: 'Qu’est-ce qu’un sort ?',
        text: 'Quand les sorts sont activés (Réglages, onglet Sorts), tu en reçois en jouant et tu les gardes dans ta réserve. À ton tour, tu peux lancer un sort au lieu de tirer : voir une case, compter les pièces d’une ligne, rejouer… Un sort remplace ton tir du tour.',
      },
      {
        id: 'sorts-reveal',
        kind: 'spell',
        spell: 'reveal',
        title: 'Lance Révélation',
        suggest: { r: 3, c: 5 },
        expect: { occupied: true, color: 'vert' },
        text: `${spellDef('reveal')?.name ?? 'Révélation'} dévoile une case de la grille adverse : vide ou occupée, avec la couleur. Touche une case (essaie ${cellLabel({ r: 3, c: 5 })}), puis lance le sort.`,
        after: 'Le sort a pris ton tour : pas de tir cette fois. Seuls toi et ta cible voient le détail du résultat.',
      },
    ],
  },
  {
    id: 'partie',
    title: 'Mini-partie',
    recap: 'Tirer, noter, déduire, déclarer : c’est tout le jeu.',
    placements: L7_PLACEMENTS,
    reveal: false,
    presets: [],
    steps: [
      {
        id: 'partie-jeu',
        kind: 'play',
        title: 'À toi de jouer',
        goals: [P.barreJaune, P.lMauve],
        text: 'Deux pièces sont cachées : une barre jaune et un L mauve. Tire, note, déduis, puis déclare-les. Essaie d’y arriver en peu de coups.',
      },
    ],
  },
];

export const FLAT_STEPS = LESSONS.flatMap((lesson, li) => lesson.steps.map((step, si) => ({ lesson, li, step, si })));

// ---------- actions ----------

export function emptyLab(): LabState {
  return { shots: [], marks: {}, guesses: [], sunk: [], claims: 0, badClaims: 0, reveal: null };
}

/** Grille de la leçon avec les pièces coulées retirées (règle sunkPiecesAreRemoved). */
export function lessonGrid(lesson: Lesson, lab: LabState): Grid {
  return buildGrid(lesson.placements, TUTORIAL_CATALOG, RULES.sunkPiecesAreRemoved ? new Set(lab.sunk) : new Set());
}

/** Un tir : le vrai moteur, avec les couleurs annoncées comme dans une partie. */
export function fire(lesson: Lesson, lab: LabState, edge: Edge): { lab: LabState; shot: ShotRecord } {
  const res = traceLaser(lessonGrid(lesson, lab), edge);
  const colors = res.hits.map((id) => pieceColor(id)).filter((c) => !!c);
  const shot: ShotRecord = { edge, exit: res.exit, colors, contacts: res.events.map((ev) => ev.kind), path: res.path };
  return { lab: { ...lab, shots: [...lab.shots, shot] }, shot };
}

/** État de départ d'une leçon : ses tirs déjà joués sont dans le carnet. */
export function initialLab(lesson: Lesson): LabState {
  let lab = emptyLab();
  for (const edge of lesson.presets) lab = fire(lesson, lab, edge).lab;
  return lab;
}

export function applyMark(lab: LabState, cell: Cell, tool: Mark | 'erase'): LabState {
  const marks = { ...lab.marks };
  const k = cellKey(cell);
  if (tool === 'erase' || marks[k] === tool) delete marks[k];
  else marks[k] = tool;
  const guesses = tool === 'erase' ? lab.guesses.filter((g) => !placementParts(g, TUTORIAL_CATALOG).some((p) => cellKey(p) === k)) : lab.guesses;
  return { ...lab, marks, guesses };
}

/** Déclaration d'une forme supposée, vérifiée par le vrai moteur (checkClaim). */
export function claimGuess(lesson: Lesson, lab: LabState, guess: Placement): { lab: LabState; ok: boolean; pieceId?: string } {
  const def = pieceDef(guess.pieceId, TUTORIAL_CATALOG);
  if (!def) return { lab, ok: false };
  const check = checkClaim(lesson.placements, new Set(lab.sunk), { color: def.color, shape: def.shape, cells: placementParts(guess, TUTORIAL_CATALOG) }, TUTORIAL_CATALOG);
  if (check.ok && check.pieceId) {
    return {
      ok: true,
      pieceId: check.pieceId,
      lab: { ...lab, sunk: [...lab.sunk, check.pieceId], claims: lab.claims + 1, guesses: lab.guesses.filter((g) => g.pieceId !== guess.pieceId) },
    };
  }
  return { ok: false, lab: { ...lab, claims: lab.claims + 1, badClaims: lab.badClaims + 1 } };
}

/** Sort Révélation : la case est-elle occupée, et de quelle couleur ? */
export function castReveal(lesson: Lesson, lab: LabState, cell: Cell): { lab: LabState; reveal: RevealRecord } {
  const grid = lessonGrid(lesson, lab);
  const color = cellColor(grid, TUTORIAL_CATALOG, cell);
  const reveal: RevealRecord = { cell, occupied: occupiedCells(grid, [cell]).length > 0, color };
  return { lab: { ...lab, reveal }, reveal };
}

/** Radar (non utilisé par une étape, gardé pour les tests de cohérence avec le moteur). */
export function radarCount(lesson: Lesson, lab: LabState, axis: 'row' | 'col', index: number): number {
  return occupiedCells(lessonGrid(lesson, lab), lineCells(axis, index, TUTORIAL_GRID_SIZE)).length;
}

// ---------- validation d'une étape ----------

export function stepDone(step: Step, lab: LabState): boolean {
  switch (step.kind) {
    case 'read':
      return true;
    case 'shoot':
      return lab.shots.some((s) => sameEdge(s.edge, step.expect.edge));
    case 'aim':
      return lab.shots.some((s) => sameEdge(s.exit, step.target));
    case 'mark': {
      const kinds = new Set(Object.values(lab.marks));
      return kinds.has('x') && kinds.has('o') && kinds.has('?');
    }
    case 'guess':
      return lab.guesses.some((g) => g.pieceId === step.pieceId);
    case 'claim':
      return step.wrong ? lab.badClaims > 0 || lab.sunk.includes(step.pieceId) : lab.sunk.includes(step.pieceId);
    case 'spell':
      return lab.reveal !== null;
    case 'play':
      return step.goals.every((id) => lab.sunk.includes(id));
  }
}

// ---------- textes de retour ----------

const COLORS_NONE = 'rien touché';

export function shotSummary(shot: ShotRecord): string {
  const back = sameEdge(shot.edge, shot.exit);
  const colors = shot.colors.length ? colorList(shot.colors) : COLORS_NONE;
  return back ? `${edgeLabel(shot.edge)} : revient au départ · ${colors}` : `${edgeLabel(shot.edge)} → ${edgeLabel(shot.exit)} · ${colors}`;
}

export function revealSummary(r: RevealRecord): string {
  return r.occupied ? `Case ${cellLabel(r.cell)} : occupée (${colorName(r.color ?? '')}).` : `Case ${cellLabel(r.cell)} : vide.`;
}

/** Message après un tir raté lors du défi. `misses` = nombre d'essais ratés dans cette étape. */
export function aimHint(step: Extract<Step, { kind: 'aim' }>, shot: ShotRecord, misses: number): string {
  const base = `Ce tir ressort en ${edgeLabel(shot.exit)}, pas en ${edgeLabel(step.target)}.`;
  const hint = step.hints[Math.min(Math.max(misses - 1, 0), step.hints.length - 1)];
  return `${base} Essaie encore. Indice : ${hint}`;
}

export function claimFailText(step: Extract<Step, { kind: 'claim' }>): string {
  return step.wrong ? '' : 'Raté : ce n’est pas la bonne pièce ou le bon endroit. En vraie partie, tu perdrais ton tour. Ici, tu peux réessayer.';
}

/** Nombre de coups de la mini-partie : chaque tir et chaque déclaration prend un tour. */
export function moveCount(lab: LabState): number {
  return lab.shots.length + lab.claims;
}

export const RATING_GREAT = 10;
export const RATING_GOOD = 16;

export function finalRating(moves: number): string {
  if (moves <= RATING_GREAT) return 'Excellent : tu joues déjà comme un pro.';
  if (moves <= RATING_GOOD) return 'Bien joué ! Avec un peu d’entraînement, tu feras encore moins de coups.';
  return 'Réussi ! Pour aller plus vite, croise tes tirs : une ligne et une colonne donnent une case.';
}

// ---------- progression (enregistrée sur ce téléphone) ----------

export const TUTORIAL_KEY = 'bb.tutorial.v1';

export interface TutorialProgress {
  v: 1;
  /** Leçon en cours (index dans LESSONS). */
  lesson: number;
  /** Le joueur a ouvert le tutoriel au moins une fois. */
  started: boolean;
  /** Le tutoriel est terminé. */
  done: boolean;
  /** Le joueur a écarté la proposition de l'accueil (ou passé le tutoriel). */
  dismissed: boolean;
}

export function defaultProgress(): TutorialProgress {
  return { v: 1, lesson: 0, started: false, done: false, dismissed: false };
}

export function loadProgress(store: KeyValueStore): TutorialProgress | null {
  try {
    const raw = store.getItem(TUTORIAL_KEY);
    if (!raw) return null;
    const x = JSON.parse(raw) as Partial<TutorialProgress> | null;
    if (!x || typeof x !== 'object' || x.v !== 1) return null;
    const lesson = Number.isInteger(x.lesson) ? Math.min(Math.max(x.lesson as number, 0), LESSONS.length - 1) : 0;
    return { v: 1, lesson, started: x.started === true, done: x.done === true, dismissed: x.dismissed === true };
  } catch {
    return null;
  }
}

export function saveProgress(store: KeyValueStore, p: TutorialProgress): void {
  try {
    store.setItem(TUTORIAL_KEY, JSON.stringify(p));
  } catch {
    /* stockage indisponible : on continue sans sauvegarde */
  }
}

/** Propose discrètement le tutoriel au tout premier lancement : jamais ouvert, jamais écarté, aucune partie. */
export function shouldOfferTutorial(progress: TutorialProgress | null, hasSavedGame: boolean): boolean {
  return progress === null && !hasSavedGame;
}

/** Texte du bouton de l'accueil. */
export function homeLabel(progress: TutorialProgress | null): { title: string; sub: string } {
  if (progress?.done) return { title: 'Tutoriel terminé ✓', sub: 'Touche pour le refaire' };
  if (progress?.started) return { title: 'Tutoriel', sub: `Reprendre : leçon ${progress.lesson + 1} sur ${LESSONS.length}` };
  return { title: 'Tutoriel', sub: `${LESSONS.length} leçons courtes pour apprendre en jouant` };
}
