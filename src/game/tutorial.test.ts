import { describe, expect, it } from 'vitest';
import { COLOR_IDS } from '../config/pieces';
import { RULES } from '../config/rules';
import { DEFAULT_GRID_SIZE, catalogFits, cellColor, edgeLabel, lineCells, occupiedCells, pieceSetErrors, placementParts, sameEdge, spellDef, traceLaser, validatePlacement, type Edge, type Placement } from '../engine';
import {
  FLAT_STEPS,
  L5_PRESETS,
  L7_REFERENCE,
  LESSONS,
  P,
  RATING_GOOD,
  TUTORIAL_CATALOG,
  TUTORIAL_KEY,
  TUTORIAL_SET,
  aimHint,
  applyMark,
  castReveal,
  claimGuess,
  claimRuleSentence,
  defaultProgress,
  emptyLab,
  finalRating,
  fire,
  homeLabel,
  initialLab,
  lessonGrid,
  loadProgress,
  moveCount,
  radarCount,
  saveProgress,
  shotSummary,
  shouldOfferTutorial,
  stepDone,
  type Lesson,
  type ShotExpect,
  type Step,
} from './tutorial';

const lesson = (id: string): Lesson => LESSONS.find((l) => l.id === id)!;
const stepOf = <K extends Step['kind']>(l: Lesson, kind: K): Extract<Step, { kind: K }>[] => l.steps.filter((s) => s.kind === kind) as Extract<Step, { kind: K }>[];

/** Le tir se comporte exactement comme l'étape l'annonce. */
function expectShot(l: Lesson, x: ShotExpect) {
  const res = traceLaser(lessonGrid(l, initialLab(l)), x.edge);
  expect(edgeLabel(res.exit), `${edgeLabel(x.edge)} devrait ressortir en ${edgeLabel(x.exit)}`).toBe(edgeLabel(x.exit));
  const colors = res.hits.map((id) => TUTORIAL_CATALOG.pieces.find((p) => p.id === id)!.color);
  expect(colors).toEqual(x.colors);
  return res;
}

describe('tutoriel : jeu de pièces et grilles', () => {
  it('le jeu du tutoriel est un vrai jeu valide, tiré du Classique', () => {
    expect(pieceSetErrors(TUTORIAL_SET, COLOR_IDS, catalogFits)).toEqual([]);
    for (const id of Object.values(P)) expect(TUTORIAL_CATALOG.pieces.some((p) => p.id === id)).toBe(true);
  });

  it('chaque leçon a une grille valide (pièces connues, dans la grille, sans chevauchement)', () => {
    for (const l of LESSONS) {
      expect(validatePlacement(l.placements, TUTORIAL_CATALOG), l.id).toEqual([]);
    }
  });

  it('les ids d’étapes sont uniques et chaque leçon a au moins une étape', () => {
    const ids = FLAT_STEPS.map((f) => f.step.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const l of LESSONS) expect(l.steps.length).toBeGreaterThan(0);
    expect(LESSONS).toHaveLength(7);
  });

  it('les tirs déjà joués des leçons 4 et 5 sont cohérents avec le moteur', () => {
    expect(initialLab(lesson('carnet')).shots.map((s) => s.colors)).toEqual([['bleu']]);
    const l5 = lesson('declarer');
    const lab = initialLab(l5);
    expect(lab.shots).toHaveLength(L5_PRESETS.length);
    L5_PRESETS.forEach((x, i) => {
      expect(sameEdge(lab.shots[i].edge, x.edge)).toBe(true);
      expect(sameEdge(lab.shots[i].exit, x.exit)).toBe(true);
      expect(lab.shots[i].colors).toEqual(x.colors);
    });
  });
});

describe('leçon 1 : le laser', () => {
  const l = lesson('laser');
  it('sur une grille vide, le laser ressort en face sans rien toucher', () => {
    for (const step of stepOf(l, 'shoot')) {
      const res = expectShot(l, step.expect);
      expect(res.hits).toEqual([]);
      expect(res.events).toEqual([]);
      // en face : même numéro de colonne ou de ligne, côté opposé
      expect(step.expect.exit.index).toBe(step.expect.edge.index);
      expect(step.expect.exit.side).not.toBe(step.expect.edge.side);
    }
  });

  it('le tir demandé valide l’étape, un autre tir non', () => {
    const [first] = stepOf(l, 'shoot');
    expect(stepDone(first, emptyLab())).toBe(false);
    const other = fire(l, emptyLab(), { side: 'top', index: 5 }).lab;
    expect(stepDone(first, other)).toBe(false);
    expect(stepDone(first, fire(l, emptyLab(), first.expect.edge).lab)).toBe(true);
  });
});

describe('leçon 2 : toucher une pièce pleine', () => {
  const l = lesson('pleine');
  it('le laser revient à son bord d’entrée et annonce la couleur', () => {
    for (const step of stepOf(l, 'shoot')) {
      const res = expectShot(l, step.expect);
      expect(sameEdge(res.exit, step.expect.edge)).toBe(true);
      expect(res.events.every((ev) => ev.kind === 'face')).toBe(true);
      expect(res.hits).toHaveLength(1);
    }
  });

  it('le texte de retour cite la couleur et le bord de sortie', () => {
    const step = stepOf(l, 'shoot')[0];
    expect(step.after).toContain('Bleu');
    expect(step.after).toContain(edgeLabel(step.expect.exit));
    const { shot } = fire(l, emptyLab(), step.expect.edge);
    expect(shotSummary(shot)).toBe('5 gauche : revient au départ · Bleu');
  });
});

describe('leçon 3 : les miroirs', () => {
  const l = lesson('miroirs');
  const [demo, defi] = [stepOf(l, 'shoot')[0], stepOf(l, 'aim')[0]];

  it('le tir de démonstration est dévié à 90° par un miroir', () => {
    const res = expectShot(l, demo.expect);
    expect(res.events.map((ev) => ev.kind)).toEqual(['miroir']);
    expect(res.exit.side).not.toBe(demo.expect.edge.side);
    expect(res.exit.side).not.toBe('top'); // pas demi-tour
    // le texte annonce la couleur du miroir : vrai tant que la règle est active
    expect(RULES.announceDeflections).toBe(true);
  });

  it('le défi a une solution : le tir annoncé ressort à la cible, en passant par un miroir', () => {
    const res = expectShot(l, defi.solution);
    expect(sameEdge(res.exit, defi.target)).toBe(true);
    expect(res.events.some((ev) => ev.kind === 'miroir')).toBe(true);
  });

  it('la solution est unique : seul son bord fait ressortir le laser à la cible', () => {
    const grid = lessonGrid(l, emptyLab());
    const sides = ['top', 'bottom', 'left', 'right'] as const;
    const winners: Edge[] = [];
    for (const side of sides) for (let index = 0; index < 10; index++) if (sameEdge(traceLaser(grid, { side, index }).exit, defi.target)) winners.push({ side, index });
    expect(winners).toEqual([defi.solution.edge]);
    // trajets réversibles : tracer depuis la cible donne la solution
    expect(sameEdge(traceLaser(grid, defi.target).exit, defi.solution.edge)).toBe(true);
  });

  it('l’étape ne se valide que par un tir qui ressort à la cible, et les indices sont utiles', () => {
    const wrong = fire(l, emptyLab(), { side: 'top', index: 0 });
    expect(stepDone(defi, wrong.lab)).toBe(false);
    expect(aimHint(defi, wrong.shot, 1)).toContain('Indice');
    expect(aimHint(defi, wrong.shot, 9)).toContain(edgeLabel(defi.solution.edge));
    expect(stepDone(defi, fire(l, emptyLab(), defi.solution.edge).lab)).toBe(true);
  });
});

describe('leçon 4 : prendre des notes', () => {
  const l = lesson('carnet');
  it('l’étape des marques demande croix, vide et doute', () => {
    const [marks] = stepOf(l, 'mark');
    let lab = initialLab(l);
    expect(stepDone(marks, lab)).toBe(false);
    lab = applyMark(lab, { r: 4, c: 0 }, 'o');
    lab = applyMark(lab, { r: 4, c: 3 }, 'x');
    expect(stepDone(marks, lab)).toBe(false);
    lab = applyMark(lab, { r: 0, c: 0 }, '?');
    expect(stepDone(marks, lab)).toBe(true);
    // toucher deux fois la même marque l'enlève, la gomme aussi
    expect(Object.keys(applyMark(lab, { r: 0, c: 0 }, '?').marks)).toHaveLength(2);
    expect(Object.keys(applyMark(lab, { r: 0, c: 0 }, 'erase').marks)).toHaveLength(2);
  });

  it('le texte est exact : A5 à C5 vides, D5 touchée par le tir 5 gauche', () => {
    const grid = lessonGrid(l, emptyLab());
    for (const c of [0, 1, 2]) expect(grid[4][c]).toBeNull();
    expect(cellColor(grid, TUTORIAL_CATALOG, { r: 4, c: 3 })).toBe('bleu');
    expect(initialLab(l).shots[0].colors).toEqual(['bleu']);
  });

  it('poser la barre bleue valide l’étape des formes', () => {
    const [guess] = stepOf(l, 'guess');
    const lab = { ...initialLab(l), guesses: [{ pieceId: guess.pieceId, r: 4, c: 3, rot: 0 as const }] };
    expect(stepDone(guess, lab)).toBe(true);
    expect(stepDone(guess, initialLab(l))).toBe(false);
  });
});

describe('leçon 5 : déclarer une pièce', () => {
  const l = lesson('declarer');
  const [juste, fausse] = stepOf(l, 'claim');

  it('les deux tirs annoncés se croisent bien sur la case de la bonne réponse', () => {
    const grid = lessonGrid(l, emptyLab());
    const cell = { r: juste.answer.r, c: juste.answer.c };
    expect(cellColor(grid, TUTORIAL_CATALOG, cell)).toBe('orange');
    const [a, b] = L5_PRESETS.map((x) => traceLaser(grid, x.edge));
    expect(a.exit).toEqual(L5_PRESETS[0].exit);
    expect(b.exit).toEqual(L5_PRESETS[1].exit);
    expect(a.events[0]).toMatchObject({ r: cell.r });
    expect(b.events[0]).toMatchObject({ c: cell.c });
  });

  it('la bonne déclaration coule la pièce et valide l’étape', () => {
    const res = claimGuess(l, initialLab(l), juste.answer);
    expect(res.ok).toBe(true);
    expect(res.pieceId).toBe(juste.pieceId);
    expect(res.lab.sunk).toEqual([juste.pieceId]);
    expect(stepDone(juste, res.lab)).toBe(true);
  });

  it('la même déclaration décalée d’une case est refusée', () => {
    for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const res = claimGuess(l, initialLab(l), { ...juste.answer, r: juste.answer.r + dr, c: juste.answer.c + dc });
      expect(res.ok).toBe(false);
      expect(res.lab.sunk).toEqual([]);
      expect(res.lab.badClaims).toBe(1);
      expect(stepDone(juste, res.lab)).toBe(false);
    }
  });

  it('une pièce coulée est retirée de la grille : le laser passe à travers', () => {
    const lab = claimGuess(l, initialLab(l), juste.answer).lab;
    const res = fire(l, lab, L5_PRESETS[0].edge).shot;
    expect(RULES.sunkPiecesAreRemoved).toBe(true);
    expect(res.colors).toEqual([]);
    expect(sameEdge(res.exit, { side: 'right', index: 6 })).toBe(true);
  });

  it('la fausse déclaration (étape 2) se valide par une erreur', () => {
    expect(fausse.wrong).toBe(true);
    const bad = claimGuess(l, initialLab(l), { pieceId: fausse.pieceId, r: 9, c: 0, rot: 0 });
    expect(bad.ok).toBe(false);
    expect(stepDone(fausse, bad.lab)).toBe(true);
    expect(stepDone(fausse, initialLab(l))).toBe(false);
  });

  it('le texte sur le tour suit src/config/rules.ts', () => {
    expect(claimRuleSentence()).toContain(RULES.correctClaimPassesTurn ? 'le tour passe à l’adversaire' : 'tu rejoues');
    expect(claimRuleSentence()).toContain('tu perds ton tour');
  });
});

describe('leçon 6 : les sorts', () => {
  const l = lesson('sorts');
  const [spell] = stepOf(l, 'spell');

  it('Révélation existe, vise une case et reste privée (comme le texte le dit)', () => {
    const def = spellDef(spell.spell);
    expect(def?.param).toBe('cell');
    expect(def?.visibility).toBe('private');
    expect(def?.name).toBe('Révélation');
  });

  it('la case conseillée révèle bien ce que l’étape annonce', () => {
    const { reveal, lab } = castReveal(l, emptyLab(), spell.suggest);
    expect(reveal.occupied).toBe(spell.expect.occupied);
    expect(reveal.color).toBe(spell.expect.color);
    expect(stepDone(spell, lab)).toBe(true);
    expect(stepDone(spell, emptyLab())).toBe(false);
  });

  it('une case vide est annoncée vide, et le Radar compte comme le moteur', () => {
    expect(castReveal(l, emptyLab(), { r: 0, c: 0 }).reveal).toEqual({ cell: { r: 0, c: 0 }, occupied: false, color: null });
    const grid = lessonGrid(l, emptyLab());
    expect(radarCount(l, emptyLab(), 'row', 3)).toBe(occupiedCells(grid, lineCells('row', 3, DEFAULT_GRID_SIZE)).length);
    expect(radarCount(l, emptyLab(), 'row', 3)).toBe(2);
  });
});

describe('leçon 7 : mini-partie', () => {
  const l = lesson('partie');
  const [play] = stepOf(l, 'play');

  it('les tirs de référence donnent les résultats annoncés', () => {
    for (const x of L7_REFERENCE) expectShot(l, x);
  });

  it('on peut gagner en 7 tirs et 2 déclarations, avec les bonnes formes', () => {
    let lab = emptyLab();
    for (const x of L7_REFERENCE) lab = fire(l, lab, x.edge).lab;
    const yellow: Placement = l.placements.find((p) => p.pieceId === P.barreJaune)!;
    const purple: Placement = l.placements.find((p) => p.pieceId === P.lMauve)!;
    expect(placementParts(yellow, TUTORIAL_CATALOG).map((c) => `${c.r},${c.c}`)).toEqual(['2,6', '2,7']);
    lab = claimGuess(l, lab, yellow).lab;
    expect(stepDone(play, lab)).toBe(false);
    lab = claimGuess(l, lab, purple).lab;
    expect(stepDone(play, lab)).toBe(true);
    expect(lab.badClaims).toBe(0);
    expect(moveCount(lab)).toBe(L7_REFERENCE.length + 2);
    expect(finalRating(moveCount(lab))).toContain('Excellent');
  });

  it('les notes de la mini-partie ne se confondent pas avec une déclaration fausse', () => {
    const bad = claimGuess(l, emptyLab(), { pieceId: P.barreJaune, r: 2, c: 5, rot: 0 });
    expect(bad.ok).toBe(false);
    expect(bad.lab.sunk).toEqual([]);
    expect(finalRating(RATING_GOOD + 1)).not.toContain('Excellent');
  });
});

describe('progression enregistrée', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('rien d’enregistré : aucune progression, et le tutoriel est proposé au premier lancement', () => {
    const s = memory();
    expect(loadProgress(s)).toBeNull();
    expect(shouldOfferTutorial(loadProgress(s), false)).toBe(true);
    expect(shouldOfferTutorial(loadProgress(s), true)).toBe(false);
  });

  it('on reprend où on s’était arrêté', () => {
    const s = memory();
    saveProgress(s, { ...defaultProgress(), started: true, lesson: 3 });
    expect(loadProgress(s)).toEqual({ v: 1, lesson: 3, started: true, done: false, dismissed: false });
    expect(shouldOfferTutorial(loadProgress(s), false)).toBe(false);
    expect(homeLabel(loadProgress(s)).sub).toContain('leçon 4 sur 7');
  });

  it('terminé : l’accueil affiche « Tutoriel terminé ✓ »', () => {
    const s = memory();
    saveProgress(s, { ...defaultProgress(), started: true, done: true });
    expect(homeLabel(loadProgress(s)).title).toBe('Tutoriel terminé ✓');
  });

  it('écarter la proposition ne la fait pas revenir', () => {
    const s = memory();
    saveProgress(s, { ...defaultProgress(), dismissed: true });
    expect(shouldOfferTutorial(loadProgress(s), false)).toBe(false);
    expect(homeLabel(loadProgress(s)).title).toBe('Tutoriel');
  });

  it('une valeur abîmée, d’une autre version ou hors limites est ignorée ou ramenée dans les bornes', () => {
    const s = memory();
    s.setItem(TUTORIAL_KEY, '{pas du json');
    expect(loadProgress(s)).toBeNull();
    s.setItem(TUTORIAL_KEY, JSON.stringify({ v: 2, lesson: 1 }));
    expect(loadProgress(s)).toBeNull();
    s.setItem(TUTORIAL_KEY, JSON.stringify({ v: 1, lesson: 99, started: true }));
    expect(loadProgress(s)?.lesson).toBe(LESSONS.length - 1);
    s.setItem(TUTORIAL_KEY, JSON.stringify({ v: 1, lesson: -4 }));
    expect(loadProgress(s)?.lesson).toBe(0);
    s.setItem(TUTORIAL_KEY, 'null');
    expect(loadProgress(s)).toBeNull();
  });

  it('un stockage qui échoue ne fait pas planter', () => {
    const broken = { getItem: () => { throw new Error('bloqué'); }, setItem: () => { throw new Error('plein'); }, removeItem: () => undefined };
    expect(loadProgress(broken)).toBeNull();
    expect(() => saveProgress(broken, defaultProgress())).not.toThrow();
  });
});
