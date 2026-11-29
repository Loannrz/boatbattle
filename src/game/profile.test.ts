/**
 * Profil : XP et niveau, statistiques, bilan par ami, succès (dates, mémoire, annonces), profil public
 * (sérialisation et validation stricte), profil abîmé, export et import.
 */
import { describe, expect, it } from 'vitest';
import { CLASSIC_SET } from '../config/pieces';
import { catalogOf, randomPlacement, seededRandom } from '../engine';
import { ACHIEVEMENTS, ACH_KEY, checkAchievements, evaluate, longestDayRun, unlockerOf, type Facts } from './achievements';
import { DEFAULT_AVATAR, avatarFromCode, avatarToCode, parseAvatar, randomAvatar, sanitizeAvatar } from './avatar';
import { CAREER_KEY, MAX_CAREER, MAX_CAREER_CHARS, cleanArchive, cleanSummary, emptyArchive, foldGame, loadCareer, mergeCareer, mergeSummaries, saveCareer, summarizeGame, type GameSummary } from './career';
import { ACCENTS, BANNERS, FRAMES, TITLES, contrastRatio, inkOn } from './cosmetics';
import type { HistGame } from './history';
import { computeStats, favoriteMode, favoriteShape, friendRecords, ratioText, rivalOf } from './playerStats';
import {
  MAX_IMPORT_CHARS, PROFILE_KEY, applyImport, buildExport, buildPublicProfile, cleanName, cleanProfile, defaultProfile, exportToJson, loadProfile, parsePublicProfile, parseProfileImport,
  serializePublicProfile, type PublicProfile,
} from './profile';
import { loadProfileView } from './profileView';
import type { KeyValueStore } from './session';
import { gameXp, levelFromXp, levelInfo, totalXp, xpForLevel } from './xp';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

let seq = 0;
function sum(p: Partial<GameSummary> = {}): GameSummary {
  seq++;
  return { id: `g${seq}`, t: 1_700_000_000_000 + seq * 86_400_000, ctx: 'online', n: 2, gm: 'standard', won: true, rank: 1, ok: 2, bad: 0, shots: 20, spells: 0, sunk: ['Carré'], armored: 0, ghost: 0, left: 3, foes: [{ name: 'Zoé', rank: 2 }], ...p };
}

describe('XP et niveau', () => {
  it('victoire > défaite, bonus déclarations plafonné, robot divisé par deux', () => {
    expect(gameXp({ won: true, n: 2, ok: 0, ctx: 'online' })).toBe(40);
    expect(gameXp({ won: false, n: 2, ok: 0, ctx: 'online' })).toBe(15);
    expect(gameXp({ won: true, n: 2, ok: 50, ctx: 'online' })).toBe(50);
    expect(gameXp({ won: true, n: 4, ok: 0, ctx: 'online' })).toBe(60);
    expect(gameXp({ won: true, n: 2, ok: 0, ctx: 'bot' })).toBe(20);
    expect(totalXp([sum(), sum({ won: false })])).toBe(40 + 2 * 2 + 15 + 4);
  });
  it('courbe monotone, aller-retour, bornes', () => {
    let prev = -1;
    for (let l = 1; l <= 99; l++) {
      const x = xpForLevel(l);
      expect(x).toBeGreaterThan(prev);
      prev = x;
      expect(levelFromXp(x)).toBe(l);
      if (l > 1) expect(levelFromXp(x - 1)).toBe(l - 1);
    }
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(60);
    expect(levelFromXp(-5)).toBe(1);
    expect(levelFromXp(Number.NaN)).toBe(1);
    expect(levelFromXp(1e12)).toBe(99);
    const li = levelInfo(100);
    expect(li.level).toBe(2);
    expect(li.into).toBe(40);
    expect(li.ratio).toBeGreaterThan(0);
    expect(li.ratio).toBeLessThan(1);
    expect(levelInfo(1e12).ratio).toBe(1);
  });
});

describe('statistiques', () => {
  it('compte, séries, précision, tirs par pièce, 5 dernières', () => {
    const games = [sum(), sum(), sum({ won: false, rank: 2, bad: 2, ok: 1 }), sum(), sum(), sum(), sum({ won: false, rank: 2 })];
    const s = computeStats(games);
    expect(s.games).toBe(7);
    expect(s.wins).toBe(5);
    expect(s.losses).toBe(2);
    expect(s.ratio).toBeCloseTo(2.5);
    expect(s.streak).toBe(0);
    expect(s.bestStreak).toBe(3);
    expect(s.accuracy).toBeCloseTo(13 / 15);
    expect(s.shotsPerSunk).toBe(20);
    expect(s.last5).toEqual([false, true, true, true, false]);
  });
  it('cas vides sans division par zéro', () => {
    const s = computeStats([]);
    expect(s.ratio).toBeNull();
    expect(s.winRate).toBeNull();
    expect(s.accuracy).toBeNull();
    expect(s.shotsPerSunk).toBeNull();
    expect(ratioText(s)).toBe('-');
    expect(ratioText(computeStats([sum()]))).toBe('1 sans défaite');
  });
  it('pièce fétiche et mode préféré', () => {
    expect(favoriteShape([])).toBeNull();
    expect(favoriteShape([sum({ sunk: ['L', 'Carré', 'L'] })])).toEqual({ name: 'L', count: 2 });
    expect(favoriteMode([sum({ gm: 'fog' }), sum({ gm: 'ammo' }), sum({ gm: 'fog' })])?.id).toBe('fog');
    expect(favoriteMode([])).toBeNull();
  });
});

describe('bilan contre chaque ami', () => {
  it('victoires et défaites par adversaire, rival, robot exclu', () => {
    const games = [
      sum({ foes: [{ name: 'Zoé', rank: 2 }] }),
      sum({ won: false, rank: 2, foes: [{ name: 'zoé', rank: 1 }] }),
      sum({ foes: [{ name: 'Zoé', rank: 2 }] }),
      sum({ n: 3, rank: 2, won: false, foes: [{ name: 'Max', rank: 1 }, { name: 'Zoé', rank: 3 }] }),
      sum({ ctx: 'bot', foes: [{ name: 'Robot', rank: 2 }] }),
    ];
    const f = friendRecords(games);
    expect(f.map((x) => x.name)).toEqual(['Zoé', 'Max']);
    expect(f[0]).toMatchObject({ wins: 3, losses: 1, games: 4 });
    expect(f[1]).toMatchObject({ wins: 0, losses: 1 });
    expect(rivalOf(f)?.name).toBe('Zoé');
    expect(rivalOf([f[1]])).toBeNull();
    expect(friendRecords([])).toEqual([]);
  });
});

describe('bilan par ami : cas limites', () => {
  it('noms par défaut exclus, une partie comptée une fois par prénom même avec deux homonymes', () => {
    const f = friendRecords([
      sum({ n: 4, foes: [{ name: 'Zoé', rank: 2 }, { name: 'zoé', rank: 3 }, { name: 'Joueur 3', rank: 4 }] }),
      sum({ foes: [{ name: 'Invité', rank: 2 }] }),
      sum({ foes: [{ name: 'Joueur 2', rank: 2 }] }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ games: 1, wins: 1, losses: 0 });
  });
});

describe('succès', () => {
  const facts = (games: GameSummary[], extra: Partial<Facts> = {}): Facts => ({ games, puzzle: [], tutorialDone: false, ...extra });

  it('invariants : 134 succès, ids uniques, chaque cosmétique non gratuit a exactement un succès', () => {
    expect(ACHIEVEMENTS.length).toBe(134);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    for (const [kind, list] of [['frame', FRAMES], ['banner', BANNERS], ['title', TITLES]] as const) {
      for (const c of list) {
        const n = ACHIEVEMENTS.filter((a) => a.reward?.kind === kind && a.reward.id === c.id).length;
        expect(n, `${kind} ${c.id}`).toBe(c.free ? 0 : 1);
        expect(unlockerOf(kind, c.id) === null).toBe(!!c.free);
      }
    }
    for (const a of ACHIEVEMENTS) expect(a.target).toBeGreaterThan(0);
  });

  it('progression chiffrée et date = celle de la partie qui franchit le seuil', () => {
    const games = Array.from({ length: 12 }, () => sum());
    const st = evaluate(facts(games));
    const w10 = st.find((s) => s.def.id === 'wins-10')!;
    expect(w10.unlocked).toBe(true);
    expect(w10.at).toBe(games[9].t);
    const w50 = st.find((s) => s.def.id === 'wins-50')!;
    expect(w50.unlocked).toBe(false);
    expect(w50.progress).toBe(12);
    expect(w50.at).toBeNull();
    expect(st.find((s) => s.def.id === 'streak-10')!.at).toBe(games[9].t);
  });

  it('séries, sans faute, brouillard, modes, blindée, fantôme, dernière pièce, robot', () => {
    const g = [
      sum({ won: true, bad: 0, ok: 1, gm: 'fog', armored: 1, ghost: 1, left: 1 }),
      sum({ won: true, ctx: 'bot', n: 2 }),
      sum({ won: false, rank: 2 }),
      sum({ won: true, n: 3, gm: 'race3' }),
      sum({ won: true, n: 4, gm: 'rain' }),
      sum({ won: true, gm: 'ammo' }),
    ];
    const by = Object.fromEntries(evaluate(facts(g)).map((s) => [s.def.id, s]));
    for (const id of ['first-win', 'clean-win', 'fog-win', 'armored', 'ghost', 'last-piece', 'bot-win', 'win-3p', 'win-4p', 'streak-3']) expect(by[id].unlocked, id).toBe(true);
    expect(by['streak-5'].unlocked).toBe(false);
    // 5 modes gagnés sur les 9 : « Touche-à-tout » demande aussi Blitz, Chasse aux points, Amiral et Équipes
    expect(by['all-modes'].progress).toBe(5);
    expect(by['all-modes'].unlocked).toBe(false);
    expect(by['spells-10'].unlocked).toBe(false);
  });

  it('puzzle : séries de jours le jour même, partie sans faute ; tutoriel', () => {
    const d = (date: string, wrong = 1, counted = true) => ({ date, wrong, counted });
    expect(longestDayRun([d('2026-03-01'), d('2026-03-02'), d('2026-03-04'), d('2026-03-05'), d('2026-03-06')])).toBe(3);
    expect(longestDayRun([d('2026-03-01', 0, false), d('2026-03-02', 0, false)])).toBe(0);
    const by = Object.fromEntries(evaluate(facts([], { tutorialDone: true, puzzle: [d('2026-03-01', 0), d('2026-03-02'), d('2026-03-03')] }), {}, 5).map((s) => [s.def.id, s]));
    expect(by['puzzle-3'].unlocked).toBe(true);
    expect(by['puzzle-3'].at).toBe(new Date('2026-03-03T12:00:00').getTime());
    expect(by['puzzle-perfect'].unlocked).toBe(true);
    expect(by['puzzle-7'].progress).toBe(3);
    expect(by.tuto.unlocked).toBe(true);
    expect(by.tuto.at).toBe(5);
  });

  it('mémoire : un succès gagné reste gagné, annonces uniques, première évaluation silencieuse', () => {
    const store = memoryStore();
    const g1 = [sum(), sum()];
    const first = checkAchievements(store, facts(g1), 1000);
    expect(first.newly).toEqual([]); // semis silencieux
    expect(first.states.find((s) => s.def.id === 'first-win')!.unlocked).toBe(true);
    const g2 = [...g1, ...Array.from({ length: 8 }, () => sum())];
    const second = checkAchievements(store, facts(g2), 2000);
    expect(second.newly.map((s) => s.def.id).sort()).toEqual(['clean-10', 'clean-5', 'duel-5', 'games-10', 'nobad-3', 'nobad-5', 'nomagic', 'streak-10', 'streak-3', 'streak-5', 'streak-7', 'wins-10']);
    expect(checkAchievements(store, facts(g2), 3000).newly).toEqual([]); // jamais deux fois
    // l'historique est vidé : tout reste acquis
    const empty = checkAchievements(store, facts([]), 4000);
    expect(empty.states.find((s) => s.def.id === 'wins-10')!.unlocked).toBe(true);
    expect(empty.newly).toEqual([]);
    store.data.set(ACH_KEY, '{abîmé');
    expect(checkAchievements(store, facts([]), 1).states.some((s) => s.unlocked)).toBe(false);
  });
});

describe('carrière et résumé d’une partie', () => {
  const cat = catalogOf(CLASSIC_SET);
  const placement = randomPlacement(cat, { random: seededRandom(3) });
  const view = { init: placement, snaps: [], rev: [], sec: {}, self: {} };
  const claimOf = (n: number, by: 0 | 1, ok: boolean, shield = false) => {
    const piece = cat.pieces[n % cat.pieces.length];
    return { n, by, target: (1 - by) as 0 | 1, action: { kind: 'claim' as const, claim: { color: piece.color, shape: piece.shape, cells: [{ r: 0, c: 0 }] } }, result: { kind: 'claim' as const, ok, ...(shield ? { shield: true } : {}) } };
  };
  const game = (over: Partial<HistGame> = {}): HistGame => ({
    id: 'h1', t: 5, mode: 'online', me: 0, names: ['Moi', 'Zoé'], first: 0, win: 0, set: 'x',
    log: [{ n: 0, by: 0, target: 1, action: { kind: 'shot', edge: { side: 'top', index: 0 } }, result: { kind: 'shot', exit: { side: 'top', index: 0 }, colors: [] } }, claimOf(1, 0, true), claimOf(2, 0, false), claimOf(3, 0, true, true)],
    views: { '0': view }, ...over,
  });

  it('compte tirs, déclarations justes et ratées, pièces coulées (bouclier brisé non compté)', () => {
    const s = summarizeGame(game(), CLASSIC_SET)!;
    expect(s).toMatchObject({ id: 'h1', ctx: 'online', n: 2, won: true, rank: 1, ok: 2, bad: 1, shots: 1, spells: 0 });
    expect(s.sunk).toHaveLength(1);
    expect(s.foes).toEqual([{ name: 'Zoé', rank: 2 }]);
    expect(s.left).toBe(cat.pieces.length);
    expect(cleanSummary(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it('« sauvé de justesse » : mes pièces seulement, sans celles retirées par la revanche avec désavantage', () => {
    const all = cat.pieces.map((p) => p.id);
    const s = summarizeGame(game({ hc: { p: 0, ids: all.slice(-2) } }), CLASSIC_SET)!;
    expect(s.left).toBe(cat.pieces.length - 2);
    expect(summarizeGame(game({ hc: { p: 1, ids: all.slice(-2) } }), CLASSIC_SET)!.left).toBe(cat.pieces.length);
  });
  it('Brouillard : seulement en ligne (une ancienne partie robot réglée sur Brouillard n’en avait pas)', () => {
    expect(summarizeGame(game({ gm: 'fog' }), CLASSIC_SET)!.gm).toBe('fog');
    expect(summarizeGame(game({ gm: 'fog', mode: 'bot', win: 0, rank: [0, 1] }), CLASSIC_SET)!.gm).not.toBe('fog');
  });
  it('ignore un seul téléphone ; le robot compte', () => {
    expect(summarizeGame(game({ mode: 'local' }), CLASSIC_SET)).toBeNull();
    expect(summarizeGame(game({ mode: 'bot', win: 1, rank: [1, 0] }), CLASSIC_SET)).toMatchObject({ ctx: 'bot', won: false, rank: 2 });
  });
  it('carrière : fusion sans doublon, plafond, valeur abîmée = vide', () => {
    const a = sum();
    expect(mergeSummaries([a], [a, sum()])).toHaveLength(2);
    const many = Array.from({ length: MAX_CAREER + 5 }, () => sum());
    expect(mergeSummaries(many)).toHaveLength(MAX_CAREER);
    const store = memoryStore();
    saveCareer(store, [a]);
    expect(loadCareer(store).games).toEqual([a]);
    store.data.set(CAREER_KEY, '[1,2');
    expect(loadCareer(store).games).toEqual([]);
    store.data.set(CAREER_KEY, JSON.stringify({ v: 1, games: [a, { ...a, id: 'x', n: 9 }, 5] }));
    expect(loadCareer(store).games).toHaveLength(1);
  });
});

describe('carrière au-delà de 1000 parties : rien ne recule', () => {
  const facts = (games: GameSummary[], archive = emptyArchive()): Facts => ({ games, archive, puzzle: [], tutorialDone: false });
  it('les parties retirées sont cumulées : parties, victoires, XP, séries, succès', () => {
    const games = Array.from({ length: MAX_CAREER + 30 }, (_, i) => sum({ won: i % 7 !== 0, ok: 3, spells: 2, sunk: ['L', 'Carré'], gm: i % 2 ? 'fog' : 'standard' }));
    const merged = mergeCareer(emptyArchive(), games);
    expect(merged.games).toHaveLength(MAX_CAREER);
    expect(merged.archive.games).toBe(30);
    const whole = computeStats(games);
    const split = computeStats(merged.games, merged.archive);
    expect(split).toMatchObject({ games: whole.games, wins: whole.wins, losses: whole.losses, bestStreak: whole.bestStreak, streak: whole.streak, claimsOk: whole.claimsOk, spells: whole.spells, sunk: whole.sunk, shots: whole.shots });
    expect(totalXp(merged.games, merged.archive)).toBe(totalXp(games));
    expect(levelInfo(totalXp(merged.games, merged.archive)).level).toBe(levelInfo(totalXp(games)).level);
    expect(favoriteShape(merged.games, merged.archive)).toEqual(favoriteShape(games));
    expect(favoriteMode(merged.games, merged.archive)?.count).toBe(favoriteMode(games)?.count);
    const a = Object.fromEntries(evaluate(facts(games)).map((x) => [x.def.id, x.progress]));
    const b = Object.fromEntries(evaluate(facts(merged.games, merged.archive)).map((x) => [x.def.id, x.progress]));
    expect(b).toEqual(a);
    // sans l'agrégat, les chiffres reculeraient
    expect(computeStats(merged.games).games).toBeLessThan(whole.games);
  });
  it('enregistrement, relecture, agrégat abîmé ; une partie déjà cumulée n’est pas recomptée', () => {
    const games = Array.from({ length: MAX_CAREER + 3 }, () => sum());
    const store = memoryStore();
    saveCareer(store, games);
    const file = loadCareer(store);
    expect(file.games).toHaveLength(MAX_CAREER);
    expect(file.archive.games).toBe(3);
    expect(cleanArchive(JSON.parse(JSON.stringify(file.archive)))).toEqual(file.archive);
    expect(cleanArchive({ ...file.archive, wins: file.archive.games + 1 })).toBeNull();
    expect(cleanArchive({ ...file.archive, extra: 1 })).toBeNull();
    expect(cleanArchive({ ...file.archive, modes: { nope: 1 } })).toBeNull();
    expect(cleanArchive({ ...file.archive, xp: -1 })).toBeNull();
    const again = mergeCareer(file.archive, file.games, games.slice(0, 3));
    expect(again.archive.games).toBe(3);
    expect(again.games).toHaveLength(MAX_CAREER);
    expect(foldGame(emptyArchive(), sum({ won: false })).tailStreak).toBe(0);
  });
});

describe('avatar (modèle)', () => {
  it('sanitize tolérant, parse strict, code compact aller-retour', () => {
    expect(sanitizeAvatar(null)).toEqual(DEFAULT_AVATAR);
    expect(sanitizeAvatar({ species: 'dragon', eyes: 'etoiles' })).toMatchObject({ species: DEFAULT_AVATAR.species, eyes: 'etoiles' });
    expect(parseAvatar({ ...DEFAULT_AVATAR })).toEqual(DEFAULT_AVATAR);
    expect(parseAvatar({ ...DEFAULT_AVATAR, eyes: 'x' })).toBeNull();
    expect(parseAvatar({ ...DEFAULT_AVATAR, extra: 'a' })).toBeNull();
    let s = 1;
    const a = randomAvatar(() => (s = (s * 16807) % 2147483647) / 2147483647);
    expect(avatarFromCode(avatarToCode(a))).toEqual(a);
    expect(avatarFromCode([1, 2])).toBeNull();
    expect(avatarFromCode(avatarToCode(a).map(() => 999))).toBeNull();
  });
});

describe('profil enregistré', () => {
  it('valeur abîmée, ancienne ou inconnue : profil par défaut, jamais de plantage', () => {
    const store = memoryStore();
    expect(loadProfile(store)).toEqual(defaultProfile());
    for (const bad of ['{pas du json', 'null', '[]', '{"v":0}', '{"v":1,"avatar":5,"title":9,"cry":{},"accent":"red","frame":"zzz","banner":null,"featured":"a"}', 'x'.repeat(50_000)]) {
      store.data.set(PROFILE_KEY, bad);
      expect(() => loadProfile(store)).not.toThrow();
      const p = loadProfile(store);
      expect(p.avatar).toEqual(DEFAULT_AVATAR);
      expect(p.frame).toBe('simple');
      expect(p.featured).toEqual([]);
    }
    const broken: KeyValueStore = { getItem: () => { throw new Error('bloqué'); }, setItem: () => { throw new Error('plein'); }, removeItem: () => undefined };
    expect(loadProfile(broken)).toEqual(defaultProfile());
    expect(loadProfileView(memoryStore()).level.level).toBe(1);
  });
  it('cri de guerre borné à 40 caractères, succès en avant filtrés', () => {
    const p = cleanProfile({ ...defaultProfile(), cry: 'x'.repeat(100), featured: ['first-win', 'first-win', 'nope', 'wins-10', 'streak-3', 'games-10'] });
    expect(p.cry).toHaveLength(40);
    expect(p.featured).toEqual(['first-win', 'wins-10', 'streak-3']);
  });
  it('un cosmétique non débloqué est remplacé par la valeur de départ', () => {
    const store = memoryStore();
    store.data.set(PROFILE_KEY, JSON.stringify({ ...defaultProfile(), frame: 'or', banner: 'legende', title: 'fleau', featured: ['wins-100'] }));
    const v = loadProfileView(store);
    expect(v.profile).toMatchObject({ frame: 'simple', banner: 'quadrille', title: 'matelot', featured: [] });
  });
  it('contraste du texte sur chaque couleur d’accent', () => {
    for (const a of ACCENTS) expect(contrastRatio(a.hex, inkOn(a.hex)), a.name).toBeGreaterThanOrEqual(4.5);
  });
});

describe('profil public', () => {
  const pub = (): PublicProfile => buildPublicProfile({ ...defaultProfile(), cry: 'À l’abordage !', featured: ['first-win', 'wins-10'], frame: 'or', banner: 'vagues', title: 'loup', accent: ACCENTS[3].hex }, 'Loann', 7, 12, 4);
  it('sérialisation compacte et aller-retour', () => {
    const p = pub();
    const raw = serializePublicProfile(p);
    expect(raw.length).toBeLessThan(400);
    expect(parsePublicProfile(raw)).toEqual(p);
    expect(parsePublicProfile(JSON.parse(raw))).toEqual(p);
  });
  it('validation stricte : types, longueurs, ids, bornes, clés en trop', () => {
    const w = JSON.parse(serializePublicProfile(pub())) as Record<string, unknown>;
    const bad = (patch: Record<string, unknown>) => expect(parsePublicProfile({ ...w, ...patch }), JSON.stringify(patch)).toBeNull();
    bad({ v: 2 });
    bad({ a: [1, 2, 3] });
    bad({ b: 3 });
    bad({ k: 3 });
    bad({ s: [3] });
    bad({ n: '' });
    bad({ n: 'x'.repeat(21) });
    bad({ n: 'a\u0007b' });
    bad({ n: ' Loann' });
    bad({ c: 'y'.repeat(41) });
    bad({ c: 'a\nb' });
    bad({ l: 0 });
    bad({ l: 100 });
    bad({ l: 1.5 });
    bad({ w: -1 });
    bad({ d: 100_001 });
    bad({ w: '3' });
    bad({ s: ['first-win', 'first-win'] });
    bad({ s: ['a', 'b', 'c', 'd'] });
    bad({ extra: 1 });
    expect(parsePublicProfile({ ...w, c: '' })).not.toBeNull();
    expect(parsePublicProfile('{pas json')).toBeNull();
    expect(parsePublicProfile('x'.repeat(5000))).toBeNull();
    expect(parsePublicProfile(null)).toBeNull();
    expect(parsePublicProfile([])).toBeNull();
    const { n: _n, ...sansNom } = w;
    void _n;
    expect(parsePublicProfile(sansNom)).toBeNull();
  });
  it('refuse les caractères bidirectionnels, sans chasse et séparateurs dans les noms et les cris', () => {
    const w = JSON.parse(serializePublicProfile(pub())) as Record<string, unknown>;
    for (const ch of ['\u202e', '\u202a', '\u2066', '\u2069', '\u200b', '\u200f', '\u2028', '\u2029', '\ufffe', '\uffff']) {
      expect(parsePublicProfile({ ...w, n: `Lo${ch}ann` }), `nom ${ch.charCodeAt(0).toString(16)}`).toBeNull();
      expect(parsePublicProfile({ ...w, c: `Hop${ch}` }), `cri ${ch.charCodeAt(0).toString(16)}`).toBeNull();
    }
    expect(cleanProfile({ ...defaultProfile(), cry: 'a\u202eb' }).cry).toBe('a b');
    const good = JSON.parse(exportToJson(buildExport(memoryStore(), 'Zoé', 1))) as Record<string, unknown>;
    expect(parseProfileImport(JSON.stringify({ ...good, name: 'Zo\u202ee' })).ok).toBe(false);
    expect(parseProfileImport(JSON.stringify({ ...good, profile: { ...(good.profile as object), cry: 'x\u200by' } })).ok).toBe(false);
  });
  it('buildPublicProfile borne les valeurs', () => {
    const p = buildPublicProfile(defaultProfile(), '   ', 500, -3, 1e9);
    expect(p).toMatchObject({ name: 'Joueur', level: 99, wins: 0, losses: 100_000 });
  });
});

describe('export et import du profil', () => {
  it('aller-retour : profil remplacé, carrière et succès fusionnés, rien annoncé de nouveau', () => {
    const a = memoryStore();
    saveCareer(a, Array.from({ length: 11 }, () => sum()));
    checkAchievements(a);
    const prof = { ...defaultProfile(), cry: 'Salut', frame: 'bronze', featured: ['wins-10'], avatar: randomAvatar(() => 0.3) };
    a.data.set(PROFILE_KEY, JSON.stringify(prof));
    const text = exportToJson(buildExport(a, 'Loann', 123));
    const r = parseProfileImport(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = memoryStore();
    saveCareer(b, [sum()]);
    expect(applyImport(b, r.data).name).toBe('Loann');
    expect(loadCareer(b).games).toHaveLength(12);
    const v = loadProfileView(b);
    expect(v.profile).toMatchObject({ cry: 'Salut', frame: 'bronze', featured: ['wins-10'] });
    expect(v.newly).toEqual([]);
    expect(v.states.find((s) => s.def.id === 'wins-10')!.unlocked).toBe(true);
  });
  it('un succès dont la carrière ne justifie pas la date est ignoré à l’import ; l’échec d’écriture est signalé', () => {
    const good = JSON.parse(exportToJson(buildExport(memoryStore(), 'Zoé', 1))) as Record<string, unknown>;
    const forged = { ...good, achievements: { v: 1, unlocked: { 'wins-250': 5, 'first-win': 7 }, announced: [], seeded: true }, career: [sum()] };
    const r = parseProfileImport(JSON.stringify(forged));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const store = memoryStore();
    const out = applyImport(store, r.data);
    expect(out.saved).toBe(true);
    const mem = JSON.parse(store.data.get(ACH_KEY) as string) as { unlocked: Record<string, number> };
    expect(mem.unlocked['wins-250']).toBeUndefined();
    expect(mem.unlocked['first-win']).toBeDefined();
    const v = loadProfileView(store);
    expect(v.states.find((x) => x.def.id === 'wins-250')!.unlocked).toBe(false);
    const full: KeyValueStore = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => undefined };
    expect(applyImport(full, r.data).saved).toBe(false);
  });
  it('mémoire de succès mal formée : refus avec message, sans exception', () => {
    const good = JSON.parse(exportToJson(buildExport(memoryStore(), 'Zoé', 1))) as Record<string, unknown>;
    for (const achievements of [
      { v: 1, unlocked: null, announced: [], seeded: true },
      { v: 1, unlocked: [], announced: [], seeded: true },
      { v: 1, unlocked: {}, announced: [], seeded: 'oui' },
      { v: 1, unlocked: {}, announced: 'x', seeded: true },
      null,
      5,
    ]) {
      let r: ReturnType<typeof parseProfileImport> | undefined;
      expect(() => { r = parseProfileImport(JSON.stringify({ ...good, achievements })); }).not.toThrow();
      expect(r?.ok).toBe(false);
    }
    expect(parseProfileImport(JSON.stringify({ ...good, archive: { games: 1 } })).ok).toBe(false);
  });
  it('la taille max à l’import ne dépasse pas celle que loadCareer relit', () => {
    expect(MAX_IMPORT_CHARS).toBeLessThanOrEqual(MAX_CAREER_CHARS);
    const store = memoryStore();
    store.data.set(CAREER_KEY, 'x'.repeat(MAX_CAREER_CHARS + 1));
    expect(loadCareer(store).games).toEqual([]);
  });
  it('refuse tout fichier invalide avec un message', () => {
    const good = JSON.parse(exportToJson(buildExport(memoryStore(), 'Zoé', 1))) as Record<string, unknown>;
    const err = (x: unknown) => {
      const r = parseProfileImport(typeof x === 'string' ? x : JSON.stringify(x));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
    };
    err('');
    err('pas du json');
    err('[]');
    err({ ...good, kind: 'autre' });
    err({ ...good, v: 2 });
    err({ ...good, extra: 1 });
    err({ ...good, at: 'hier' });
    err({ ...good, name: 'x'.repeat(30) });
    err({ ...good, profile: { ...(good.profile as object), frame: 'zzz' } });
    err({ ...good, profile: { ...(good.profile as object), extra: 1 } });
    err({ ...good, achievements: { v: 1, unlocked: { nope: 5 }, announced: [], seeded: true } });
    err({ ...good, career: [{ id: 'a' }] });
    err({ ...good, career: [sum(), { ...sum(), id: 'dup' }, { ...sum(), id: 'dup' }] });
    err('x'.repeat(2_000_000));
    expect(parseProfileImport(JSON.stringify(good)).ok).toBe(true);
  });
});

describe('profil public reçu : tolérance aux identifiants inconnus et aux noms tronqués', () => {
  const pub = (): PublicProfile => buildPublicProfile({ ...defaultProfile(), cry: 'Cri', featured: ['first-win', 'wins-10'] }, 'Loann', 7, 12, 4);
  it('un identifiant de cosmétique, d’accent ou de succès inconnu prend la valeur par défaut, le reste est gardé', () => {
    const w = JSON.parse(serializePublicProfile(pub())) as Record<string, unknown>;
    const got = parsePublicProfile({ ...w, f: 'futur', b: 'futur', t: 'futur', k: '#123456', s: ['first-win', 'succes-du-futur'] });
    expect(got).not.toBeNull();
    expect(got).toMatchObject({ frame: defaultProfile().frame, banner: defaultProfile().banner, title: defaultProfile().title, accent: defaultProfile().accent, featured: ['first-win'] });
    expect(got?.name).toBe(pub().name);
    expect(got?.level).toBe(pub().level);
  });
  it('le reste de la validation reste strict (type, bornes, doublons)', () => {
    const w = JSON.parse(serializePublicProfile(pub())) as Record<string, unknown>;
    expect(parsePublicProfile({ ...w, f: 3 })).toBeNull();
    expect(parsePublicProfile({ ...w, s: ['succes-du-futur', 'succes-du-futur'] })).toBeNull();
    expect(parsePublicProfile({ ...w, l: 0, f: 'futur' })).toBeNull();
  });
  it('un nom coupé sur une espace est tronqué puis nettoyé : le profil envoyé n’est pas refusé', () => {
    const name = `${'A'.repeat(19)} Bravo`; // la coupe à 20 tombe juste après l'espace
    const pp = buildPublicProfile(defaultProfile(), name, 3, 1, 1);
    expect(pp.name).toBe('A'.repeat(19));
    expect(parsePublicProfile(serializePublicProfile(pp))).toEqual(pp);
    expect(cleanName(name)).toBe('A'.repeat(19));
  });
});
