/**
 * Corrections de la relecture des succès : niveaux atteints par le puzzle seul, sorts secrets, tours passés,
 * lasers, pièces perdues, nombre de pièces, version des résumés, agrégat tolérant, carrière trop grosse,
 * puzzle dans l'export, XP du puzzle linéaire, « le jour même », style personnalisé du DOM.
 */
import { describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { SPELL_IDS, catalogOf, randomPlacement, seededRandom } from '../engine';
import { ACHIEVEMENTS, checkAchievements, evaluate, gatherFacts, levelReachedAt, type Facts, type PuzzleDay } from './achievements';
import {
  CAREER_KEY, MAX_CAREER, MAX_CAREER_CHARS, SUMMARY_VERSION, cleanArchive, cleanSummary, emptyArchive, gameTallies, loadCareer, mergeCareer, saveCareer, summarizeGame, syncCareerFull, resetCareerMemo,
  type GameSummary,
} from './career';
import { addGame, type HistGame } from './history';
import { applyImport, buildExport, exportToJson, parseProfileImport } from './profile';
import { countsForDay, shiftDay } from './puzzle';
import { GENERATOR_VERSION } from './puzzle';
import { PUZZLE_KEY, cleanPuzzleExport, loadPuzzleSave, puzzleResults, savePuzzleDay } from './puzzleStore';
import type { KeyValueStore } from './session';
import { gameXp, levelFromXp, puzzleDayXp, puzzleXp, puzzleXpByDay, totalXp, xpForLevel, type PuzzleXpDay } from './xp';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

let seq = 0;
const DAY = 86_400_000;
const T0 = new Date(2024, 0, 2, 12).getTime();
function sum(over: Partial<GameSummary> = {}): GameSummary {
  seq++;
  return { id: `c${seq}`, t: T0 + seq * DAY, ctx: 'online', n: 2, pc: 8, gm: 'standard', won: true, rank: 1, ok: 2, bad: 0, shots: 40, spells: 0, sunk: ['Carré'], armored: 0, ghost: 0, left: 3, foes: [{ name: 'Zoé', rank: 2 }], ...over };
}
const F = (games: GameSummary[], extra: Partial<Facts> = {}): Facts => ({ games, puzzle: [], tutorialDone: false, ...extra });
const puzzleDays = (n: number, start = '2026-01-01', wrong = 0): PuzzleDay[] => Array.from({ length: n }, (_, i) => ({ date: shiftDay(start, i), counted: true, wrong }));
const state = (f: Facts, id: string) => evaluate(f, {}, 777).find((s) => s.def.id === id)!;

// ---------- 1. niveaux atteints par le puzzle ----------

describe('niveaux : XP des parties ET du puzzle', () => {
  it('0 partie + beaucoup de puzzles : pas de plantage, niveau débloqué à la date du jour qui franchit le seuil', () => {
    const f = F([], { puzzle: puzzleDays(40) });
    expect(levelFromXp(totalXp(f.games, f.archive, f.puzzle))).toBeGreaterThanOrEqual(10);
    const s = state(f, 'level-10');
    expect(s.unlocked).toBe(true);
    // à la main : premier jour où le cumul atteint 1620
    let acc = 0;
    let expected = '';
    for (const d of puzzleXpByDay(f.puzzle)) {
      acc += d.xp;
      if (acc >= xpForLevel(10)) {
        expected = d.date;
        break;
      }
    }
    expect(s.at).toBe(new Date(`${expected}T12:00:00`).getTime());
    expect(() => evaluate(f, {}, 1)).not.toThrow();
  });

  it('le puzzle franchit le seuil APRÈS des parties : la date est celle du jour de puzzle, pas celle d’une partie', () => {
    const games = Array.from({ length: 20 }, () => sum()); // 20 × 44 XP, en 2024
    const f = F(games, { puzzle: puzzleDays(40) }); // puzzle en 2026
    const gamesXp = totalXp(games);
    expect(gamesXp).toBeLessThan(xpForLevel(10));
    const s = state(f, 'level-10');
    expect(s.unlocked).toBe(true);
    expect(s.at).toBeGreaterThan(games[games.length - 1].t);
    let acc = gamesXp;
    let expected = 0;
    for (const d of puzzleXpByDay(f.puzzle)) {
      acc += d.xp;
      if (acc >= xpForLevel(10)) {
        expected = new Date(`${d.date}T12:00:00`).getTime();
        break;
      }
    }
    expect(s.at).toBe(expected);
    // le niveau 20 n'est pas atteint
    expect(state(f, 'level-20').unlocked).toBe(false);
  });

  it('les parties seules gardent la date de la partie qui franchit le seuil ; l’agrégat compte à sa dernière date', () => {
    const games = Array.from({ length: 60 }, () => sum());
    let acc = 0;
    let k = 0;
    while (acc < xpForLevel(10)) acc += gameXp(games[k++]);
    expect(state(F(games), 'level-10').at).toBe(games[k - 1].t);
    const archive = { ...emptyArchive(), games: 100, xp: 2000, t: T0 - 5 * DAY };
    expect(levelReachedAt(F([], { archive }), 10)).toBe(archive.t);
  });

  it('level-10 et level-20 sont silencieux à la mise à jour (since: 2)', () => {
    expect(ACHIEVEMENTS.find((a) => a.id === 'level-10')!.since).toBe(2);
    expect(ACHIEVEMENTS.find((a) => a.id === 'level-20')!.since).toBe(2);
    const store = memoryStore();
    // mémoire d'avant la mise à jour : amorcée, génération 1 ; le niveau 10 est déjà atteint grâce au puzzle
    store.data.set('bb.ach', JSON.stringify({ v: 1, unlocked: {}, announced: [], seeded: true }));
    const r = checkAchievements(store, F([], { puzzle: puzzleDays(40) }), 1000);
    expect(r.newly.map((s) => s.def.id)).not.toContain('level-10');
    expect(r.states.find((s) => s.def.id === 'level-10')!.unlocked).toBe(true);
  });

  it('gatherFacts + checkAchievements : un téléphone avec seulement des puzzles ne plante pas', () => {
    const store = memoryStore();
    for (let i = 0; i < 40; i++) {
      const date = shiftDay('2026-01-01', i);
      savePuzzleDay(store, date, { gen: GENERATOR_VERSION, counted: true, result: { shots: 6, wrong: 0, score: 6, ms: 1000, pieces: 4 } }, '2026-03-01');
    }
    expect(() => checkAchievements(store, gatherFacts(store), 5)).not.toThrow();
  });
});

// ---------- XP du puzzle ----------

describe('XP du puzzle : linéaire et identique', () => {
  const day = (i: number, over: Partial<PuzzleXpDay> = {}): PuzzleXpDay => ({ date: shiftDay('2020-01-01', i), counted: true, wrong: i % 3, score: 5 + (i % 11), pieces: 4, ...over });
  const reference = (days: PuzzleXpDay[]) => {
    const seen = new Set<string>();
    let x = 0;
    for (const d of days) {
      if (seen.has(d.date)) continue;
      seen.add(d.date);
      x += puzzleDayXp(days, d.date)?.total ?? 0;
    }
    return x;
  };
  it('même résultat que le calcul jour par jour, séries longues, trous, doublons et jours passés compris', () => {
    const days = [...Array.from({ length: 120 }, (_, i) => day(i)), day(130), day(131, { counted: false }), day(5), day(140, { counted: false }), day(140)];
    expect(puzzleXp(days)).toBe(reference(days));
  });
  it('4 000 jours en un clin d’œil', () => {
    const days = Array.from({ length: 4000 }, (_, i) => day(i));
    const t = Date.now();
    puzzleXp(days);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

// ---------- 2, 3, 5. résumé d'une partie ----------

describe('summarizeGame : sorts secrets, tours passés, lasers, pièces perdues', () => {
  const cat = catalogOf(CLASSIC_SET);
  const placement = randomPlacement(cat, { random: seededRandom(3) });
  const piece = cat.pieces[0];
  const claim = (n: number, by: 0 | 1, ok: boolean, shield = false) => ({
    n, by, target: (1 - by) as 0 | 1, action: { kind: 'claim' as const, claim: { color: piece.color, shape: piece.shape, cells: [{ r: 0, c: 0 }] } }, result: { kind: 'claim' as const, ok, ...(shield ? { shield: true } : {}) },
  });
  const self = (n: number, opt?: string) => ({ n, by: 0 as const, target: 0 as const, action: { kind: 'spell' as const, spell: 'self', ...(opt ? { opt } : {}) }, result: { kind: 'spell' as const, spell: 'self' } });
  const game = (log: unknown[], selfLog: Record<string, string>, over: Partial<HistGame> = {}): HistGame =>
    ({ id: 'h1', t: 5, mode: 'online', me: 0, names: ['Moi', 'Zoé'], first: 0, win: 0, set: 'x', log, views: { '0': { init: placement, snaps: [], rev: [], sec: {}, self: selfLog } }, ...over }) as unknown as HistGame;

  it('un sort secret est lu dans le journal privé : Renvoi, Contre-espionnage, grimoire complet atteignables', () => {
    const log = [self(0), self(2), self(4), self(6)];
    const s = summarizeGame(game(log, { '0': 'reflect', '2': 'counterspy', '4': 'not a spell!' }), CLASSIC_SET)!;
    expect(s.spells).toBe(4); // le sort au nom perdu compte comme sort lancé
    expect(s.sp).toEqual(['reflect', 'counterspy']); // introuvable ou invalide : ignoré
    const f = F([cleanSummary(JSON.parse(JSON.stringify(s)))!]);
    expect(state(f, 'spell-reflect').unlocked).toBe(true);
    expect(state(f, 'spell-counterspy').unlocked).toBe(true);
    // tous les sorts, dont les secrets, via des parties résumées
    const secrets = SPELL_IDS.filter((id) => ['reflect', 'counterspy', 'fog', 'decoy', 'draw', 'relocate', 'pivot', 'camouflage', 'insurance'].includes(id));
    const logAll = secrets.map((_, i) => self(i));
    const selfAll = Object.fromEntries(secrets.map((id, i) => [String(i), id]));
    const open = SPELL_IDS.filter((id) => !secrets.includes(id));
    const s2 = summarizeGame(game(logAll, selfAll), CLASSIC_SET)!;
    expect(s2.sp).toEqual(secrets);
    const f2 = F([s2, { ...s2, id: 'other', sp: open.slice(0, 60) }]);
    expect(state(f2, 'spellset-all').unlocked).toBe(open.length + secrets.length >= SPELL_IDS.length);
  });

  it('un tour passé (sort secret avec effet pass, ou action pass) n’est pas un sort', () => {
    const log = [self(0, 'pass'), { n: 1, by: 0, target: 0, action: { kind: 'pass' }, result: { kind: 'pass' } }, self(2)];
    const s = summarizeGame(game(log, { '2': 'fog' }), CLASSIC_SET)!;
    expect(s.spells).toBe(1);
    expect(s.sp).toEqual(['fog']);
    expect(s.tn).toBe(3); // les tours restent comptés
    const none = summarizeGame(game([self(0, 'pass'), self(1, 'pass')], {}, { win: 0 }), CLASSIC_SET)!;
    expect(none.spells).toBe(0);
    expect(gameTallies(none).nomagic).toBe(1); // Puriste : un tour passé ne casse pas la victoire sans magie
  });

  it('shots compte les lasers (tir = 1, sort à lasers = autant)', () => {
    const shot = (n: number) => ({ n, by: 0, target: 1, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', exit: { side: 'top', index: 0 }, colors: [] } });
    const salvo = { n: 2, by: 0, target: 1, action: { kind: 'spell', spell: 'burst', edges: [{ side: 'top', index: 1 }, { side: 'top', index: 2 }, { side: 'top', index: 3 }] }, result: { kind: 'spell', spell: 'burst' } };
    const s = summarizeGame(game([shot(0), shot(1), salvo], {}), CLASSIC_SET)!;
    expect(s.shots).toBe(5);
    expect(s.spells).toBe(1);
  });

  it('lost : pièces coulées d’après le journal, même ressuscitées ; bouclier brisé non compté ; version et nombre de pièces', () => {
    const log = [claim(0, 1, true), claim(1, 1, true, true), claim(2, 1, false), claim(3, 1, true), claim(4, 0, true)];
    const views = { '0': { init: placement, snaps: [], rev: [{ n: 2, id: cat.pieces[0].id }], sec: {}, self: {} } };
    const s = summarizeGame(game(log, {}, { views } as Partial<HistGame>), CLASSIC_SET)!;
    expect(s.lost).toBe(2);
    expect(s.sv).toBe(SUMMARY_VERSION);
    expect(s.pc).toBe(cat.pieces.length);
    expect(cleanSummary(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(cleanSummary({ ...s, pc: 0 })).toBeNull();
    expect(cleanSummary({ ...s, sv: 'x' })).toBeNull();
    // aucune pièce perdue
    expect(summarizeGame(game([claim(0, 0, true)], {}), CLASSIC_SET)!.lost).toBe(0);
  });
});

// ---------- 5. nombre de pièces et modes ----------

describe('rapidité, sans faute, grilles : jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3', () => {
  const base = { won: true, n: 2, shots: 10, tn: 10, sunk: ['A', 'B', 'C', 'D', 'E', 'F'], lost: 0, gs: 6, ps: 'x' as const, ok: 6, bad: 0 };
  it('un jeu à une pièce ne débloque rien', () => {
    const t = gameTallies(sum({ ...base, pc: 1 }));
    for (const k of ['fs30', 'fs20', 'fs14', 'ft40', 'ft28', 'ft20', 'econ', 'flaw', 'wg6', 'wcustom']) expect(t[k], k).toBeUndefined();
    const bot = gameTallies(sum({ ...base, pc: 4, ctx: 'bot' }));
    expect(bot.botclean).toBeUndefined();
    expect(gameTallies(sum({ ...base, pc: 4, gm: 'fog' })).fogclean).toBeUndefined();
    expect(gameTallies(sum({ ...base, pc: 4, gm: 'race3' })).race3clean).toBeUndefined();
    const unknown = { ...sum({ ...base }), pc: undefined };
    expect(gameTallies(unknown as GameSummary).fs30).toBeUndefined();
  });
  it('5 pièces ou plus : tout compte', () => {
    const t = gameTallies(sum({ ...base, pc: 5 }));
    for (const k of ['fs30', 'fs20', 'fs14', 'ft40', 'ft28', 'ft20', 'econ', 'flaw', 'wg6', 'wcustom']) expect(t[k], k).toBe(1);
    expect(gameTallies(sum({ ...base, pc: 5, ctx: 'bot' })).botclean).toBe(1);
  });
  it('Munitions limitées, Course aux 3, Blitz, Chasse aux points et Amiral : pas de succès de rapidité', () => {
    for (const gm of ['ammo', 'race3', 'blitz', 'points', 'admiral'] as const) {
      const t = gameTallies(sum({ ...base, pc: 8, gm }));
      for (const k of ['fs30', 'fs20', 'fs14', 'ft40', 'ft28', 'ft20', 'econ']) expect(t[k], `${gm} ${k}`).toBeUndefined();
      expect(t.flaw).toBe(1); // le reste compte
    }
    // Équipes : comme Standard (la rapidité ne vise de toute façon que les parties à deux)
    expect(gameTallies(sum({ ...base, pc: 8, gm: 'teams' })).econ).toBe(1);
  });
});

// ---------- 2. version des résumés ----------

describe('mise à niveau des résumés (sv) sans double comptage', () => {
  const cat = catalogOf(CLASSIC_SET);
  const placement = randomPlacement(cat, { random: seededRandom(3) });
  const self = (n: number) => ({ n, by: 0 as const, target: 0 as const, action: { kind: 'spell' as const, spell: 'self' }, result: { kind: 'spell' as const, spell: 'self' } });
  const hist = (id: string, t: number): HistGame =>
    ({ id, t, mode: 'online', me: 0, names: ['Moi', 'Zoé'], first: 0, win: 0, set: 'x', log: [self(0)], views: { '0': { init: placement, snaps: [], rev: [], sec: {}, self: { '0': 'reflect' } } } }) as unknown as HistGame;

  it('un résumé d’avant (avec côté de grille, sans sv) est refait ; les sorts secrets apparaissent ; rien n’est compté deux fois', () => {
    const store = memoryStore();
    const g = hist('hh1', T0);
    expect(addGame(store, g, CLASSIC_SET)).toBe('added');
    // résumé tel qu'il était avant : gs présent, aucun sort, pas de sv
    const fresh = summarizeGame(g, CLASSIC_SET)!;
    const old: GameSummary = { ...fresh, sp: [], spells: 1 };
    delete old.sv;
    delete old.pc;
    const arc = { ...emptyArchive(), games: 3, wins: 2, xp: 100, t: T0 - 10 * DAY };
    expect(saveCareer(store, [old], arc)).toBe(true);
    resetCareerMemo();
    const file = syncCareerFull(store);
    expect(file.games).toHaveLength(1);
    expect(file.games[0].sp).toEqual(['reflect']);
    expect(file.games[0].sv).toBe(SUMMARY_VERSION);
    expect(file.archive.games).toBe(3);
    expect(file.archive.xp).toBe(100);
    // une seconde passe ne change rien
    resetCareerMemo();
    const again = syncCareerFull(store);
    expect(again.games).toEqual(file.games);
    expect(again.archive).toEqual(file.archive);
    expect(loadCareer(store).games).toHaveLength(1);
  });

  it('à la fusion, le résumé de version la plus récente gagne', () => {
    const a = sum();
    const old = { ...a };
    delete old.sv;
    const neu = { ...a, sv: 2, sp: ['reflect'] };
    expect(mergeCareer(emptyArchive(), [old], [neu]).games[0].sp).toEqual(['reflect']);
    expect(mergeCareer(emptyArchive(), [neu], [old]).games[0].sp).toEqual(['reflect']);
  });
});

// ---------- agrégat tolérant ----------

describe('agrégat : une valeur abîmée ne jette que son champ', () => {
  it('x, sp, fw, sk', () => {
    const a = cleanArchive({ ...emptyArchive(), x: { loss: 4, wins: -1, nimporte: 3 }, sp: ['reflect', 5, 'bad id!'], fw: { zoé: 2, '': 1, ami: 'x' }, sk: { nobad: [5, 3], lose: [1, 2], inconnu: [1, 1] } })!;
    expect(a).not.toBeNull();
    expect(a.x).toEqual({ loss: 4 });
    expect(a.sp).toEqual(['reflect']);
    expect(a.fw).toEqual({ zoé: 2 });
    expect(a.sk).toEqual({ nobad: [5, 3] }); // [1, 2] (en cours > meilleure) et la clé inconnue sont ignorées
    const b = cleanArchive({ ...emptyArchive(), x: 'oups', sp: 'oups', fw: [1], sk: 3 })!;
    expect(b).toEqual(emptyArchive());
    // les champs de base restent stricts
    expect(cleanArchive({ ...emptyArchive(), wins: -1 })).toBeNull();
  });
});

// ---------- carrière trop grosse ----------

describe('saveCareer : jamais au-delà de la limite', () => {
  it('plie les plus vieux résumés dans l’agrégat, sans rien perdre ni vider la carrière', () => {
    const fat = (i: number): GameSummary =>
      sum({ sunk: Array.from({ length: 30 }, (_, k) => `Forme ${i} ${k} ${'x'.repeat(20)}`), sp: Array.from({ length: 60 }, (_, k) => `sort${k}x${i}`.slice(0, 24)), foes: [{ name: 'Zoé', rank: 2 }] });
    const games = Array.from({ length: MAX_CAREER }, (_, i) => fat(i));
    expect(JSON.stringify({ games }).length).toBeGreaterThan(MAX_CAREER_CHARS); // le cas à tester
    const store = memoryStore();
    expect(saveCareer(store, games)).toBe(true);
    expect(store.data.get(CAREER_KEY)!.length).toBeLessThanOrEqual(MAX_CAREER_CHARS);
    const back = loadCareer(store);
    expect(back.games.length).toBeGreaterThan(0);
    expect(back.games.length).toBeLessThan(MAX_CAREER);
    expect(back.games.length + back.archive.games).toBe(MAX_CAREER); // rien de perdu, tout est cumulé
    expect(back.games[back.games.length - 1].id).toBe(games[MAX_CAREER - 1].id);
  });
});

// ---------- 4. puzzle dans l'export ----------

describe('export et import : puzzle du jour', () => {
  const result = (score: number, wrong = 0) => ({ shots: 5, wrong, score, ms: 60_000, pieces: 4 });
  const fill = (store: KeyValueStore, n: number, start = '2026-01-01', score = 6) => {
    for (let i = 0; i < n; i++) savePuzzleDay(store, shiftDay(start, i), { gen: GENERATOR_VERSION, counted: true, result: result(score) }, '2026-06-01');
  };

  it('l’export contient les puzzles, sans indentation ; un ancien fichier (sans puzzle) s’importe encore', () => {
    const a = memoryStore();
    fill(a, 3);
    const e = buildExport(a, 'Zoé', 1);
    expect(e.puzzle).toHaveLength(3);
    const json = exportToJson(e);
    expect(json).not.toContain('\n');
    const parsed = parseProfileImport(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.data.puzzle).toEqual(e.puzzle);
    const { puzzle: _p, ...old } = e;
    void _p;
    const o = parseProfileImport(JSON.stringify(old));
    expect(o.ok).toBe(true);
    if (o.ok) expect(o.data.puzzle).toBeUndefined();
  });

  it('validation stricte', () => {
    const ok = { date: '2026-01-01', counted: true, shots: 5, wrong: 0, score: 5, ms: 1000, pieces: 4 };
    expect(cleanPuzzleExport([ok])).toEqual([ok]);
    for (const bad of [
      { ...ok, extra: 1 }, { ...ok, date: '2026-13-40' }, { ...ok, date: 'x' }, { ...ok, counted: 1 }, { ...ok, shots: -1 }, { ...ok, score: 1.5 }, { ...ok, pieces: 'a' }, { ...ok, ms: 1e12 }, { ...ok, date: '1999-01-01' },
    ]) expect(cleanPuzzleExport([bad]), JSON.stringify(bad)).toBeNull();
    const { score: _s, ...missing } = ok;
    void _s;
    expect(cleanPuzzleExport([missing])).toBeNull();
    expect(cleanPuzzleExport([ok, ok])).toBeNull(); // date en double
    expect(cleanPuzzleExport('x')).toBeNull();
    expect(cleanPuzzleExport(new Array(4001).fill(ok))).toBeNull();
    const e = buildExport(memoryStore(), 'Zoé', 1);
    expect(parseProfileImport(JSON.stringify({ ...e, puzzle: [{ ...ok, extra: 1 }] })).ok).toBe(false);
  });

  it('changement de téléphone : niveau et succès de puzzle suivent ; fusion par date sans double comptage', () => {
    const a = memoryStore();
    fill(a, 40); // 40 jours de suite
    const xpA = puzzleXp(puzzleResults(loadPuzzleSave(a)));
    const exp = buildExport(a, 'Zoé', 1);
    const b = memoryStore();
    const imported = parseProfileImport(exportToJson(exp));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(applyImport(b, imported.data).saved).toBe(true);
    expect(puzzleXp(puzzleResults(loadPuzzleSave(b)))).toBe(xpA);
    const facts = gatherFacts(b);
    expect(facts.puzzle).toHaveLength(40);
    expect(state(facts, 'puzzle-30').unlocked).toBe(true);
    expect(state(facts, 'level-10').unlocked).toBe(true);
    // importer deux fois ne double rien
    applyImport(b, imported.data);
    expect(puzzleXp(puzzleResults(loadPuzzleSave(b)))).toBe(xpA);
    expect(Object.keys(loadPuzzleSave(b).days)).toHaveLength(40);
  });

  it('même date des deux côtés : on garde le meilleur (joué le jour même, puis plus petit score)', () => {
    const local = memoryStore();
    savePuzzleDay(local, '2026-02-01', { gen: GENERATOR_VERSION, counted: true, result: result(9, 2) }, '2026-06-01');
    savePuzzleDay(local, '2026-02-02', { gen: GENERATOR_VERSION, counted: true, result: result(4) }, '2026-06-01');
    savePuzzleDay(local, '2026-02-03', { gen: GENERATOR_VERSION, counted: false, result: result(3) }, '2026-06-01');
    const other = memoryStore();
    savePuzzleDay(other, '2026-02-01', { gen: GENERATOR_VERSION, counted: true, result: result(5) }, '2026-06-01'); // meilleur
    savePuzzleDay(other, '2026-02-02', { gen: GENERATOR_VERSION, counted: true, result: result(8, 1) }, '2026-06-01'); // moins bon
    savePuzzleDay(other, '2026-02-03', { gen: GENERATOR_VERSION, counted: true, result: result(7) }, '2026-06-01'); // joué le jour même : gagne
    const imp = parseProfileImport(exportToJson(buildExport(other, 'A', 1)));
    expect(imp.ok).toBe(true);
    if (!imp.ok) return;
    applyImport(local, imp.data);
    const days = loadPuzzleSave(local).days;
    expect(days['2026-02-01'].result?.score).toBe(5);
    expect(days['2026-02-02'].result?.score).toBe(4);
    expect(days['2026-02-03'].result?.score).toBe(7);
    expect(days['2026-02-03'].counted).toBe(true);
    expect(local.data.has(PUZZLE_KEY)).toBe(true);
  });
});

// ---------- 6. « le jour même » ----------

describe('puzzle : le jour même (tolérance de 2 h après minuit)', () => {
  const at = (h: number, m = 0, d = 10) => new Date(2026, 4, d, h, m);
  it('le jour même, ou jusqu’à 2 h après minuit pour la veille', () => {
    expect(countsForDay('2026-05-10', at(15))).toBe(true);
    expect(countsForDay('2026-05-10', at(0, 30, 11))).toBe(true);
    expect(countsForDay('2026-05-10', at(1, 59, 11))).toBe(true);
    expect(countsForDay('2026-05-10', at(2, 0, 11))).toBe(false);
    expect(countsForDay('2026-05-10', at(15, 0, 11))).toBe(false);
    expect(countsForDay('2026-05-09', at(15))).toBe(false);
    expect(countsForDay('2026-05-11', at(15))).toBe(false); // une date future ne compte pas
  });
});

// ---------- dom.ts ----------

describe('h() : propriétés personnalisées du style', () => {
  it('une clé « -- » passe par setProperty ; les autres sont des propriétés ordinaires', async () => {
    const set = vi.fn();
    const style: Record<string, unknown> = { setProperty: set };
    vi.stubGlobal('document', { createElement: () => ({ style, setAttribute: vi.fn(), addEventListener: vi.fn(), append: vi.fn() }) });
    const { h } = await import('../ui/dom');
    h('li', { style: { '--i': '3', color: 'red', opacity: undefined } });
    expect(set).toHaveBeenCalledWith('--i', '3');
    expect(style.color).toBe('red');
    expect(style['--i']).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
