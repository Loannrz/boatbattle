/**
 * Parties en ligne publiées, de bout en bout sans navigateur : vraies sessions, vrai hub en étoile,
 * point de rencontre local (LocalBackend sur un bus en mémoire) et faux liens WebRTC.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASSIC_SET, TRIANGLES_SET } from '../config/pieces';
import { DEFAULT_SPELL_CONFIG, catalogOf, randomPlacement, seededRandom } from '../engine';
import { AD_IDLE_MS, codeOfRoomKey, isSeatKey, randomHex, roomKeyOfCode, serializeAd, type GameAd } from '../game/lobby';
import { appFingerprint } from '../game/protocol';
import type { PlayerSession } from '../game/session';
import type { LobbyBackend } from './lobby/backend';
import { LocalBackend, createMemoryBuses } from './lobby/localBackend';
import { HostGame, RandomSearch, Reconnector, askAd, buildAd, createGuestSession, createHostSession, joinHost, watchLobby, type HostSetup, type OnlineDeps, type SearchResult } from './online';
import type { RtcLink } from './peer';
import type { IceWire } from './signal';

// ---------- faux liens WebRTC ----------

/** Lien factice : l'« offre » porte un identifiant, la « réponse » aussi ; les deux bouts s'ouvrent quand la réponse est lue. */
class FakeRtc implements RtcLink {
  static byId = new Map<string, FakeRtc>();
  /** Si vrai, la liaison ne s'ouvre jamais (réseaux qui bloquent). */
  static blocked = false;
  static made = 0;
  id = randomHex(16);
  peer: FakeRtc | null = null;
  connected = false;
  dead = false;
  candidates: IceWire[] = [];
  onMessage: ((text: string) => void) | null = null;
  onStatus: ((connected: boolean) => void) | null = null;
  onCandidate: ((c: IceWire) => void) | null = null;
  onDead: (() => void) | null = null;

  constructor() {
    FakeRtc.made++;
    FakeRtc.byId.set(this.id, this);
  }
  private sdp(kind: string): string {
    return `v=0\r\no=- ${this.id} 2 IN IP4 127.0.0.1\r\ns=${kind}\r\n`;
  }
  private static idOf(sdp: string): string {
    return /o=- ([0-9a-f]{16}) /.exec(sdp)?.[1] ?? '';
  }
  private trickle(): void {
    setTimeout(() => !this.dead && this.onCandidate?.({ candidate: `candidate:1 1 udp 2122260223 192.0.2.${FakeRtc.made % 250} 5000 typ host`, sdpMid: '0', sdpMLineIndex: 0 }), 0);
  }
  async createOffer(): Promise<string> {
    this.trickle();
    return this.sdp('offer');
  }
  async acceptOffer(sdp: string): Promise<string> {
    const other = FakeRtc.byId.get(FakeRtc.idOf(sdp));
    if (!other) throw new Error('offre inconnue');
    this.peer = other;
    this.trickle();
    return this.sdp('answer');
  }
  async acceptAnswer(sdp: string): Promise<void> {
    const other = FakeRtc.byId.get(FakeRtc.idOf(sdp));
    if (!other || other.peer !== this) throw new Error('réponse inconnue');
    this.peer = other;
    if (FakeRtc.blocked) return;
    setTimeout(() => {
      if (this.dead || other.dead) return;
      this.connected = true;
      other.connected = true;
      this.onStatus?.(true);
      other.onStatus?.(true);
    }, 0);
  }
  addCandidates(list: IceWire[]): void {
    this.candidates.push(...list);
  }
  sendRaw(text: string): boolean {
    const p = this.peer;
    if (!this.connected || !p) return false;
    setTimeout(() => p.connected && p.onMessage?.(text), 0);
    return true;
  }
  close(): void {
    if (this.dead) return;
    this.dead = true;
    const was = this.connected;
    this.connected = false;
    if (was) this.onStatus?.(false);
    this.onDead?.();
    const p = this.peer;
    if (p && !p.dead) setTimeout(() => p.close(), 0);
  }
}

// ---------- montage ----------

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
async function until(cond: () => boolean, what = 'condition', ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`délai dépassé : ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}
const settle = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await tick();
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanups.splice(0).reverse()) f();
  FakeRtc.byId.clear();
  FakeRtc.blocked = false;
  vi.useRealTimers();
});

interface World {
  backend(): LocalBackend;
  deps(b?: LobbyBackend): OnlineDeps;
  now: { t: number };
}

function world(): World {
  const buses = createMemoryBuses();
  const now = { t: 1_800_000_000_000 };
  const backend = () => {
    const b = new LocalBackend(buses.connect(), { presenceBurst: 1000, presenceRefillMs: 1 });
    cleanups.push(() => b.dispose());
    return b;
  };
  return {
    backend,
    now,
    deps: (b = backend()) => ({ backend: b, makeLink: async () => new FakeRtc(), now: () => now.t, answerTimeoutMs: 250, openTimeoutMs: 600 }),
  };
}

const cfg = { ...DEFAULT_SPELL_CONFIG };
const setup = (over: Partial<HostSetup> = {}): HostSetup => ({ name: 'Hôte', gameName: 'La flotte de l’hôte', seats: 3, pub: true, set: CLASSIC_SET, cfg, limit: 0, mode: 'standard', ...over });

function host(w: World, over: Partial<HostSetup> = {}, countdownMs = 20): HostGame {
  const deps = w.deps();
  const game = new HostGame(deps, createHostSession(setup(over), null, '', w.now.t), countdownMs, 15);
  cleanups.push(() => game.dispose());
  game.room.publish();
  return game;
}

/** Un invité regarde la liste et rejoint la partie `room` ; rend sa session et le résultat. */
async function join(w: World, name: string, room: string, backend = w.backend()) {
  const watch = watchLobby(backend, () => undefined, () => w.now.t);
  let ad: GameAd | undefined;
  await until(() => !!(ad = watch.view().ads.find((a) => a.room === room)), `annonce ${room} visible`);
  watch.stop();
  const session = createGuestSession(name, ad!, null, '');
  const result = await joinHost({ ...w.deps(backend), session, key: room, re: false }).done;
  if (result.ok) cleanups.push(() => result.hub.close());
  return { session, result, backend, ad: ad! };
}

const listed = async (w: World, backend = w.backend()) => {
  const watch = watchLobby(backend, () => undefined, () => w.now.t);
  await settle();
  const view = watch.view();
  watch.stop();
  return view;
};

function place(sessions: PlayerSession[]): void {
  sessions.forEach((s, i) => {
    s.setPlacement(randomPlacement(catalogOf(s.state.pieceSet!), { random: seededRandom(20 + i) }));
    expect(s.markReady()).toBe(true);
  });
}

// ---------- publier, lister, rejoindre ----------

describe('publier et lister', () => {
  it('une partie publique apparaît dans la liste avec sa fiche ; une partie privée n’y est jamais', async () => {
    const w = world();
    const pub = host(w, { gameName: 'Publique', seats: 4, mode: 'race3', limit: 60 });
    const priv = host(w, { gameName: 'Privée', pub: false });
    const view = await listed(w);
    expect(view.status).toBe('online');
    expect(view.ads.map((a) => a.name)).toEqual(['Publique']);
    const ad = view.ads[0];
    expect(ad).toMatchObject({ room: pub.session.state.room!.key, seats: 4, mode: 'race3', limit: 60, grid: 10, spells: 0, auto: false, fp: appFingerprint() });
    expect(ad.players.map((p) => p.name)).toEqual(['Hôte']);
    expect(ad.set).toMatchObject({ name: 'Classique', pieces: 12 });
    expect(codeOfRoomKey(priv.session.state.room!.key)).toMatch(/^[A-Z2-9]{4}$/);
    expect(priv.room.code).toBe(codeOfRoomKey(priv.session.state.room!.key));
    expect(pub.room.code).toBeNull();
  });

  it('la liste est en direct : arrivée d’un joueur, puis annulation de la publication', async () => {
    const w = world();
    const viewer = w.backend();
    let changes = 0;
    const watch = watchLobby(viewer, () => changes++, () => w.now.t);
    await settle();
    expect(watch.view().ads).toHaveLength(0);
    const game = host(w, { seats: 3 });
    await until(() => watch.view().ads.length === 1, 'annonce visible');
    const g = await join(w, 'Bo', game.session.state.room!.key);
    expect(g.result.ok).toBe(true);
    await until(() => watch.view().ads[0]?.players[1]?.name === 'Bo', 'compteur 2/3 avec le nom du joueur');
    expect(watch.view().ads[0].players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    game.dispose(); // « Annuler la publication »
    await until(() => watch.view().ads.length === 0, 'annonce retirée');
    expect(changes).toBeGreaterThan(2);
    watch.stop();
  });

  it('le créateur ferme l’onglet : sa partie disparaît de la liste', async () => {
    const w = world();
    const hostBackend = w.backend();
    const game = new HostGame(w.deps(hostBackend), createHostSession(setup(), null, '', w.now.t), 20, 15);
    cleanups.push(() => game.dispose());
    game.room.publish();
    const viewer = w.backend();
    const watch = watchLobby(viewer, () => undefined, () => w.now.t);
    await until(() => watch.view().ads.length === 1, 'annonce visible');
    hostBackend.dispose(); // l'onglet part sans rien annuler
    await until(() => watch.view().ads.length === 0, 'annonce disparue');
    watch.stop();
  });
});

describe('rejoindre', () => {
  it('l’invité est accueilli : place, jeton, clé secrète de reprise ; l’hôte voit le joueur', async () => {
    const w = world();
    const game = host(w);
    const { session, result } = await join(w, 'Bo', game.session.state.room!.key);
    expect(result.ok).toBe(true);
    await settle();
    expect(session.state.me).toBe(1);
    expect(session.state.players[1].token).toBeTruthy();
    expect(isSeatKey(session.state.room!.seat)).toBe(true);
    expect(session.state.room!.seat).toBe(game.session.state.players[1].rk);
    expect(session.state.room!.seat).not.toBe(session.state.room!.key);
    expect(game.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    expect(session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    expect(session.state.room).toMatchObject({ seats: 3, name: 'La flotte de l’hôte', pub: true });
    expect(session.phase).toBe('lobby');
  });

  it('rejoindre vaut acceptation du jeu de la fiche : au lancement, l’invité place ses pièces sans étape « accepter »', async () => {
    const w = world();
    const game = host(w, { seats: 4 });
    const a = await join(w, 'Bo', game.session.state.room!.key);
    const events: string[] = [];
    a.session.onEvent((e) => events.push(e.type));
    expect(game.room.launchNow()).toBe(true);
    await until(() => a.session.phase === 'setup', 'invité au placement');
    expect(a.session.state.pieceSet?.name).toBe('Classique');
    expect(events).toContain('launched');
    expect(events).not.toContain('set-proposed');
    await until(() => game.session.state.players[1].setHash === game.session.mySetHash, 'acceptation reçue par l’hôte');
  });

  it('si l’hôte envoie autre chose que ce que la fiche montrait, rien n’est accepté d’office', async () => {
    const w = world();
    const game = host(w, { seats: 4 });
    const b = w.backend();
    // Fiche mensongère : elle annonce le jeu Classique sans chrono, la partie est en Triangles… ou avec un chrono.
    const lie: GameAd = { ...buildAd(game.session, w.now.t)!, set: { name: 'Classique', pieces: 12, cells: 40, hash: 'ffffffffffffffff' } };
    const s1 = createGuestSession('Bo', lie, null, '');
    const r1 = await joinHost({ ...w.deps(b), session: s1, key: lie.room, re: false }).done;
    expect(r1.ok).toBe(true);
    const lie2: GameAd = { ...buildAd(game.session, w.now.t)!, limit: 60 };
    const s2 = createGuestSession('Cy', lie2, null, '');
    const r2 = await joinHost({ ...w.deps(), session: s2, key: lie2.room, re: false }).done;
    expect(r2.ok).toBe(true);
    game.room.launchNow();
    await until(() => s1.phase === 'review' && s2.phase === 'review', 'écran accepter / refuser');
    expect(s1.state.pieceSet).toBeNull();
    expect(s1.state.proposedSet?.name).toBe('Classique');
    s1.acceptProposedSet(); // l'ancien flux reste disponible
    expect(s1.phase).toBe('setup');
  });

  it('partie introuvable (canal sans hôte) : échec clair, sans attente infinie', async () => {
    const w = world();
    const ghost: GameAd = { ...buildAd(host(w).session, w.now.t)!, room: 'r00000000000000ff' };
    const s = createGuestSession('Bo', ghost, null, '');
    const r = await joinHost({ ...w.deps(), session: s, key: ghost.room, re: false, answerTimeoutMs: 60 }).done;
    expect(r).toEqual({ ok: false, why: 'absent' });
  });

  it('liaison impossible entre les deux réseaux : échec « délai », et la place réservée est libérée', async () => {
    const w = world();
    const game = host(w, { seats: 2 });
    FakeRtc.blocked = true;
    const blocked = await join(w, 'Bo', game.session.state.room!.key);
    expect(blocked.result).toEqual({ ok: false, why: 'timeout' });
    FakeRtc.blocked = false;
    await settle();
    const ok = await join(w, 'Cy', game.session.state.room!.key);
    expect(ok.result.ok).toBe(true);
  });

  it('une autre version de l’appli est refusée par l’hôte', async () => {
    const w = world();
    const game = host(w);
    const b = w.backend();
    const ch = b.openSignal(game.session.state.room!.key);
    const got: unknown[] = [];
    ch.onMessage = (m) => got.push(m);
    await settle();
    ch.send({ t: 'offer', id: 'a'.repeat(16), from: b.peerId, fp: 'ffffffffffffffff', sdp: 'v=0\r\no=- ' + 'b'.repeat(16) + ' 2 IN IP4 127.0.0.1\r\n', re: false });
    await until(() => got.length > 0, 'refus reçu');
    expect(got[0]).toEqual({ t: 'no', id: 'a'.repeat(16), why: 'version' });
  });
});

// ---------- places, lancement ----------

describe('places et lancement : l’hôte fait autorité', () => {
  it('partie complète → compte à rebours pour tous → lancement automatique ; l’annonce disparaît', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 60);
    const viewer = w.backend();
    const watch = watchLobby(viewer, () => undefined, () => w.now.t);
    await until(() => watch.view().ads.length === 1, 'annonce visible');
    const hostEvents: string[] = [];
    game.session.onEvent((e) => hostEvents.push(e.type));
    const g = await join(w, 'Bo', game.session.state.room!.key);
    expect(g.result.ok).toBe(true);
    await until(() => g.session.countdownEnd !== null, 'compte à rebours chez l’invité');
    expect(game.room.counting).toBe(true);
    expect(game.session.countdownEnd).not.toBeNull();
    expect(g.session.phase).toBe('lobby');
    await until(() => game.session.state.launched && g.session.state.launched, 'lancement');
    expect(hostEvents).toContain('launched');
    expect(g.session.countdownEnd).toBeNull();
    expect(g.session.phase).toBe('setup');
    expect(game.room.open).toBe(false);
    await until(() => watch.view().ads.length === 0, 'annonce retirée');
    watch.stop();
  });

  it('deux arrivées en même temps pour la dernière place : une seule passe, l’autre reçoit « complet »', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 5000);
    const key = game.session.state.room!.key;
    const [a, b] = await Promise.all([join(w, 'Bo', key), join(w, 'Cy', key)]);
    const results = [a.result, b.result];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, why: 'full' });
    await settle();
    expect(game.session.state.players).toHaveLength(2);
  });

  it('personne n’entre pendant le compte à rebours, ni après le lancement', async () => {
    const w = world();
    const game = host(w, { seats: 4 }, 80);
    const key = game.session.state.room!.key;
    const a = await join(w, 'Bo', key);
    expect(a.result.ok).toBe(true);
    const lateAd = a.ad;
    expect(game.room.launchNow()).toBe(true);
    const during = createGuestSession('Cy', lateAd, null, '');
    expect(await joinHost({ ...w.deps(), session: during, key, re: false }).done).toEqual({ ok: false, why: 'full' });
    await until(() => game.session.state.launched, 'lancement');
    const after = createGuestSession('Dee', lateAd, null, '');
    expect(await joinHost({ ...w.deps(), session: after, key, re: false }).done).toEqual({ ok: false, why: 'launched' });
    expect(game.session.state.players).toHaveLength(2);
  });

  it('lancement anticipé : dès 2 joueurs, pas avant ; l’annonce sort de la liste pendant le compte à rebours', async () => {
    const w = world();
    const game = host(w, { seats: 4 }, 40);
    expect(game.room.launchNow()).toBe(false); // seul
    const a = await join(w, 'Bo', game.session.state.room!.key);
    await settle();
    expect(game.room.counting).toBe(false); // 2/4 : pas de départ automatique
    expect(game.room.launchNow()).toBe(true);
    expect((await listed(w)).ads).toHaveLength(0);
    await until(() => a.session.state.launched, 'lancement');
    expect(game.session.playerCount).toBe(2);
  });

  it('un joueur part pendant le compte à rebours : le lancement est annulé et la place revient dans la liste', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 150);
    const g = await join(w, 'Bo', game.session.state.room!.key);
    await until(() => game.room.counting, 'compte à rebours');
    if (g.result.ok) g.result.hub.close();
    await until(() => !game.room.counting, 'compte à rebours annulé');
    await new Promise((r) => setTimeout(r, 200));
    expect(game.session.state.launched).toBe(false);
    expect(game.session.countdownEnd).toBeNull();
    const view = await listed(w);
    expect(view.ads).toHaveLength(1);
    expect(view.ads[0].players).toHaveLength(1);
  });

  it('le nombre de places est celui de l’hôte, même si le hub est sollicité directement', async () => {
    const w = world();
    const game = host(w, { seats: 3 });
    expect(game.session.seats).toBe(3);
    expect(game.session.admit({ me: null, gameId: '', name: 'A' }).ok).toBe(true);
    // la place 1 n'est pas « en ligne » (aucun lien) : elle est réattribuée, jamais une 4e place créée
    for (let i = 0; i < 5; i++) game.session.admit({ me: null, gameId: '', name: `X${i}` });
    expect(game.session.state.players.length).toBeLessThanOrEqual(3);
  });
});

// ---------- pouvoirs de l'hôte ----------

describe('pouvoirs de l’hôte', () => {
  it('retirer un joueur connecté : il est prévenu, sa place est libérée, et son téléphone n’est pas réadmis', async () => {
    const w = world();
    const game = host(w, { seats: 3 }, 5000);
    const key = game.session.state.room!.key;
    const a = await join(w, 'Bo', key);
    const b = await join(w, 'Cy', key);
    expect(a.result.ok && b.result.ok).toBe(true);
    await settle();
    let kicked = '';
    if (a.result.ok) a.result.hub.onKicked = (reason) => (kicked = reason);
    game.room.cancelCountdown();
    expect(game.room.kick(1)).toBe(true);
    await until(() => kicked !== '', 'invité prévenu');
    expect(kicked).toMatch(/retiré/);
    await settle();
    expect(game.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Cy']);
    expect(b.session.state.me).toBe(1); // les suivants avancent d'une place
    expect(a.session.connected).toBe(false);
    // le même téléphone revient : refusé
    const again = createGuestSession('Bo', a.ad, null, '');
    expect(await joinHost({ ...w.deps(a.backend), session: again, key, re: false }).done).toEqual({ ok: false, why: 'banned' });
    // et sa clé de reprise ne mène plus nulle part
    const stale = await joinHost({ ...w.deps(a.backend), session: a.session, key: a.session.state.room!.seat!, re: true, answerTimeoutMs: 60 }).done;
    expect(stale).toEqual({ ok: false, why: 'absent' });
    // la place est de nouveau dans la liste
    expect((await listed(w)).ads[0].players).toHaveLength(2);
  });

  it('on ne retire personne une fois la partie lancée, et jamais l’hôte', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 10);
    const a = await join(w, 'Bo', game.session.state.room!.key);
    expect(game.room.kick(0)).toBe(false);
    await until(() => a.session.state.launched, 'lancement');
    expect(game.room.kick(1)).toBe(false);
    expect(game.session.kick(1)).toBe(false);
    expect(game.session.state.players).toHaveLength(2);
  });
});

// ---------- parties privées ----------

describe('partie privée : code court', () => {
  it('la fiche s’obtient par le code, puis on rejoint ; un mauvais code ne donne rien', async () => {
    const w = world();
    const game = host(w, { pub: false, gameName: 'Entre amis', seats: 2 }, 10);
    const code = game.room.code!;
    const b = w.backend();
    const ad = await askAd(b, roomKeyOfCode(code), 500).done;
    expect(ad).toMatchObject({ name: 'Entre amis', seats: 2, room: roomKeyOfCode(code) });
    expect(await askAd(b, roomKeyOfCode(code === 'AAAA' ? 'BBBB' : 'AAAA'), 80).done).toBeNull();
    const session = createGuestSession('Bo', ad!, null, '');
    expect(session.state.room!.pub).toBe(false);
    const r = await joinHost({ ...w.deps(b), session, key: ad!.room, re: false }).done;
    expect(r.ok).toBe(true);
    await until(() => session.phase === 'setup', 'lancée et jeu accepté');
  });

  it('une fiche qui ne correspond pas au canal demandé est ignorée', async () => {
    const w = world();
    const liar = w.backend();
    const key = roomKeyOfCode('K7Q2');
    const ch = liar.openSignal(key);
    await settle();
    const other = serializeAd({ ...buildAd(host(w).session, w.now.t)!, room: 'r00000000000000ab' });
    ch.onMessage = (m) => {
      const id = (m as { id?: string }).id;
      ch.send({ t: 'ad', id, ad: other });
      ch.send({ t: 'ad', id, ad: '{"faux":true}' });
    };
    expect(await askAd(w.backend(), key, 120).done).toBeNull();
  });
});

// ---------- nettoyage ----------

describe('nettoyage automatique', () => {
  it('10 minutes sans activité : la partie sort de la liste ; « Republier » la remet', async () => {
    const w = world();
    const game = host(w);
    const check = () => (game.room as unknown as { checkIdle(): void }).checkIdle();
    expect((await listed(w)).ads).toHaveLength(1);
    w.now.t += AD_IDLE_MS - 1000;
    check();
    expect(game.room.open).toBe(true);
    game.room.touch(); // une activité repousse l'échéance
    w.now.t += AD_IDLE_MS - 1000;
    check();
    expect(game.room.open).toBe(true);
    w.now.t += 2000;
    let changed = 0;
    game.room.onChange = () => changed++;
    check();
    expect(game.room.open).toBe(false);
    expect(game.room.idle).toBe(true);
    expect(changed).toBe(1);
    expect((await listed(w)).ads).toHaveLength(0);
    // fermée : une arrivée est refusée proprement
    const late = createGuestSession('Bo', buildAd(game.session, w.now.t)!, null, '');
    expect(await joinHost({ ...w.deps(), session: late, key: game.session.state.room!.key, re: false }).done).toEqual({ ok: false, why: 'gone' });
    game.room.publish();
    expect(game.room.idle).toBe(false);
    expect((await listed(w)).ads).toHaveLength(1);
  });

  it('une annonce restée affichée chez quelqu’un finit par périmer d’elle-même (hôte figé)', async () => {
    const w = world();
    host(w);
    const viewer = w.backend();
    const watch = watchLobby(viewer, () => undefined, () => w.now.t);
    await until(() => watch.view().ads.length === 1, 'annonce visible');
    w.now.t += AD_IDLE_MS + 3 * 60_000;
    expect(watch.view().ads).toHaveLength(0);
    watch.stop();
  });
});

// ---------- reprise après coupure ----------

describe('reprise après coupure', () => {
  async function running(w: World) {
    const game = host(w, { seats: 2 }, 10);
    const g = await join(w, 'Bo', game.session.state.room!.key);
    await until(() => g.session.phase === 'setup' && game.session.phase === 'setup', 'placement');
    place([game.session, g.session]);
    await until(() => game.session.phase === 'playing' && g.session.phase === 'playing', 'partie en cours');
    return { game, g };
  }

  it('l’invité coupé revient tout seul par le canal secret de sa place, et la partie continue', async () => {
    const w = world();
    const { game, g } = await running(w);
    const first = game.session.attackerOf(0)!;
    const [shooter, other] = first === 0 ? [game.session, g.session] : [g.session, game.session];
    expect(shooter.shoot({ side: 'top', index: 2 })).toBe(true);
    await until(() => other.state.log.length === 1, 'premier coup reçu');
    // coupure
    if (g.result.ok) g.result.hub.close();
    await until(() => !game.session.isOnline(1), 'hôte : invité hors ligne');
    expect(g.session.connected).toBe(false);
    expect(Reconnector.canResume(g.session)).toBe(true);
    const rec = new Reconnector(w.deps(g.backend), g.session, [20]);
    cleanups.push(() => rec.stop());
    let back = 0;
    rec.onHub = () => back++;
    rec.poke();
    await until(() => back === 1 && g.session.connected && game.session.isOnline(1), 'reconnecté');
    expect(rec.state).toBe('idle');
    expect(g.session.state.me).toBe(1);
    expect(other.shoot({ side: 'left', index: 4 })).toBe(true);
    await until(() => shooter.state.log.length === 2, 'coup reçu après la reprise');
  });

  it('un coup joué pendant la coupure arrive à la reprise (resynchronisation existante)', async () => {
    const w = world();
    const { game, g } = await running(w);
    if (g.result.ok) g.result.hub.close();
    await until(() => !game.session.isOnline(1), 'coupé');
    const first = game.session.attackerOf(0)!;
    if (first === 1) {
      // c'est à l'invité : il joue hors ligne, son coup attend
      expect(g.session.shoot({ side: 'top', index: 1 })).toBe(true);
      expect(g.session.state.pending).not.toBeNull();
    }
    const rec = new Reconnector(w.deps(g.backend), g.session, [20]);
    cleanups.push(() => rec.stop());
    rec.poke();
    await until(() => g.session.connected, 'reconnecté');
    if (first === 1) await until(() => game.session.state.log.length === 1 && g.session.state.log.length === 1, 'coup en attente livré');
    else {
      expect(game.session.shoot({ side: 'top', index: 1 })).toBe(true);
      await until(() => g.session.state.log.length === 1, 'coup reçu');
    }
  });

  it('hôte absent : état « absent », nouvel essai, et retour dès que l’hôte revient avec sa sauvegarde', async () => {
    const w = world();
    const store = new Map<string, string>();
    const kv = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const deps = w.deps();
    const game = new HostGame(deps, createHostSession(setup({ seats: 2 }), kv, 'h', w.now.t), 10, 15);
    game.room.publish();
    const g = await join(w, 'Bo', game.session.state.room!.key);
    await until(() => g.session.phase === 'setup', 'lancée');
    game.dispose(); // l'hôte ferme l'appli
    await until(() => !g.session.connected, 'invité coupé');
    const rec = new Reconnector({ ...w.deps(g.backend), now: () => w.now.t }, g.session, [30]);
    cleanups.push(() => rec.stop());
    const states: string[] = [];
    rec.onState = () => states.push(rec.state);
    rec.poke();
    await until(() => states.includes('absent'), 'hôte absent constaté');
    // l'hôte rouvre l'appli : sa session sauvegardée garde les clés de reprise de chaque place
    const { PlayerSession } = await import('../game/session');
    const restored = PlayerSession.load(kv, 'h')!;
    expect(restored.state.players[1].rk).toBe(g.session.state.room!.seat);
    const game2 = new HostGame(w.deps(), restored, 10, 15);
    cleanups.push(() => game2.dispose());
    await until(() => g.session.connected && restored.isOnline(1), 'reconnecté au nouvel hôte');
    expect(restored.state.launched).toBe(true);
    expect(states).toContain('idle');
  });

  it('personne ne répond sur le canal de la place : « absent », puis nouveaux essais sans fin ni emballement', async () => {
    const w = world();
    const { game, g } = await running(w);
    game.dispose();
    await until(() => !g.session.connected, 'coupé');
    const seat = g.session.state.room!.seat!;
    const r = await joinHost({ ...w.deps(g.backend), session: g.session, key: seat, re: true }).done;
    expect(r).toEqual({ ok: false, why: 'absent' });
  });

  it('la reprise ne passe jamais par le canal public : une offre de reprise y est ignorée, une offre d’arrivée ignorée sur un canal de place', async () => {
    const w = world();
    const { game, g } = await running(w);
    const spy = w.backend();
    const seat = g.session.state.room!.seat!;
    const sdp = 'v=0\r\no=- ' + 'c'.repeat(16) + ' 2 IN IP4 127.0.0.1\r\n';
    const got: unknown[] = [];
    const pub = spy.openSignal(game.session.state.room!.key);
    const priv = spy.openSignal(seat);
    pub.onMessage = (m) => got.push(m);
    priv.onMessage = (m) => got.push(m);
    await settle();
    pub.send({ t: 'offer', id: 'd'.repeat(16), from: spy.peerId, fp: appFingerprint(), sdp, re: true });
    priv.send({ t: 'offer', id: 'e'.repeat(16), from: spy.peerId, fp: appFingerprint(), sdp, re: false });
    await settle(60);
    expect(got).toEqual([]);
    expect(FakeRtc.made).toBeGreaterThan(0);
  });

  it('une place prise entre-temps : la reprise est refusée par l’hôte (jeton), sans boucle', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 5000);
    const g = await join(w, 'Bo', game.session.state.room!.key);
    await settle();
    game.room.cancelCountdown();
    if (g.result.ok) g.result.hub.close();
    await until(() => !game.session.isOnline(1), 'coupé');
    // l'hôte garde la clé de reprise, mais le jeton présenté est faux
    g.session.state.players[1].token = 'faux';
    const rec = new Reconnector(w.deps(g.backend), g.session, [10]);
    cleanups.push(() => rec.stop());
    rec.poke();
    await until(() => rec.state === 'refused', 'refus');
    expect(rec.reason).toMatch(/jeton/);
    rec.poke();
    await settle();
    expect(rec.state).toBe('refused'); // pas de nouvel essai tout seul
  });
});

// ---------- revanche et republication ----------

describe('revanche de groupe', () => {
  it('quelqu’un est parti : « Republier » libère sa place et remet la partie dans la liste', async () => {
    const w = world();
    const game = host(w, { seats: 3 }, 10);
    const key = game.session.state.room!.key;
    const a = await join(w, 'Bo', key);
    const b = await join(w, 'Cy', key);
    await until(() => game.session.state.launched && a.session.state.launched && b.session.state.launched, 'lancée');
    expect((await listed(w)).ads).toHaveLength(0);
    // Cy s'en va ; l'hôte rouvre le salon (« changer les joueurs »)
    if (b.result.ok) b.result.hub.close();
    await until(() => !game.session.isOnline(2), 'Cy parti');
    expect(game.session.startNewGame(undefined, undefined, true)).toBe(true);
    await until(() => a.session.phase === 'lobby', 'retour au salon');
    expect(game.room.open).toBe(false); // rien n'est republié sans le bouton
    expect((await listed(w)).ads).toHaveLength(0);
    game.room.publish();
    await settle();
    expect(game.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    const view = await listed(w);
    expect(view.ads).toHaveLength(1);
    expect(view.ads[0].players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    expect(view.ads[0].seats).toBe(3);
    // un nouveau joueur prend la place libre : complet, le lancement repart
    const c = await join(w, 'Dee', key);
    expect(c.result.ok).toBe(true);
    await until(() => c.session.state.launched && a.session.state.launched, 'relancée à trois');
    expect(game.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo', 'Dee']);
    expect(a.session.state.room!.seat).toBe(game.session.state.players[1].rk); // la clé de reprise survit à la revanche
  });

  it('revanche avec le groupe complet : pas de départ automatique au retour au salon (l’hôte décide)', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 10);
    const a = await join(w, 'Bo', game.session.state.room!.key);
    await until(() => a.session.state.launched, 'lancée');
    game.session.startNewGame(undefined, undefined, true);
    await until(() => a.session.phase === 'lobby', 'retour au salon');
    await new Promise((r) => setTimeout(r, 60));
    expect(game.room.counting).toBe(false);
    expect(game.session.state.launched).toBe(false);
    expect(game.room.launchNow()).toBe(true);
    await until(() => a.session.state.launched, 'relancée');
  });

  it('un autre jeu de pièces à la revanche n’est pas accepté d’office', async () => {
    const w = world();
    const game = host(w, { seats: 2 }, 10);
    const a = await join(w, 'Bo', game.session.state.room!.key);
    await until(() => a.session.phase === 'setup', 'lancée');
    game.session.startNewGame(TRIANGLES_SET);
    await until(() => a.session.phase === 'review', 'jeu proposé à accepter');
    expect(a.session.state.proposedSet?.name).toBe(TRIANGLES_SET.name);
  });
});

// ---------- recherche aléatoire ----------

describe('recherche aléatoire', () => {
  function seeker(w: World, name: string, over: Partial<HostSetup> = {}) {
    const backend = w.backend();
    const deps = w.deps(backend);
    const done: SearchResult[] = [];
    const search = new RandomSearch({
      ...deps,
      excludeMs: 40,
      settleMs: 25,
      guestSession: (ad) => createGuestSession(name, ad, null, ''),
      hostGame: () => {
        const g = new HostGame(deps, createHostSession(setup({ name, gameName: `La flotte de ${name}`, seats: 2, auto: true, ...over }), null, '', w.now.t), 10, 15);
        cleanups.push(() => g.dispose());
        return g;
      },
    });
    search.onDone = (r) => {
      done.push(r);
      if (r.kind === 'guest') cleanups.push(() => r.hub.close());
    };
    cleanups.push(() => search.cancel());
    return { search, done, backend, name };
  }
  const sessionOf = (r: SearchResult) => (r.kind === 'guest' ? r.session : r.game.session);

  it('rejoint la partie publique qui attend depuis le plus longtemps', async () => {
    const w = world();
    const recent = host(w, { gameName: 'Récente', seats: 4 });
    w.now.t -= 300_000;
    const old = host(w, { gameName: 'Ancienne', seats: 4, mode: 'ammo' });
    w.now.t += 300_000;
    const s = seeker(w, 'Bo');
    s.search.start();
    await until(() => s.done.length === 1, 'partie trouvée');
    expect(s.done[0].kind).toBe('guest');
    expect(s.done[0].kind === 'guest' && s.done[0].ad.name).toBe('Ancienne');
    await settle();
    expect(old.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
    expect(recent.session.state.players).toHaveLength(1);
  });

  it('seul : attend ; une partie publiée pendant l’attente est rejointe', async () => {
    const w = world();
    const s = seeker(w, 'Bo');
    s.search.start();
    await until(() => s.search.state === 'searching', 'en recherche');
    await settle(40);
    expect(s.done).toHaveLength(0);
    const game = host(w, { seats: 3 });
    await until(() => s.done.length === 1, 'partie rejointe');
    await settle();
    expect(game.session.state.players.map((p) => p.name)).toEqual(['Hôte', 'Bo']);
  });

  it('deux chercheurs sont jumelés : un seul devient hôte, l’autre le rejoint, et la partie démarre', async () => {
    const w = world();
    const a = seeker(w, 'Ana', { mode: 'race3' });
    const b = seeker(w, 'Bo', { mode: 'ammo' });
    a.search.start();
    b.search.start();
    await until(() => a.done.length === 1 && b.done.length === 1, 'jumelés');
    const kinds = [a.done[0].kind, b.done[0].kind].sort();
    expect(kinds).toEqual(['guest', 'host']);
    const hostSide = a.done[0].kind === 'host' ? a : b;
    const guestSide = hostSide === a ? b : a;
    // l'hôte est celui qui a le plus petit identifiant, avec SES réglages
    expect(hostSide.backend.peerId < guestSide.backend.peerId).toBe(true);
    const hs = sessionOf(hostSide.done[0]);
    const gs = sessionOf(guestSide.done[0]);
    await until(() => hs.state.launched && gs.phase === 'setup', 'partie lancée, jeu accepté');
    expect(gs.state.gameMode).toBe(hs.state.gameMode);
    expect(hs.state.gameMode).toBe(hostSide === a ? 'race3' : 'ammo');
    expect(hs.state.players.map((p) => p.name)).toEqual([hostSide.name, guestSide.name]);
    expect(hs.state.room).toMatchObject({ seats: 2, pub: true, auto: true });
    // plus personne dans la file, plus d'annonce
    const view = await listed(w);
    expect(view.ads).toHaveLength(0);
    expect(view.seekers).toHaveLength(0);
  });

  it('course entre deux chercheurs et une publication à une place : aucune place en double, personne n’est perdu', async () => {
    const w = world();
    const a = seeker(w, 'Ana');
    const b = seeker(w, 'Bo');
    const game = host(w, { seats: 2, gameName: 'Une place' }, 10);
    a.search.start();
    b.search.start();
    await until(() => a.done.length + b.done.length >= 1, 'au moins un placé');
    await until(() => game.session.state.launched, 'la partie publiée est lancée');
    expect(game.session.state.players).toHaveLength(2);
    const inPublished = [a, b].filter((s) => s.done[0]?.kind === 'guest' && (s.done[0] as { ad: GameAd }).ad.name === 'Une place');
    expect(inPublished).toHaveLength(1);
    // l'autre n'est ni dans cette partie ni bloqué : il cherche toujours, et un nouveau venu le jumelle
    const left = inPublished[0] === a ? b : a;
    expect(left.done).toHaveLength(0);
    const c = seeker(w, 'Cy');
    c.search.start();
    await until(() => left.done.length === 1 && c.done.length === 1, 'le restant est jumelé');
    expect([left.done[0].kind, c.done[0].kind].sort()).toEqual(['guest', 'host']);
  });

  it('quatre chercheurs en même temps : deux parties de deux, sans place en double', async () => {
    const w = world();
    const all = ['Ana', 'Bo', 'Cy', 'Dee'].map((n) => seeker(w, n));
    all.forEach((s) => s.search.start());
    await until(() => all.every((s) => s.done.length === 1), 'tous placés', 6000);
    const hosts = all.filter((s) => s.done[0].kind === 'host');
    const guests = all.filter((s) => s.done[0].kind === 'guest');
    expect(hosts).toHaveLength(2);
    expect(guests).toHaveLength(2);
    await settle(40);
    for (const h of hosts) expect(sessionOf(h.done[0]).state.players).toHaveLength(2);
    const rooms = guests.map((g) => sessionOf(g.done[0]).state.room!.key);
    expect(new Set(rooms).size).toBe(2);
  });

  it('annuler : je sors de la file et ma partie provisoire disparaît', async () => {
    const w = world();
    const a = seeker(w, 'Ana');
    const b = seeker(w, 'Bo');
    a.search.start();
    await until(() => a.search.state === 'searching', 'A en recherche');
    expect((await listed(w)).seekers).toHaveLength(1);
    a.search.cancel();
    await settle();
    expect((await listed(w)).seekers).toHaveLength(0);
    b.search.start();
    await settle(40);
    expect(b.done).toHaveLength(0); // A est parti : pas de jumelage fantôme
    expect(a.done).toHaveLength(0);
  });

  it('partie mensongère (annonce sans hôte derrière) : écartée, la recherche continue', async () => {
    const w = world();
    const liar = w.backend();
    liar.publishAd(serializeAd({ ...buildAd(createHostSession(setup({ seats: 4 }), null, '', w.now.t - 500_000), w.now.t)!, room: 'r00000000000000ee' }));
    const s = seeker(w, 'Bo');
    s.search.start();
    await until(() => s.search.state === 'joining', 'tentative sur l’annonce mensongère');
    const game = host(w, { seats: 2, gameName: 'Vraie' }, 10);
    await until(() => s.done.length === 1, 'vraie partie rejointe');
    expect(s.done[0].kind === 'guest' && s.done[0].ad.name).toBe('Vraie');
    expect(game.session.state.players).toHaveLength(2);
  });
});

// ---------- messages non fiables ----------

describe('messages non fiables sur le canal d’une partie', () => {
  it('n’importe quoi est ignoré sans effet ni erreur', async () => {
    const w = world();
    const game = host(w);
    const b = w.backend();
    const ch = b.openSignal(game.session.state.room!.key);
    const got: unknown[] = [];
    ch.onMessage = (m) => got.push(m);
    await settle();
    const before = FakeRtc.made;
    for (const junk of [null, 42, 'texte', [], {}, { t: 'offer' }, { t: 'offer', id: 'x', from: 'y', fp: 1, sdp: '<script>', re: 'oui' }, { t: 'ice', id: 'a'.repeat(16), by: 'g', c: [{ candidate: 'x' }] }, { t: 'answer', id: 'a'.repeat(16), sdp: 'v=0 faux' }, { t: 'no', id: 'a'.repeat(16), why: 'full' }, { t: 'inconnu', id: 'a'.repeat(16) }, { __proto__: { t: 'offer' } }]) {
      ch.send(junk);
    }
    await settle(40);
    expect(got).toEqual([]);
    expect(FakeRtc.made).toBe(before);
    expect(game.session.state.players).toHaveLength(1);
  });

  it('une rafale d’offres ne crée qu’un nombre borné de connexions, et la partie reste joignable ensuite', async () => {
    const w = world();
    const game = host(w, { seats: 4 });
    const key = game.session.state.room!.key;
    const b = w.backend();
    const ch = b.openSignal(key);
    const answers: { t: string; why?: string }[] = [];
    ch.onMessage = (m) => answers.push(m as { t: string });
    await settle();
    const before = FakeRtc.made;
    const sdp = (i: number) => `v=0\r\no=- ${i.toString(16).padStart(16, '0')} 2 IN IP4 127.0.0.1\r\n`;
    for (let i = 0; i < 200; i++) ch.send({ t: 'offer', id: i.toString(16).padStart(16, 'f'), from: b.peerId, fp: appFingerprint(), sdp: sdp(i), re: false });
    await settle(60);
    expect(FakeRtc.made - before).toBeLessThanOrEqual(8);
    expect(game.session.state.players).toHaveLength(1); // aucune de ces offres n'aboutit à une place
    // les places réservées par la rafale sont rendues après le délai : ici on les libère à la main
    const room = game.room as unknown as { pending: Map<string, unknown>; dropPending(id: string): void; offerLimit: { buckets: Map<string, unknown> } };
    for (const id of [...room.pending.keys()]) room.dropPending(id);
    room.offerLimit.buckets.clear();
    const ok = await join(w, 'Bo', key);
    expect(ok.result.ok).toBe(true);
  });

  it('les candidats ICE d’un inconnu ou en surnombre sont ignorés', async () => {
    const w = world();
    const game = host(w, { seats: 3 }, 5000);
    const key = game.session.state.room!.key;
    const b = w.backend();
    const ch = b.openSignal(key);
    await settle();
    const cand = { candidate: 'candidate:1 1 udp 1 192.0.2.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 };
    ch.send({ t: 'ice', id: '9'.repeat(16), by: 'g', c: [cand] }); // tentative inconnue
    const g = await join(w, 'Bo', key);
    expect(g.result.ok).toBe(true);
    await settle();
    const hostLinks = [...FakeRtc.byId.values()].filter((l) => l.candidates.length > 0);
    for (const l of hostLinks) expect(l.candidates.length).toBeLessThanOrEqual(60);
  });
});

// ---------- point de rencontre local ----------

describe('LocalBackend', () => {
  it('annonce et recherche dans le même état de présence ; mes propres entrées ne me reviennent pas', async () => {
    const w = world();
    const a = w.backend();
    const b = w.backend();
    const seenA: { ads: unknown[]; seekers: unknown[] }[] = [];
    const seenB: { ads: unknown[]; seekers: unknown[] }[] = [];
    const stopA = a.watch((s) => seenA.push(s));
    const stopB = b.watch((s) => seenB.push(s));
    await settle();
    a.enterQueue('je-cherche');
    a.publishAd('mon-annonce');
    await settle();
    expect(seenB[seenB.length - 1]).toEqual({ ads: ['mon-annonce'], seekers: ['je-cherche'] });
    expect(seenA[seenA.length - 1]).toEqual({ ads: [], seekers: [] });
    a.leaveQueue();
    a.removeAd();
    await settle();
    expect(seenB[seenB.length - 1]).toEqual({ ads: [], seekers: [] });
    stopA();
    stopB();
  });

  it('un nouvel arrivant reçoit ce qui était déjà publié (« qui est là ? »)', async () => {
    const w = world();
    const a = w.backend();
    a.publishAd('déjà-là');
    await settle();
    const late = w.backend();
    const seen: unknown[][] = [];
    const stop = late.watch((s) => seen.push(s.ads));
    await settle();
    expect(seen[seen.length - 1]).toEqual(['déjà-là']);
    stop();
  });

  it('un onglet tué sans au revoir est oublié au premier appel resté sans réponse', async () => {
    vi.useFakeTimers();
    const buses = createMemoryBuses();
    const dying = buses.connect();
    const a = new LocalBackend(dying, { presenceBurst: 100, presenceRefillMs: 1 });
    const b = new LocalBackend(buses.connect(), { presenceBurst: 100, presenceRefillMs: 1 });
    cleanups.push(() => b.dispose());
    const seen: unknown[][] = [];
    b.watch((s) => seen.push(s.ads));
    a.publishAd('fantôme');
    await vi.advanceTimersByTimeAsync(20);
    expect(seen[seen.length - 1]).toEqual(['fantôme']);
    dying.close(); // l'onglet disparaît sans prévenir
    b.sweep();
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen[seen.length - 1]).toEqual([]);
  });

  it('débit de présence : une rafale de mises à jour ne part qu’au rythme permis, et la dernière valeur gagne', async () => {
    vi.useFakeTimers();
    const buses = createMemoryBuses();
    const spy = buses.connect();
    const states: unknown[] = [];
    spy.onmessage = (m) => {
      const x = m as { k?: string; state?: unknown };
      if (x.k === 'state') states.push(x.state);
    };
    const a = new LocalBackend(buses.connect()); // débit par défaut : 3 puis un toutes les 11 s
    cleanups.push(() => a.dispose());
    a.publishAd('v0');
    await vi.advanceTimersByTimeAsync(10);
    for (let i = 1; i <= 50; i++) a.publishAd(`v${i}`);
    await vi.advanceTimersByTimeAsync(10);
    expect(states.length).toBeLessThanOrEqual(3);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(states.length).toBeLessThanOrEqual(4);
    expect(states[states.length - 1]).toEqual({ ad: 'v50' });
    // sur 30 s, jamais plus de 5 envois
    for (let i = 51; i <= 400; i++) {
      a.publishAd(`v${i}`);
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(states.length).toBeLessThanOrEqual(3 + Math.floor(32_100 / 11_000) + 1);
  });

  it('signalisation : diffusion aux autres présents du même canal seulement, jamais à soi', async () => {
    const w = world();
    const [a, b, c] = [w.backend(), w.backend(), w.backend()];
    const got: Record<string, unknown[]> = { a: [], b: [], c: [] };
    const ca = a.openSignal('r0000000000000001');
    const cb = b.openSignal('r0000000000000001');
    const cc = c.openSignal('r0000000000000002');
    ca.onMessage = (m) => got.a.push(m);
    cb.onMessage = (m) => got.b.push(m);
    cc.onMessage = (m) => got.c.push(m);
    expect(ca.send({ x: 1 })).toBe(false); // pas encore prêt
    await settle();
    expect(ca.send({ x: 2 })).toBe(true);
    await settle();
    expect(got).toEqual({ a: [], b: [{ x: 2 }], c: [] });
    cb.close();
    expect(cb.send({ x: 3 })).toBe(false);
    ca.send({ x: 4 });
    await settle();
    expect(got.b).toEqual([{ x: 2 }]);
  });
});
