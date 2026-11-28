/** Parties en ligne publiées, logique pure : annonces non fiables, annuaire, codes privés, recherche aléatoire, débit. */
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../engine';
import { DEFAULT_AVATAR } from './avatar';
import {
  AD_IDLE_MS,
  AD_MAX_WAIT_MS,
  AD_SKEW_MS,
  CODE_ALPHABET,
  MAX_AD_JSON,
  NO_FILTER,
  RateLimiter,
  adIsIdle,
  adIsLive,
  codeOfRoomKey,
  compareAds,
  decideSeek,
  filterAds,
  freeSeats,
  gridBucket,
  isRoomKey,
  isSeatKey,
  newPrivateCode,
  newRoomKey,
  newSeatKey,
  normalizeCode,
  parseAd,
  parseSeeker,
  readDirectory,
  readSeekers,
  roomKeyOfCode,
  serializeAd,
  serializeSeeker,
  waitLabel,
  type GameAd,
  type Seeker,
} from './lobby';
import { serializePublicProfile } from './profile';
import { defaultPublicProfile } from './versus';

const FP = '0123456789abcdef';
const NOW = 1_800_000_000_000;

function ad(over: Partial<GameAd> = {}): GameAd {
  return {
    room: 'r00000000000000aa',
    fp: FP,
    name: 'La flotte de Léa',
    seats: 3,
    players: [{ name: 'Léa', avatar: { ...DEFAULT_AVATAR }, level: 4 }],
    host: defaultPublicProfile('Léa'),
    since: NOW - 60_000,
    at: NOW - 30_000,
    mode: 'standard',
    grid: 10,
    set: { name: 'Classique', pieces: 12, cells: 40, hash: 'aaaaaaaaaaaaaaaa' },
    spells: 0,
    limit: 0,
    auto: false,
    ...over,
  };
}
const wire = (over: Partial<GameAd> = {}) => serializeAd(ad(over));
/** Modifie la forme sérialisée (pour fabriquer des annonces qu'aucun téléphone honnête n'enverrait). */
const tamper = (patch: Record<string, unknown>, remove: string[] = []) => {
  const o = JSON.parse(wire()) as Record<string, unknown>;
  Object.assign(o, patch);
  for (const k of remove) delete o[k];
  return JSON.stringify(o);
};

describe('annonce : aller-retour et lecture stricte', () => {
  it('une annonce honnête survit à l’aller-retour', () => {
    const a = ad({ players: [{ name: 'Léa', avatar: { ...DEFAULT_AVATAR }, level: 4 }, { name: 'Bo', avatar: null, level: 1 }], spells: 12, limit: 60, mode: 'fog', grid: 12, auto: true });
    expect(parseAd(serializeAd(a))).toEqual(a);
    expect(serializeAd(a).length).toBeLessThan(MAX_AD_JSON);
  });

  it('refuse tout ce qui n’a pas exactement la bonne forme', () => {
    for (const bad of [null, 42, {}, [], '', 'pas du json', '[]', 'null', '"texte"', JSON.stringify({ v: 1 })]) expect(parseAd(bad)).toBeNull();
    expect(parseAd(tamper({ extra: 1 }))).toBeNull(); // clé en trop
    expect(parseAd(tamper({}, ['sh']))).toBeNull(); // clé manquante
    expect(parseAd(tamper({ v: 2 }))).toBeNull();
    expect(parseAd(tamper({ __proto__: { x: 1 } }))).not.toBeNull(); // sans effet : ce n'est pas une clé propre
    expect(parseAd('x'.repeat(MAX_AD_JSON + 1))).toBeNull();
  });

  it('refuse les types et les bornes invalides', () => {
    const cases: Record<string, unknown>[] = [
      { r: 'pas-une-cle' }, { r: 'r123' }, { r: 42 }, { f: 'XYZ' }, { f: 42 },
      { n: 42 }, { n: 'x'.repeat(200) },
      { s: 1 }, { s: 5 }, { s: 2.5 }, { s: '3' },
      { p: [] }, { p: 'Léa' }, { p: [['A', null, 1], ['B', null, 1], ['C', null, 1], ['D', null, 1]] }, // plus de joueurs que de places
      { p: [['Léa', null, 0]] }, { p: [['Léa', null, 100]] }, { p: [['Léa', 'avatar', 1]] }, { p: [['Léa', [999, 999], 1]] }, { p: [[42, null, 1]] }, { p: [['Léa', null]] },
      { h: 42 }, { h: 'x'.repeat(2000) },
      { t: -1 }, { t: 'hier' }, { t: 1.5 }, { a: null }, { a: Infinity },
      { m: 'inconnu' }, { m: 42 }, { g: 5 }, { g: 15 }, { g: 10.5 },
      { sn: 42 }, { sp: 0 }, { sp: 25 }, { sc: 0 }, { sc: 51 }, { sh: 'court' },
      { x: -1 }, { x: 1000 }, { l: 45 }, { l: -30 }, { l: '60' }, { au: 2 }, { au: true },
    ];
    for (const patch of cases) expect(parseAd(tamper(patch)), JSON.stringify(patch)).toBeNull();
  });

  it('nettoie et modère les noms ; un profil du créateur invalide donne la carte par défaut, pas un refus', () => {
    const a = parseAd(tamper({ n: '  Partie de   c0nnards ', p: [['Ducon', null, 3], ['  Bo\u0000b  ', null, 1]], sn: 'jeu de merde', h: '{"faux":1}' }))!;
    expect(a.name).toBe('Partie');
    expect(a.players.map((p) => p.name)).toEqual(['Joueur', 'Bo b']);
    expect(a.set.name).toBe('Jeu de pièces');
    expect(a.host).toBeNull();
  });

  it('le nom porté par le profil du créateur est remplacé par celui, modéré, de la liste des joueurs', () => {
    const a = parseAd(tamper({ h: serializePublicProfile(defaultPublicProfile('Ducon')), p: [['Ducon', null, 1]] }))!;
    expect(a.host?.name).toBe('Joueur');
  });

  it('une balise dans un nom reste du texte (aucun champ n’est jamais interprété comme du HTML)', () => {
    const a = parseAd(tamper({ n: '<b>x</b><script>' }))!;
    expect(a.name).toBe('<b>x</b><script>');
  });

  it('places libres', () => {
    expect(freeSeats(ad({ seats: 4 }))).toBe(3);
    expect(freeSeats(ad({ seats: 2, players: [{ name: 'A', avatar: null, level: 1 }, { name: 'B', avatar: null, level: 1 }] }))).toBe(0);
  });
});

describe('annonce : fraîcheur (heures déclarées par l’auteur, seulement bornées)', () => {
  it('vivante tant qu’elle a une activité de moins de 10 minutes', () => {
    expect(adIsLive(ad(), NOW)).toBe(true);
    expect(adIsLive(ad({ since: NOW - 40 * 60_000, at: NOW - AD_IDLE_MS }), NOW)).toBe(true);
    expect(adIsLive(ad({ since: NOW - 40 * 60_000, at: NOW - AD_IDLE_MS - AD_SKEW_MS - 1 }), NOW)).toBe(false);
    // une vieille partie encore active reste listée
    expect(adIsLive(ad({ since: NOW - 3 * 3_600_000, at: NOW - 5_000 }), NOW)).toBe(true);
  });

  it('ni dans le futur, ni plus ancienne que le plafond, ni active avant d’être publiée', () => {
    expect(adIsLive(ad({ since: NOW + AD_SKEW_MS + 1, at: NOW + AD_SKEW_MS + 1 }), NOW)).toBe(false);
    expect(adIsLive(ad({ at: NOW + AD_SKEW_MS + 1 }), NOW)).toBe(false);
    expect(adIsLive(ad({ since: 0, at: NOW }), NOW)).toBe(false); // « j'attends depuis 1970 » pour passer devant tout le monde
    expect(adIsLive(ad({ since: NOW - AD_MAX_WAIT_MS - 1, at: NOW }), NOW)).toBe(false);
    expect(adIsLive(ad({ since: NOW - 1000, at: NOW - 1000 - AD_SKEW_MS - 1 }), NOW)).toBe(false);
  });

  it('hôte : retrait après 10 minutes sans activité', () => {
    expect(adIsIdle(NOW - AD_IDLE_MS + 1, NOW)).toBe(false);
    expect(adIsIdle(NOW - AD_IDLE_MS, NOW)).toBe(true);
  });
});

describe('annuaire', () => {
  it('trie de la plus ancienne à la plus récente, la clé départage', () => {
    const a = ad({ room: 'r000000000000000b', since: NOW - 5000 });
    const b = ad({ room: 'r000000000000000a', since: NOW - 5000 });
    const c = ad({ room: 'r000000000000000c', since: NOW - 90_000 });
    expect([a, b, c].sort(compareAds).map((x) => x.room)).toEqual([c.room, b.room, a.room]);
    expect(readDirectory([a, b, c].map(serializeAd), FP, NOW).ads.map((x) => x.room)).toEqual([c.room, b.room, a.room]);
  });

  it('écarte l’illisible, le périmé, le privé et les autres versions (comptées à part)', () => {
    const raws = [
      wire(),
      'n’importe quoi',
      42,
      { ad: 'objet' },
      wire({ room: 'r000000000000000d', at: NOW - AD_IDLE_MS - AD_SKEW_MS - 5 }),
      wire({ room: 'r000000000000000e', fp: 'ffffffffffffffff' }),
      wire({ room: roomKeyOfCode('K7Q2') }),
    ];
    const dir = readDirectory(raws, FP, NOW);
    expect(dir.ads.map((x) => x.room)).toEqual(['r00000000000000aa']);
    expect(dir.otherVersion).toBe(1);
  });

  it('deux annonces pour le même canal : une seule est gardée (la plus récemment mise à jour)', () => {
    const dir = readDirectory([wire({ name: 'Ancienne', at: NOW - 60_000 }), wire({ name: 'Nouvelle', at: NOW - 1000 })], FP, NOW);
    expect(dir.ads).toHaveLength(1);
    expect(dir.ads[0].name).toBe('Nouvelle');
  });

  it('borne le nombre d’annonces lues et gardées', () => {
    const many = Array.from({ length: 1000 }, (_, i) => wire({ room: `r${i.toString(16).padStart(16, '0')}`, since: NOW - 1000 - i }));
    const dir = readDirectory(many, FP, NOW);
    expect(dir.ads.length).toBeLessThanOrEqual(100);
  });

  it('filtres : mode, places libres, taille de grille ; l’ordre est gardé', () => {
    const two = [{ name: 'A', avatar: null, level: 1 }, { name: 'B', avatar: null, level: 1 }];
    const list = [
      ad({ room: 'r0000000000000001', mode: 'fog', grid: 6, seats: 4 }),
      ad({ room: 'r0000000000000002', mode: 'standard', grid: 10, seats: 2 }),
      ad({ room: 'r0000000000000003', mode: 'standard', grid: 14, seats: 4, players: two }),
      ad({ room: 'r0000000000000004', mode: 'standard', grid: 10, seats: 2, players: two }), // complète
    ];
    const rooms = (f: Parameters<typeof filterAds>[1]) => filterAds(list, f).map((x) => x.room.slice(-1));
    expect(rooms(NO_FILTER)).toEqual(['1', '2', '3']);
    expect(rooms({ ...NO_FILTER, mode: 'fog' })).toEqual(['1']);
    expect(rooms({ ...NO_FILTER, free: 2 })).toEqual(['1', '3']);
    expect(rooms({ ...NO_FILTER, free: 3 })).toEqual(['1']);
    expect(rooms({ ...NO_FILTER, grid: 'medium' })).toEqual(['2']);
    expect(rooms({ ...NO_FILTER, grid: 'large' })).toEqual(['3']);
    expect([6, 8, 9, 11, 12, 14].map(gridBucket)).toEqual(['small', 'small', 'medium', 'medium', 'large', 'large']);
  });

  it('temps d’attente lisible', () => {
    expect(waitLabel(NOW - 20_000, NOW)).toBe('à l’instant');
    expect(waitLabel(NOW - 3 * 60_000, NOW)).toBe('3 min');
    expect(waitLabel(NOW - 65 * 60_000, NOW)).toBe('1 h 05');
    expect(waitLabel(NOW + 5000, NOW)).toBe('à l’instant'); // horloges décalées
  });
});

describe('codes privés et clés de canal', () => {
  it('4 caractères sans ambiguïté', () => {
    for (const ch of 'ILOSZ0158') expect(CODE_ALPHABET).not.toContain(ch);
    const rng = seededRandom(7);
    for (let i = 0; i < 500; i++) {
      const code = newPrivateCode(rng);
      expect(code).toMatch(/^[A-Z2-9]{4}$/);
      expect(normalizeCode(code)).toBe(code);
    }
    expect(newPrivateCode(() => 0.999999999)).toHaveLength(4);
    expect(newPrivateCode()).toMatch(/^[A-Z2-9]{4}$/);
  });

  it('saisie tolérante (minuscules, espaces, tirets), refus du reste', () => {
    expect(normalizeCode(' k7q2 ')).toBe('K7Q2');
    expect(normalizeCode('k7-q2')).toBe('K7Q2');
    expect(normalizeCode('K7Q')).toBeNull();
    expect(normalizeCode('K7Q22')).toBeNull();
    expect(normalizeCode('K0Q2')).toBeNull(); // le zéro n'existe pas dans les codes
    expect(normalizeCode('K7Q<')).toBeNull();
    expect(normalizeCode(42)).toBeNull();
    expect(normalizeCode('x'.repeat(100))).toBeNull();
  });

  it('clés : publique, privée (code), reprise d’une place (secrète, 96 bits)', () => {
    const pub = newRoomKey();
    expect(isRoomKey(pub)).toBe(true);
    expect(codeOfRoomKey(pub)).toBeNull();
    const priv = roomKeyOfCode('K7Q2');
    expect(isRoomKey(priv)).toBe(true);
    expect(codeOfRoomKey(priv)).toBe('K7Q2');
    const seat = newSeatKey();
    expect(isSeatKey(seat)).toBe(true);
    expect(seat).toHaveLength(25);
    expect(isRoomKey(seat)).toBe(false);
    expect(isSeatKey(pub)).toBe(false);
    for (const bad of ['', 'r', 'cK0Q2', 'cK7Q', 'r' + 'g'.repeat(16), 42, null, 'room:x']) expect(isRoomKey(bad)).toBe(false);
    expect(new Set(Array.from({ length: 50 }, newSeatKey)).size).toBe(50);
  });
});

describe('recherche aléatoire : decideSeek', () => {
  const A = '1111111111111111';
  const B = '2222222222222222';
  const C = '3333333333333333';
  const seekers = (...ids: string[]): Seeker[] => ids.map((id) => ({ id, fp: FP }));
  const none = new Set<string>();

  it('rejoint la partie publique qui attend depuis le plus longtemps, quels que soient ses réglages', () => {
    const old = ad({ room: 'r0000000000000002', since: NOW - 300_000, mode: 'ammo', grid: 14 });
    const recent = ad({ room: 'r0000000000000001', since: NOW - 10_000 });
    expect(decideSeek({ me: A, fp: FP, ads: [recent, old], seekers: seekers(A, B), excluded: none, hosting: null })).toEqual({ do: 'join', ad: old });
  });

  it('ignore les parties complètes, écartées ou d’une autre version', () => {
    const full = ad({ room: 'r0000000000000001', since: NOW - 900_000, seats: 2, players: [{ name: 'A', avatar: null, level: 1 }, { name: 'B', avatar: null, level: 1 }] });
    const other = ad({ room: 'r0000000000000002', since: NOW - 800_000, fp: 'ffffffffffffffff' });
    const refused = ad({ room: 'r0000000000000003', since: NOW - 700_000 });
    const ok = ad({ room: 'r0000000000000004', since: NOW - 1000 });
    expect(decideSeek({ me: A, fp: FP, ads: [full, other, refused, ok], seekers: [], excluded: new Set([refused.room]), hosting: null })).toEqual({ do: 'join', ad: ok });
    expect(decideSeek({ me: A, fp: FP, ads: [full, other, refused], seekers: [], excluded: new Set([refused.room]), hosting: null })).toEqual({ do: 'wait' });
  });

  it('seul dans la file : attend', () => {
    expect(decideSeek({ me: A, fp: FP, ads: [], seekers: seekers(A), excluded: none, hosting: null })).toEqual({ do: 'wait' });
    expect(decideSeek({ me: A, fp: FP, ads: [], seekers: [], excluded: none, hosting: null })).toEqual({ do: 'wait' });
  });

  it('deux chercheurs : un seul devient hôte, et les deux téléphones sont d’accord sur lequel', () => {
    const view = seekers(B, A);
    expect(decideSeek({ me: A, fp: FP, ads: [], seekers: view, excluded: none, hosting: null })).toEqual({ do: 'host' });
    expect(decideSeek({ me: B, fp: FP, ads: [], seekers: view, excluded: none, hosting: null })).toEqual({ do: 'wait' });
    // à trois : toujours un seul hôte
    const three = seekers(C, B, A);
    expect([A, B, C].map((me) => decideSeek({ me, fp: FP, ads: [], seekers: three, excluded: none, hosting: null }).do)).toEqual(['host', 'wait', 'wait']);
  });

  it('un chercheur d’une autre version ne compte pas', () => {
    expect(decideSeek({ me: A, fp: FP, ads: [], seekers: [{ id: A, fp: FP }, { id: B, fp: 'ffffffffffffffff' }], excluded: none, hosting: null })).toEqual({ do: 'wait' });
  });

  it('une partie publiée pendant l’attente est rejointe, même par celui qui allait devenir hôte', () => {
    const x = ad();
    expect(decideSeek({ me: A, fp: FP, ads: [x], seekers: seekers(A, B), excluded: none, hosting: null })).toEqual({ do: 'join', ad: x });
    expect(decideSeek({ me: B, fp: FP, ads: [x], seekers: seekers(A, B), excluded: none, hosting: null })).toEqual({ do: 'join', ad: x });
  });

  it('deux parties provisoires publiées en même temps : une seule cède (ordre total), jamais les deux', () => {
    const mineA = { room: 'r000000000000000a', since: NOW - 1000, guests: 0 };
    const mineB = { room: 'r000000000000000b', since: NOW - 1000, guests: 0 };
    const adA = ad({ room: mineA.room, since: mineA.since, seats: 2, auto: true });
    const adB = ad({ room: mineB.room, since: mineB.since, seats: 2, auto: true });
    const a = decideSeek({ me: A, fp: FP, ads: [adA, adB], seekers: [], excluded: none, hosting: mineA });
    const b = decideSeek({ me: B, fp: FP, ads: [adA, adB], seekers: [], excluded: none, hosting: mineB });
    expect(a).toEqual({ do: 'wait' }); // la sienne passe avant : il reste hôte
    expect(b).toEqual({ do: 'yield', ad: adA });
    // heures différentes : la plus ancienne reste
    const older = { ...mineB, since: NOW - 9000 };
    expect(decideSeek({ me: B, fp: FP, ads: [adA], seekers: [], excluded: none, hosting: older })).toEqual({ do: 'wait' });
    expect(decideSeek({ me: A, fp: FP, ads: [ad({ room: older.room, since: older.since })], seekers: [], excluded: none, hosting: mineA }).do).toBe('yield');
  });

  it('un hôte provisoire déjà rejoint ne cède plus', () => {
    const mine = { room: 'r000000000000000b', since: NOW - 1000, guests: 1 };
    expect(decideSeek({ me: B, fp: FP, ads: [ad({ since: NOW - 900_000 })], seekers: [], excluded: none, hosting: mine })).toEqual({ do: 'wait' });
  });

  it('course entre deux chercheurs et une publication : tous visent la même partie, l’hôte tranchera', () => {
    const published = ad({ room: 'r0000000000000009', seats: 2, since: NOW - 2000 });
    const view = seekers(A, B);
    const da = decideSeek({ me: A, fp: FP, ads: [published], seekers: view, excluded: none, hosting: null });
    const db = decideSeek({ me: B, fp: FP, ads: [published], seekers: view, excluded: none, hosting: null });
    expect(da).toEqual({ do: 'join', ad: published });
    expect(db).toEqual({ do: 'join', ad: published });
    // le perdant (refus « complet ») écarte cette partie et se retrouve seul : il attend, sans boucler dessus
    expect(decideSeek({ me: B, fp: FP, ads: [published], seekers: seekers(B), excluded: new Set([published.room]), hosting: null })).toEqual({ do: 'wait' });
  });

  it('file : lecture stricte des chercheurs', () => {
    const s = { id: A, fp: FP };
    expect(parseSeeker(serializeSeeker(s))).toEqual(s);
    for (const bad of [null, 42, '{}', 'x', JSON.stringify({ v: 1, i: 'court', f: FP }), JSON.stringify({ v: 1, i: A, f: FP, x: 1 }), JSON.stringify({ v: 2, i: A, f: FP }), 'y'.repeat(500)]) expect(parseSeeker(bad)).toBeNull();
    expect(readSeekers([serializeSeeker(s), serializeSeeker(s), 'faux', serializeSeeker({ id: B, fp: FP })]).map((x) => x.id).sort()).toEqual([A, B]);
  });
});

describe('limite de débit', () => {
  it('une rafale, puis un jeton par intervalle', () => {
    const l = new RateLimiter(3, 1000);
    expect([l.allow('a', 0), l.allow('a', 0), l.allow('a', 0), l.allow('a', 0)]).toEqual([true, true, true, false]);
    expect(l.waitMs('a', 0)).toBe(1000);
    expect(l.allow('a', 999)).toBe(false);
    expect(l.allow('a', 1000)).toBe(true);
    expect(l.allow('b', 0)).toBe(true); // chaque clé a sa réserve
    expect(l.waitMs('inconnue', 0)).toBe(0);
  });

  it('ne dépasse jamais la rafale, même après une longue pause, et borne sa mémoire', () => {
    const l = new RateLimiter(2, 100, 10);
    l.allow('a', 0);
    expect([l.allow('a', 1_000_000), l.allow('a', 1_000_000), l.allow('a', 1_000_000)]).toEqual([true, true, false]);
    for (let i = 0; i < 1000; i++) l.allow(`k${i}`, 0);
    expect((l as unknown as { buckets: Map<string, unknown> }).buckets.size).toBeLessThanOrEqual(10);
  });

  it('présence : 3 d’affilée puis un toutes les 11 s ne font jamais plus de 5 appels par fenêtre de 30 s', () => {
    const l = new RateLimiter(3, 11_000);
    const sent: number[] = [];
    for (let t = 0; t <= 300_000; t += 100) if (l.allow('p', t)) sent.push(t);
    for (const start of sent) expect(sent.filter((t) => t >= start && t < start + 30_000).length).toBeLessThanOrEqual(5);
  });
});
