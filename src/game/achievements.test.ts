/**
 * Les 134 succès (34 d'origine + 100 supplémentaires) : catalogue, atteignabilité de chacun, compteurs qui ne
 * reculent pas avec l'agrégat, amorçage silencieux des nouveaux, anciens enregistrements acceptés ; et l'XP du
 * puzzle du jour.
 */
import { describe, expect, it } from 'vitest';
import { MODE_IDS, SPELL_IDS } from '../engine';
import { ACHIEVEMENTS, ACH_KEY, CATEGORIES, checkAchievements, cleanAchMemory, evaluate, loadAchMemory, saveAchMemory, type Facts, type PuzzleDay } from './achievements';
import { EXTRA_ACHIEVEMENTS } from './achievementsExtra';
import { cleanArchive, cleanSummary, emptyArchive, mergeCareer, saveCareer, type GameSummary } from './career';
import { BANNERS, FRAMES, TITLES } from './cosmetics';
import { PUZZLE_XP, puzzleDayXp, puzzleXp, totalXp, type PuzzleXpDay } from './xp';
import { exportToJson, buildExport, parseProfileImport } from './profile';
import { shiftDay } from './puzzle';
import type { KeyValueStore } from './session';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

let seq = 0;
const DAY = 86_400_000;
const T0 = new Date(2024, 0, 2, 12).getTime();
function g(over: Partial<GameSummary> = {}): GameSummary {
  seq++;
  return { id: `a${seq}`, t: T0 + seq * DAY, ctx: 'online', n: 2, pc: 8, gm: 'standard', won: true, rank: 1, ok: 2, bad: 0, shots: 40, spells: 0, sunk: ['Carré'], armored: 0, ghost: 0, left: 3, foes: [{ name: 'Zoé', rank: 2 }], ...over };
}
const many = (n: number, over: Partial<GameSummary> | ((i: number) => Partial<GameSummary>) = {}): GameSummary[] => Array.from({ length: n }, (_, i) => g(typeof over === 'function' ? over(i) : over));
const names = (n: number, name = 'Pièce') => Array.from({ length: n }, (_, i) => `${name} ${i}`);
const F = (games: GameSummary[], extra: Partial<Facts> = {}): Facts => ({ games, puzzle: [], tutorialDone: false, ...extra });
const days = (n: number, wrong = 1): PuzzleDay[] => Array.from({ length: n }, (_, i) => ({ date: shiftDay('2026-01-01', i), counted: true, wrong }));
const MODES = MODE_IDS; // tous les modes, nouveaux compris (Blitz, Chasse aux points, Amiral, Équipes)
const lose = (over: Partial<GameSummary> = {}) => ({ won: false, rank: 2, ...over });

/** Pour chaque succès, un jeu de données qui le débloque. */
const BUILD: Record<string, () => Facts> = {
  // --- d'origine ---
  'first-win': () => F([g()]), 'wins-10': () => F(many(10)), 'wins-50': () => F(many(50)), 'wins-100': () => F(many(100)), 'wins-250': () => F(many(250)),
  'games-10': () => F(many(10)), 'games-50': () => F(many(50)), 'games-100': () => F(many(100)),
  'streak-3': () => F(many(3)), 'streak-5': () => F(many(5)), 'streak-10': () => F(many(10)),
  'clean-win': () => F([g()]), 'clean-5': () => F(many(5)), 'claims-25': () => F(many(13)), 'claims-100': () => F(many(50)),
  'fog-win': () => F([g({ gm: 'fog' })]), 'all-modes': () => F(MODES.map((gm) => g({ gm }))),
  'win-3p': () => F([g({ n: 3 })]), 'win-4p': () => F([g({ n: 4 })]), armored: () => F([g({ armored: 1 })]), ghost: () => F([g({ ghost: 1 })]),
  'last-piece': () => F([g({ left: 1 })]), 'bot-win': () => F([g({ ctx: 'bot' })]), 'bot-10': () => F(many(10, { ctx: 'bot' })),
  'spells-10': () => F([g({ spells: 10 })]), 'spells-50': () => F([g({ spells: 50 })]), 'sunk-100': () => F(many(25, { sunk: names(4) })),
  'level-10': () => F(many(60)), 'level-20': () => F(many(130)),
  tuto: () => F([], { tutorialDone: true }), 'puzzle-1': () => F([], { puzzle: days(1) }), 'puzzle-3': () => F([], { puzzle: days(3) }), 'puzzle-7': () => F([], { puzzle: days(7) }),
  'puzzle-perfect': () => F([], { puzzle: days(1, 0) }),
  // --- parties ---
  'games-25': () => F(many(25)), 'games-250': () => F(many(250)), 'games-1000': () => F(many(1000)), 'wins-25': () => F(many(25)), 'wins-500': () => F(many(500)),
  'losses-10': () => F(many(10, lose())),
  // --- séries ---
  'streak-7': () => F(many(7)), 'streak-15': () => F(many(15)), 'streak-20': () => F(many(20)), 'nobad-3': () => F(many(3, lose({ ok: 1 }))), 'nobad-5': () => F(many(5, lose({ ok: 1 }))),
  // --- précision ---
  'claims-250': () => F(many(125)), 'claims-1000': () => F(many(500)), 'clean-10': () => F(many(10)), 'clean-25': () => F(many(25)),
  cleanbig: () => F([g({ ok: 8 })]), ok24: () => F([g({ ok: 24, won: false, rank: 2 })]),
  // --- rapidité ---
  'fast-shots-30': () => F([g({ shots: 30 })]), 'fast-shots-20': () => F([g({ shots: 20 })]), 'fast-shots-14': () => F([g({ shots: 14 })]),
  'fast-turns-40': () => F([g({ tn: 40 })]), 'fast-turns-28': () => F([g({ tn: 28 })]), 'fast-turns-20': () => F([g({ tn: 20 })]),
  econome: () => F([g({ sunk: names(6), shots: 12 })]),
  // --- pièces ---
  'sunk-250': () => F(many(63, { sunk: names(4) })), 'sunk-1000': () => F(many(250, { sunk: names(4) })),
  'armored-5': () => F([g({ armored: 5 })]), 'armored-25': () => F([g({ armored: 25 })]), 'ghost-5': () => F([g({ ghost: 5 })]), 'ghost-25': () => F([g({ ghost: 25 })]),
  'tri-50': () => F(many(2, { sunk: Array(25).fill('Triangle 1') })), 'carre-25': () => F([g({ sunk: Array(25).fill('Carré') })]),
  'shapes-5': () => F([g({ sunk: names(5) })]), 'shapes-10': () => F([g({ sunk: names(10) })]), armghost: () => F([g({ armored: 1, ghost: 1 })]),
  'flawless-1': () => F([g({ lost: 0 })]), 'flawless-5': () => F(many(5, { lost: 0 })), 'last-5': () => F(many(5, { left: 1 })), razzia: () => F([g({ sunk: names(8), won: false, rank: 2 })]),
  // --- sorts ---
  'spell-reflect': () => F([g({ sp: ['reflect'] })]), 'spell-insurance': () => F([g({ sp: ['insurance'] })]), 'spell-counterspy': () => F([g({ sp: ['counterspy'] })]),
  'spell-snitch': () => F([g({ sp: ['snitch'] })]), 'spell-shuffle': () => F([g({ sp: ['shuffle'] })]), 'spell-revive': () => F([g({ sp: ['revive'] })]),
  'spell-addpiece': () => F([g({ sp: ['addpiece'] })]), 'spell-steal': () => F([g({ sp: ['steal'] })]),
  'spellset-5': () => F([g({ sp: SPELL_IDS.slice(0, 5) })]), 'spellset-10': () => F([g({ sp: SPELL_IDS.slice(0, 10) })]), 'spellset-20': () => F([g({ sp: SPELL_IDS.slice(0, 20) })]),
  'spellset-all': () => F([g({ sp: [...SPELL_IDS] })]), 'spells-100': () => F([g({ spells: 100 })]), 'spells-250': () => F([g({ spells: 250 })]),
  'revive-win': () => F([g({ sp: ['revive'], spells: 1 })]), nomagic: () => F(many(10)),
  // --- modes ---
  'std-25': () => F(many(25)), 'fog-10': () => F(many(10, { gm: 'fog' })), 'fog-clean': () => F([g({ gm: 'fog' })]),
  'race3-1': () => F([g({ gm: 'race3' })]), 'race3-10': () => F(many(10, { gm: 'race3' })), 'race3-clean': () => F([g({ gm: 'race3' })]),
  'rain-1': () => F([g({ gm: 'rain' })]), 'ammo-1': () => F([g({ gm: 'ammo' })]), 'ammo-10': () => F(many(10, { gm: 'ammo' })), 'ammo-left': () => F([g({ gm: 'ammo', al: 3 })]),
  'modes-played': () => F(MODES.map((gm) => g({ gm, ...lose() }))), 'modes-3': () => F(MODES.flatMap((gm) => many(3, { gm }))),
  // --- grilles ---
  'g6-1': () => F([g({ gs: 6 })]), 'g6-10': () => F(many(10, { gs: 6 })), 'g14-1': () => F([g({ gs: 14 })]), 'g14-10': () => F(many(10, { gs: 14 })),
  'sizes-3': () => F([6, 10, 14].map((gs) => g({ gs }))), 'custom-1': () => F([g({ ps: 'x' })]), 'custom-10': () => F(many(10, { ps: 'x' })), 'tri-1': () => F([g({ ps: 't' })]),
  // --- joueurs ---
  'win-3p-10': () => F(many(10, { n: 3 })), 'win-4p-5': () => F(many(5, { n: 4 })),
  'foes-3': () => F(['Ana', 'Bob', 'Cat'].map((name) => g({ foes: [{ name, rank: 2 }] }))),
  'foes-10': () => F(names(10, 'Ami').map((name) => g({ foes: [{ name, rank: 2 }] }))), 'duel-5': () => F(many(5)),
  'hc-revenge-1': () => F([g({ hn: 2 })]), 'hc-revenge-5': () => F(many(5, { hn: 2 })), 'hc-win': () => F([g({ hn: 2, hm: true })]),
  'bot-clean': () => F([g({ ctx: 'bot' })]), 'bot-25': () => F(many(25, { ctx: 'bot' })), 'online-1': () => F([g()]), 'second-5': () => F(many(5, { n: 3, ...lose() })),
  // --- puzzle et niveau ---
  'puzzle-10': () => F([], { puzzle: days(10) }), 'puzzle-30': () => F([], { puzzle: days(30) }), 'puzzle-run-14': () => F([], { puzzle: days(14) }),
  'puzzle-run-30': () => F([], { puzzle: days(30) }), 'puzzle-perfect-10': () => F([], { puzzle: days(10, 0) }),
  'level-15': () => F(many(80)), 'level-30': () => F(many(220)), 'level-50': () => F(many(500)),
  // --- secrets ---
  night: () => F([g({ t: new Date(2024, 5, 3, 2, 30).getTime() })]), dawn: () => F([g({ t: new Date(2024, 5, 3, 6, 0).getTime() })]),
  fri13: () => F([g({ t: new Date(2024, 8, 13, 12).getTime() })]), 'lose-5': () => F(many(5, lose())), 'last-place': () => F([g({ n: 4, rank: 4, won: false })]),
};

describe('catalogue de 134 succès', () => {
  it('exactement 134, 100 nouveaux, ids uniques, catégories connues, raretés raisonnables', () => {
    expect(ACHIEVEMENTS).toHaveLength(134);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(134);
    const extra = EXTRA_ACHIEVEMENTS;
    expect(extra).toHaveLength(100);
    expect(ACHIEVEMENTS.filter((a) => a.since === 2)).toHaveLength(102); // + level-10 et level-20 (l'XP du puzzle les change)
    const cats = new Set(CATEGORIES.map((c) => c.id));
    for (const a of ACHIEVEMENTS) {
      expect(cats.has(a.cat), a.id).toBe(true);
      expect(a.target, a.id).toBeGreaterThan(0);
      expect(a.name.length, a.id).toBeGreaterThan(2);
    }
    const count = (r: string) => extra.filter((a) => a.rarity === r).length;
    expect(count('bronze') + count('argent')).toBeGreaterThan(extra.length / 2);
    expect(count('legendaire')).toBeLessThanOrEqual(10);
    expect(count('legendaire')).toBeGreaterThanOrEqual(3);
    const secrets = extra.filter((a) => a.secret);
    expect(secrets.length).toBeGreaterThanOrEqual(3);
    expect(secrets.every((a) => a.reward === null && a.cat === 'secrets')).toBe(true);
  });

  it('chaque cosmétique non gratuit a exactement un succès ; les récompenses existent', () => {
    for (const [kind, list] of [['frame', FRAMES], ['banner', BANNERS], ['title', TITLES]] as const) {
      for (const c of list) expect(ACHIEVEMENTS.filter((a) => a.reward?.kind === kind && a.reward.id === c.id), `${kind} ${c.id}`).toHaveLength(c.free ? 0 : 1);
    }
    for (const a of ACHIEVEMENTS) if (a.reward) expect([...FRAMES, ...BANNERS, ...TITLES].some((c) => c.id === a.reward!.id)).toBe(true);
    expect(ACHIEVEMENTS.filter((a) => a.reward).length).toBeGreaterThan(60);
  });

  it('chaque succès est atteignable (et la table couvre exactement les 134)', () => {
    expect(Object.keys(BUILD).sort()).toEqual(ACHIEVEMENTS.map((a) => a.id).sort());
    for (const a of ACHIEVEMENTS) {
      const s = evaluate(BUILD[a.id](), {}, 5).find((x) => x.def.id === a.id)!;
      expect(s.unlocked, a.id).toBe(true);
    }
  });

  it('sans donnée, rien n’est débloqué ; un ancien résumé ne débloque rien qui demande les nouveaux champs', () => {
    expect(evaluate(F([]), {}, 5).some((s) => s.unlocked)).toBe(false);
    const needNew = ['fast-turns-40', 'fast-turns-28', 'fast-turns-20', 'flawless-1', 'flawless-5', 'revive-win', 'ammo-left', 'g6-1', 'g6-10', 'g14-1', 'g14-10', 'sizes-3', 'custom-1', 'custom-10', 'tri-1',
      'hc-revenge-1', 'hc-revenge-5', 'hc-win', 'spell-reflect', 'spellset-5', 'spellset-all'];
    const st = Object.fromEntries(evaluate(F(many(40, { gm: 'ammo', ctx: 'bot' })), {}, 5).map((s) => [s.def.id, s.unlocked]));
    for (const id of needNew) expect(st[id], id).toBe(false);
  });

  it('les sorts nommés existent dans le jeu', () => {
    for (const id of ['reflect', 'insurance', 'counterspy', 'snitch', 'shuffle', 'revive', 'addpiece', 'steal']) expect(SPELL_IDS).toContain(id);
  });
});

describe('compteurs et agrégat', () => {
  it('rien ne recule : parties conservées + agrégat = toutes les parties, y compris les nouveaux champs', () => {
    const all = Array.from({ length: 1030 }, (_, i) =>
      g({
        won: i % 5 !== 0, ok: i % 9, bad: i % 4 === 0 ? 1 : 0, shots: 10 + (i % 40), spells: i % 3, gm: MODES[i % 5], n: 2 + (i % 3), gs: 6 + (i % 9), ps: (['c', 't', 'x'] as const)[i % 3],
        sp: SPELL_IDS.slice(i % 20, (i % 20) + 2), tn: 15 + (i % 50), lost: i % 4, ...(i % 5 === 3 ? { al: 4 } : {}), ...(i % 7 === 0 ? { hn: 1 } : {}), ...(i % 14 === 0 ? { hn: 1, hm: true as const } : {}),
        sunk: i % 2 ? ['Triangle 1', 'Carré', `F${i % 12}`] : names(i % 9), armored: i % 6 === 0 ? 1 : 0, ghost: i % 11 === 0 ? 1 : 0, left: i % 4, rank: 1 + (i % 4),
        ctx: i % 8 === 0 ? 'bot' : 'online', foes: [{ name: `Ami${i % 14}`, rank: 1 + (i % 3) }],
      }),
    );
    const merged = mergeCareer(emptyArchive(), all);
    expect(merged.archive.games).toBe(30);
    const whole = Object.fromEntries(evaluate(F(all, { tutorialDone: true, puzzle: days(40) }), {}, 5).map((s) => [s.def.id, s.progress]));
    const split = Object.fromEntries(evaluate(F(merged.games, { archive: merged.archive, tutorialDone: true, puzzle: days(40) }), {}, 5).map((s) => [s.def.id, s.progress]));
    expect(split).toEqual(whole);
    // sans l'agrégat, au moins un compteur reculerait
    const bare = Object.fromEntries(evaluate(F(merged.games), {}, 5).map((s) => [s.def.id, s.progress]));
    expect(bare).not.toEqual(whole);
    // l'agrégat survit à un aller-retour JSON
    expect(cleanArchive(JSON.parse(JSON.stringify(merged.archive)))).toEqual(merged.archive);
  });

  it('séries d’agrégat : « sans faute » et « défaites » se prolongent dans les parties conservées', () => {
    const all = [...many(1002, { ok: 1 })];
    const merged = mergeCareer(emptyArchive(), all);
    const a = evaluate(F(all), {}, 5).find((s) => s.def.id === 'nobad-5')!;
    const b = evaluate(F(merged.games, { archive: merged.archive }), {}, 5).find((s) => s.def.id === 'nobad-5')!;
    expect(b.progress).toBe(a.progress);
  });

  it('un ancien agrégat (sans les nouvelles clés) est accepté ; un agrégat incohérent est refusé', () => {
    const { x: _x, sp: _sp, fw: _fw, sk: _sk, ...old } = emptyArchive();
    void _x; void _sp; void _fw; void _sk;
    expect(cleanArchive(old)).toEqual(emptyArchive());
    expect(cleanArchive({ ...old, extra: 1 })).toBeNull();
    // une valeur abîmée d'un champ facultatif ne jette que ce champ (voir careerFixes.test.ts)
    expect(cleanArchive({ ...emptyArchive(), sk: { nobad: [1, 2] } })).toEqual(emptyArchive());
    expect(cleanArchive({ ...emptyArchive(), x: { loss: -1 } })).toEqual(emptyArchive());
    expect(cleanArchive({ ...emptyArchive(), games: -1 })).toBeNull();
  });

  it('un ancien résumé est accepté tel quel ; un champ nouveau mal formé refuse le résumé', () => {
    const old = g();
    expect(cleanSummary(JSON.parse(JSON.stringify(old)))).toEqual(old);
    const full = g({ gs: 10, ps: 'x', sp: ['reflect'], tn: 12, lost: 1, al: 2, hn: 2, hm: true });
    expect(cleanSummary(JSON.parse(JSON.stringify(full)))).toEqual(full);
    for (const bad of [{ gs: 99 }, { ps: 'z' }, { sp: ['a b'] }, { tn: -1 }, { hm: true }, { hn: 0 }, { al: 1.5 }]) expect(cleanSummary({ ...old, ...bad }), JSON.stringify(bad)).toBeNull();
  });

  it('un ancien fichier de profil s’importe encore', () => {
    const store = memoryStore();
    saveCareer(store, [g()]);
    const file = JSON.parse(exportToJson(buildExport(store, 'Zoé', 1))) as Record<string, any>;
    delete file.achievements.cat;
    for (const k of ['x', 'sp', 'fw', 'sk']) delete file.archive[k];
    expect(parseProfileImport(JSON.stringify(file)).ok).toBe(true);
    expect(parseProfileImport(exportToJson(buildExport(store, 'Zoé', 1))).ok).toBe(true);
  });
});

describe('mémoire et amorçage silencieux', () => {
  it('une mémoire d’avant (sans génération) : les nouveaux succès déjà atteints sont acquis sans notification, avec leur date', () => {
    const store = memoryStore();
    const first = many(24);
    const legacyIds = ACHIEVEMENTS.filter((a) => a.since === undefined && evaluate(F(first), {}, 5).find((s) => s.def.id === a.id)!.unlocked).map((a) => a.id);
    store.data.set(ACH_KEY, JSON.stringify({ v: 1, unlocked: Object.fromEntries(legacyIds.map((id) => [id, 1])), announced: legacyIds, seeded: true }));
    expect(loadAchMemory(store).cat).toBe(1);
    const r = checkAchievements(store, F(first), 1000);
    expect(r.newly).toEqual([]);
    const mem = loadAchMemory(store);
    expect(mem.cat).toBe(2);
    expect(mem.unlocked['streak-7']).toBe(first[6].t); // date de la partie qui a franchi le seuil
    expect(mem.announced).toContain('streak-7');
    // un déblocage ultérieur est bien annoncé
    const later = checkAchievements(store, F([...first, g()]), 2000);
    expect(later.newly.map((s) => s.def.id).sort()).toEqual(['carre-25', 'clean-25', 'games-25', 'std-25', 'wins-25']);
  });

  it('première évaluation : tout est semé sans annonce ; mémoire pleine relue en entier', () => {
    const store = memoryStore();
    expect(checkAchievements(store, BUILD['wins-500'](), 1).newly).toEqual([]);
    expect(loadAchMemory(store).seeded).toBe(true);
    const full = cleanAchMemory({ v: 1, unlocked: Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, 1_700_000_000_000])), announced: ACHIEVEMENTS.map((a) => a.id), seeded: true, cat: 2 });
    expect(saveAchMemory(store, full)).toBe(true);
    const back = loadAchMemory(store);
    expect(Object.keys(back.unlocked)).toHaveLength(134);
    expect(back.announced).toHaveLength(134);
    expect(store.data.get(ACH_KEY)!.length).toBeLessThan(20_000);
  });
});

describe('XP du puzzle du jour', () => {
  const day = (i: number, over: Partial<PuzzleXpDay> = {}): PuzzleXpDay => ({ date: shiftDay('2026-03-01', i), counted: true, wrong: 1, score: 99, pieces: 6, ...over });

  it('base, sans faute, score et série du premier jour', () => {
    expect(puzzleDayXp([day(0)], day(0).date)?.total).toBe(PUZZLE_XP.done + PUZZLE_XP.perDay); // 20
    expect(puzzleDayXp([day(0, { wrong: 0 })], day(0).date)?.total).toBe(15 + 10 + 5);
    expect(puzzleDayXp([day(0, { wrong: 0, score: 12 })], day(0).date)?.total).toBe(15 + 10 + 10 + 5); // 40 : score <= 2 par pièce
    expect(puzzleDayXp([day(0, { score: 18 })], day(0).date)?.total).toBe(15 + 5 + 5); // <= 3 par pièce
    expect(puzzleDayXp([day(0, { score: 19 })], day(0).date)?.total).toBe(15 + 5);
    expect(puzzleDayXp([day(0)], day(0).date)!.lines.length).toBeGreaterThanOrEqual(2);
  });
  it('série : +5 par jour de suite, plafonné à +25', () => {
    const run = Array.from({ length: 8 }, (_, i) => day(i));
    expect(puzzleDayXp(run, day(0).date)?.total).toBe(20);
    expect(puzzleDayXp(run, day(2).date)?.total).toBe(15 + 15);
    expect(puzzleDayXp(run, day(4).date)?.total).toBe(15 + 25);
    expect(puzzleDayXp(run, day(7).date)?.total).toBe(15 + 25);
    expect(puzzleDayXp(run, day(7).date)?.streak).toBe(8);
    // un trou casse la série
    expect(puzzleDayXp([day(0), day(1), day(3)], day(3).date)?.streak).toBe(1);
  });
  it('un puzzle d’un jour passé (pas joué le jour même) ne rapporte rien ; une seule fois par date', () => {
    expect(puzzleDayXp([day(0, { counted: false })], day(0).date)).toBeNull();
    expect(puzzleXp([day(0, { counted: false })])).toBe(0);
    expect(puzzleXp([day(0), day(0)])).toBe(20);
    expect(puzzleXp([day(0), day(0), day(1)])).toBe(20 + 25);
    // l'ordre ne change rien et recalculer ne redonne rien
    expect(puzzleXp([day(1), day(0)])).toBe(puzzleXp([day(0), day(1)]));
  });
  it('intégrée au total (et donc au niveau)', () => {
    const games = many(3);
    const base = totalXp(games);
    expect(totalXp(games, undefined, [day(0)])).toBe(base + 20);
    expect(totalXp(games, { xp: 100 }, [day(0), day(1)])).toBe(100 + base + 20 + 25);
    expect(totalXp([], undefined, [])).toBe(0);
  });
});
