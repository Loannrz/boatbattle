/**
 * Parties en ligne publiées : tout ce qui se passe entre le point de rencontre (net/lobby/) et le hub en
 * étoile (net/hub.ts). Aucun DOM ici : l'interface (ui/) ne fait qu'appeler et afficher.
 *
 *  - `watchLobby`  : l'annuaire en direct (annonces relues et triées, chercheurs).
 *  - `HostRoom`    : côté hôte. Publie l'annonce, répond aux arrivées, garde un canal secret par place pour
 *                    les reprises, lance le compte à rebours. L'HÔTE EST L'AUTORITÉ : c'est lui qui dit
 *                    « complet », « déjà lancée », « retiré », quoi que dise l'annuaire.
 *  - `joinHost`    : côté invité. Offre, réponse, candidats, puis accueil par le hub de l'hôte.
 *  - `Reconnector` : reprise automatique d'une place après une coupure.
 *  - `RandomSearch`: recherche aléatoire (règle dans game/lobby.ts, `decideSeek`).
 *
 * Rien de ce qui vient du point de rencontre n'est cru sur parole : chaque message est relu (parseSignal,
 * parseAd), chaque émetteur est limité en débit, et une arrivée réserve sa place dès l'offre, avec un délai.
 */

import { gridSizeOf, resolveMode, setHash, setStats, type GameModeId, type PieceSet, type SpellConfig } from '../engine';
import {
  RateLimiter,
  adIsIdle,
  codeOfRoomKey,
  decideSeek,
  newPrivateCode,
  newRoomKey,
  parseAd,
  randomHex,
  readDirectory,
  readSeekers,
  roomKeyOfCode,
  serializeAd,
  serializeSeeker,
  MAX_AD_JSON,
  type Directory,
  type GameAd,
  type Seeker,
} from '../game/lobby';
import { appFingerprint, type PlayerIndex } from '../game/protocol';
import { PlayerSession, freshState, newGameId, type KeyValueStore } from '../game/session';
import { HubGuest, HubHost } from './hub';
import type { BackendStatus, LobbyBackend, SignalChannel } from './lobby/backend';
import type { LinkFactory, RtcLink } from './peer';
import { MAX_ICE_BATCH, MAX_ICE_TOTAL, parseSignal, type IceWire, type NoReason } from './signal';

export interface OnlineDeps {
  backend: LobbyBackend;
  makeLink: LinkFactory;
  now?: () => number;
  /** Délais d'une tentative de connexion (ms) : réponse de l'hôte, puis ouverture de la liaison. */
  answerTimeoutMs?: number;
  openTimeoutMs?: number;
}

// ---------- annuaire en direct ----------

export interface LobbyView extends Directory {
  seekers: Seeker[];
  status: BackendStatus;
}

export interface LobbyWatch {
  /** Vue recalculée à l'instant (les annonces périmées en sortent toutes seules). */
  view(): LobbyView;
  stop(): void;
}

/** S'abonne à l'annuaire ; `onChange` est appelé à chaque changement (annonces, chercheurs, état du lien). */
export function watchLobby(backend: LobbyBackend, onChange: () => void, now: () => number = Date.now): LobbyWatch {
  let ads: unknown[] = [];
  let seekers: unknown[] = [];
  let status: BackendStatus = 'connecting';
  const fp = appFingerprint();
  const stop = backend.watch(
    (snap) => {
      ads = snap.ads;
      seekers = snap.seekers;
      onChange();
    },
    (s) => {
      status = s;
      onChange();
    },
  );
  return {
    view: () => ({ ...readDirectory(ads, fp, now()), seekers: readSeekers(seekers), status }),
    stop,
  };
}

// ---------- création des sessions ----------

export interface HostSetup {
  /** Prénom de l'hôte. */
  name: string;
  /** Nom de la partie (déjà vérifié : game/moderation.ts). */
  gameName: string;
  /** Joueurs au total, hôte compris (2 à 4). */
  seats: number;
  /** Publique (dans la liste) ou privée (code). */
  pub: boolean;
  set: PieceSet;
  cfg: SpellConfig;
  limit: number;
  mode: GameModeId;
  /** Créée par le jumelage de la recherche aléatoire. */
  auto?: boolean;
}

/** Session d'hôte d'une partie publiée (salon ouvert, canal tiré au sort : clé publique ou code privé). */
export function createHostSession(setup: HostSetup, store: KeyValueStore | null, storeKey: string, now: number = Date.now(), random?: () => number): PlayerSession {
  // Le mode et le nombre de places vont toujours ensemble (Équipes 2 contre 2 : 4 places) ; sinon Standard.
  const seats = Math.max(2, Math.min(4, Math.floor(setup.seats)));
  const state = freshState('online', 0, setup.name, newGameId(), setup.set, setup.cfg, undefined, setup.limit, resolveMode(setup.mode, 'online', seats));
  state.room = {
    key: setup.pub ? newRoomKey() : roomKeyOfCode(newPrivateCode(random)),
    seats,
    name: setup.gameName,
    pub: setup.pub,
    since: now,
    ...(setup.auto ? { auto: true } : {}),
  };
  const session = new PlayerSession(state, store, storeKey);
  session.persist();
  return session;
}

/** Session d'invité pour la partie de cette fiche : ce que la fiche montre est ce que « Rejoindre » accepte. */
export function createGuestSession(name: string, ad: GameAd, store: KeyValueStore | null, storeKey: string): PlayerSession {
  const state = freshState('online', 1, name, '', null);
  state.room = { key: ad.room, seats: ad.seats, name: ad.name, pub: codeOfRoomKey(ad.room) === null, expect: { set: ad.set.hash, mode: ad.mode, limit: ad.limit, spells: ad.spells > 0 } };
  const session = new PlayerSession(state, store, storeKey);
  session.persist();
  return session;
}

/** Annonce de la partie de cette session d'hôte, telle qu'elle est maintenant. */
export function buildAd(session: PlayerSession, at: number): GameAd | null {
  const s = session.state;
  const room = s.room;
  const set = s.pieceSet;
  if (!room || !set || s.me !== 0) return null;
  const stats = setStats(set);
  const present = s.players.map((_, i) => i as PlayerIndex).filter((i) => i === 0 || session.isOnline(i));
  const ad: GameAd = {
    room: room.key,
    fp: appFingerprint(),
    name: room.name,
    seats: room.seats,
    players: present.slice(0, room.seats).map((i) => {
      const p = session.profileOf(i);
      return { name: session.nameOf(i), avatar: p?.avatar ?? null, level: p?.level ?? 1 };
    }),
    host: session.profileOf(0),
    since: room.since ?? at,
    at,
    mode: s.gameMode,
    grid: gridSizeOf(set),
    set: { name: set.name, pieces: stats.pieces, cells: stats.cells, hash: setHash(set) },
    spells: s.spellCfg.enabled ? s.spellCfg.pool.length : 0,
    limit: s.turnLimit ?? 0,
    auto: room.auto === true,
  };
  return ad;
}

// ---------- envoi groupé des candidats ICE ----------

/** Regroupe les candidats trouvés à quelques millisecondes d'écart en un seul message, et borne leur nombre. */
function candidateBatcher(send: (list: IceWire[]) => void, delayMs = 120): { push(c: IceWire): void; stop(): void } {
  let queue: IceWire[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let total = 0;
  const flush = () => {
    timer = null;
    while (queue.length) send(queue.splice(0, MAX_ICE_BATCH));
  };
  return {
    push(c) {
      if (++total > MAX_ICE_TOTAL) return;
      queue.push(c);
      timer ??= setTimeout(flush, delayMs);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      queue = [];
    },
  };
}

// ---------- côté hôte ----------

/** Arrivées en cours de connexion au plus (au-delà : « occupé »). */
const MAX_PENDING = 6;
/** Une arrivée qui n'a pas abouti dans ce délai libère sa place. */
const PENDING_TIMEOUT_MS = 20_000;
/** Après le lancement, le canal d'arrivée reste ouvert ce délai pour répondre « déjà lancée » aux retardataires. */
const ROOM_GRACE_MS = 20_000;
/** Compte à rebours du lancement. */
export const COUNTDOWN_MS = 3000;

interface Pending {
  id: string;
  from: string;
  re: boolean;
  ch: SignalChannel;
  link: RtcLink | null;
  answer: string | null;
  queued: IceWire[];
  iceIn: number;
  batch: { push(c: IceWire): void; stop(): void } | null;
  timer: ReturnType<typeof setTimeout>;
}

export class HostRoom {
  /** La partie accepte de nouveaux joueurs (annonce dans la liste si elle est publique, code actif si elle est privée). */
  open = false;
  /** L'annonce a été retirée après 10 minutes sans activité (« Republier » la remet). */
  idle = false;
  /** Quelque chose a changé (publication, compte à rebours, inactivité). */
  onChange: (() => void) | null = null;
  /** Un joueur vient d'être accueilli par le hub. */
  onAdmitted: ((peer: PlayerIndex) => void) | null = null;

  private backend: LobbyBackend;
  private session: PlayerSession;
  private hub: HubHost;
  private makeLink: LinkFactory;
  private now: () => number;
  private fp = appFingerprint();
  private roomCh: SignalChannel | null = null;
  private roomCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private seatChs = new Map<string, SignalChannel>();
  private pending = new Map<string, Pending>();
  /** Lien accueilli → identifiant du téléphone qui l'a ouvert (pour ne pas le réadmettre après un retrait). */
  private linkPeer = new Map<unknown, string>();
  private banned = new Set<string>();
  private offerLimit = new RateLimiter(8, 2000);
  private askLimit = new RateLimiter(6, 1000);
  private at: number;
  private lastAd: string | null = null;
  private adTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setInterval> | null = null;
  private unsub: (() => void)[] = [];
  private disposed = false;
  private wasLaunched: boolean;

  constructor(deps: OnlineDeps, session: PlayerSession, hub: HubHost, private countdownMs = COUNTDOWN_MS, private adDelayMs = 500) {
    this.backend = deps.backend;
    this.makeLink = deps.makeLink;
    this.now = deps.now ?? Date.now;
    this.session = session;
    this.hub = hub;
    this.at = this.now();
    this.wasLaunched = session.state.launched;
    hub.onAdmitted = (peer) => this.admitted(peer);
    this.unsub.push(session.onChange(() => this.sync()));
    this.unsub.push(
      session.onEvent((e) => {
        if (e.type === 'roster') this.rosterChanged();
        if (e.type === 'emote') this.touch();
      }),
    );
    this.idleTimer = setInterval(() => this.checkIdle(), 30_000);
    this.sync();
  }

  get counting(): boolean {
    return this.countdownTimer !== null;
  }

  /** Code d'une partie privée (null pour une partie publique). */
  get code(): string | null {
    const key = this.session.state.room?.key;
    return key ? codeOfRoomKey(key) : null;
  }

  private get inLobby(): boolean {
    return !this.session.state.launched;
  }

  private get onlineCount(): number {
    const s = this.session.state;
    let n = 1;
    for (let i = 1; i < s.players.length; i++) if (this.session.isOnline(i as PlayerIndex)) n++;
    return n;
  }

  private get allOnline(): boolean {
    return this.session.opponents.every((i) => this.session.isOnline(i));
  }

  // ---------- publication ----------

  /** Ouvre (ou rouvre) la partie aux nouveaux joueurs. Les places des joueurs partis sont libérées. */
  publish(): void {
    if (this.disposed || !this.inLobby) return;
    const s = this.session.state;
    for (let i = s.players.length - 1; i >= 1; i--) if (!this.session.isOnline(i as PlayerIndex)) this.session.removeSlot(i as PlayerIndex);
    this.open = true;
    this.idle = false;
    this.at = this.now();
    this.sync();
    this.onChange?.();
  }

  /** Retire la partie de la liste et refuse les nouvelles arrivées (les joueurs présents restent). */
  unpublish(): void {
    if (!this.open) return;
    this.open = false;
    this.cancelCountdown();
    this.sync();
    this.onChange?.();
  }

  /** Une activité de l'hôte ou d'un joueur : repousse le retrait pour inactivité. */
  touch(): void {
    if (!this.open) return;
    this.at = this.now();
    this.pushAd();
  }

  private checkIdle(): void {
    if (!this.open || !this.inLobby || this.counting) return;
    if (!adIsIdle(this.at, this.now())) return;
    this.open = false;
    this.idle = true;
    this.sync();
    this.onChange?.();
  }

  /** L'annonce courante (sérialisée), ou null si la partie n'a rien à annoncer. */
  private adJson(): string | null {
    const ad = buildAd(this.session, this.at);
    if (!ad) return null;
    let json = serializeAd(ad);
    if (json.length > MAX_AD_JSON) json = serializeAd({ ...ad, host: null }); // profil trop gros : carte par défaut
    return json.length > MAX_AD_JSON ? null : json;
  }

  private get listed(): boolean {
    return this.open && this.inLobby && !this.counting && this.session.state.room?.pub === true && this.onlineCount < this.session.seats;
  }

  /**
   * Met l'annuaire à jour : l'annonce n'y est que si la partie est publique, ouverte, avec une place, hors
   * compte à rebours. Un retrait part tout de suite ; une mise à jour attend un court instant, car une
   * arrivée change l'annonce trois fois de suite (place, nom, profil) et le point de rencontre compte les envois.
   */
  private pushAd(): void {
    if (!this.listed) {
      if (this.adTimer) clearTimeout(this.adTimer);
      this.adTimer = null;
      if (this.lastAd === null) return;
      this.lastAd = null;
      this.backend.removeAd();
      return;
    }
    if (this.lastAd === null) return this.sendAd(); // première publication : sans attendre
    this.adTimer ??= setTimeout(() => {
      this.adTimer = null;
      if (!this.disposed && this.listed) this.sendAd();
    }, this.adDelayMs);
  }

  private sendAd(): void {
    const json = this.adJson();
    if (!json || json === this.lastAd) return;
    this.lastAd = json;
    this.backend.publishAd(json);
  }

  // ---------- canaux ----------

  /** Aligne les canaux et l'annonce sur l'état de la session (appelé à chaque changement). */
  private sync(): void {
    if (this.disposed) return;
    const s = this.session.state;
    const room = s.room;
    if (!room) return;
    if (s.launched && !this.wasLaunched) {
      // La partie vient d'être lancée : plus d'arrivées, plus d'annonce.
      this.open = false;
      this.stopCountdownTimer();
      this.onChange?.();
    }
    this.wasLaunched = s.launched;
    // Canal d'arrivée : ouvert tant que le salon l'est, puis encore un peu pour répondre aux retardataires.
    if (this.inLobby) {
      if (this.roomCloseTimer) clearTimeout(this.roomCloseTimer);
      this.roomCloseTimer = null;
      if (!this.roomCh) this.roomCh = this.listen(room.key, false);
    } else if (this.roomCh && !this.roomCloseTimer) {
      this.roomCloseTimer = setTimeout(() => {
        this.roomCloseTimer = null;
        this.roomCh?.close();
        this.roomCh = null;
      }, ROOM_GRACE_MS);
    }
    // Un canal secret par place attribuée : c'est par là qu'un joueur reprend sa place.
    const wanted = new Set<string>();
    for (let i = 1; i < s.players.length; i++) {
      const rk = s.players[i].rk;
      if (rk) wanted.add(rk);
    }
    for (const [rk, ch] of this.seatChs) {
      if (wanted.has(rk)) continue;
      ch.close();
      this.seatChs.delete(rk);
    }
    for (const rk of wanted) if (!this.seatChs.has(rk)) this.seatChs.set(rk, this.listen(rk, true));
    this.pushAd();
  }

  private listen(key: string, seat: boolean): SignalChannel {
    const ch = this.backend.openSignal(key);
    ch.onMessage = (raw) => this.onSignal(ch, raw, seat);
    return ch;
  }

  private onSignal(ch: SignalChannel, raw: unknown, seat: boolean): void {
    if (this.disposed) return;
    const m = parseSignal(raw);
    if (!m) return;
    switch (m.t) {
      case 'offer':
        void this.onOffer(ch, m, seat);
        return;
      case 'ice': {
        if (m.by !== 'g') return;
        const p = this.pending.get(m.id);
        if (!p || p.ch !== ch) return;
        p.iceIn += m.c.length;
        if (p.iceIn > MAX_ICE_TOTAL) return;
        if (p.link) p.link.addCandidates(m.c);
        else p.queued.push(...m.c);
        return;
      }
      case 'ask': {
        // Fiche d'une partie privée (ou publique) : donnée à qui connaît le canal, tant que la partie est ouverte.
        if (seat || !this.open || !this.inLobby || !this.askLimit.allow('ask')) return;
        const json = this.adJson();
        if (json) ch.send({ t: 'ad', id: m.id, ad: json });
        return;
      }
      default:
        return; // answer, no, ad : des messages d'hôte, pas pour moi
    }
  }

  private async onOffer(ch: SignalChannel, m: { id: string; from: string; fp: string; sdp: string; re: boolean }, seat: boolean): Promise<void> {
    const no = (why: NoReason) => void ch.send({ t: 'no', id: m.id, why });
    const known = this.pending.get(m.id);
    if (known) {
      // Offre répétée (la réponse s'est perdue) : la même réponse repart, sans nouvelle connexion.
      if (known.ch === ch && known.answer) ch.send({ t: 'answer', id: m.id, sdp: known.answer });
      return;
    }
    if (!this.offerLimit.allow('offers')) return; // rafale d'offres : silence (répondre nourrirait l'inondation)
    if (m.fp !== this.fp) return no('version');
    if (seat) {
      if (!m.re) return; // un canal de place ne sert qu'aux reprises
    } else {
      if (m.re) return;
      if (this.banned.has(m.from)) return no('banned');
      if (!this.inLobby) return no('launched');
      if (!this.open) return no('gone');
      // L'hôte est l'autorité sur les places : joueurs présents + arrivées déjà en cours, et rien pendant le compte à rebours.
      let arriving = 0;
      for (const p of this.pending.values()) if (!p.re) arriving++;
      if (this.counting || this.onlineCount + arriving >= this.session.seats) return no('full');
    }
    if (this.pending.size >= MAX_PENDING) return no('busy');
    const entry: Pending = { id: m.id, from: m.from, re: m.re, ch, link: null, answer: null, queued: [], iceIn: 0, batch: null, timer: setTimeout(() => this.dropPending(m.id), PENDING_TIMEOUT_MS) };
    this.pending.set(m.id, entry);
    try {
      const link = await this.makeLink();
      if (this.disposed || this.pending.get(m.id) !== entry) {
        link.close();
        return;
      }
      entry.link = link;
      entry.batch = candidateBatcher((c) => void ch.send({ t: 'ice', id: m.id, by: 'h', c }));
      link.onCandidate = (c) => entry.batch?.push(c);
      link.onDead = () => this.dropPending(m.id);
      this.hub.addLink(link); // le hub attend son `hello` : c'est `admit` (la session) qui attribue ou refuse la place
      const answer = await link.acceptOffer(m.sdp);
      if (this.pending.get(m.id) !== entry) return;
      entry.answer = answer;
      ch.send({ t: 'answer', id: m.id, sdp: answer });
      if (entry.queued.length) link.addCandidates(entry.queued.splice(0));
    } catch {
      if (this.pending.get(m.id) === entry) {
        no('busy');
        this.dropPending(m.id);
      }
    }
  }

  /** Abandonne une arrivée qui n'a pas abouti (délai, lien mort) : sa place réservée est libérée. */
  private dropPending(id: string, keepLink = false): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.batch?.stop();
    if (p.link) {
      p.link.onCandidate = null;
      p.link.onDead = null;
      if (!keepLink) p.link.close();
    }
  }

  /** Le hub vient d'accueillir un joueur. */
  private admitted(peer: PlayerIndex): void {
    const link = this.hub.link(peer);
    for (const p of [...this.pending.values()]) {
      if (p.link && p.link === link) {
        this.linkPeer.set(link, p.from);
        this.dropPending(p.id, true);
      }
    }
    this.at = this.now();
    this.onAdmitted?.(peer);
    // Complet à l'arrivée de ce joueur : le lancement part tout seul.
    if (this.open && this.inLobby && this.onlineCount >= this.session.seats && this.allOnline) this.startCountdown();
    this.sync();
  }

  private rosterChanged(): void {
    if (this.disposed) return;
    // Quelqu'un est parti pendant le compte à rebours : on ne lance pas une partie avec un absent.
    if (this.counting && (!this.allOnline || this.session.state.players.length < 2)) this.cancelCountdown();
    this.sync();
  }

  // ---------- lancement ----------

  /** Hôte : lance sans attendre que la partie soit complète (au moins 2 joueurs, tous connectés). */
  launchNow(): boolean {
    if (this.disposed || !this.inLobby || this.counting) return false;
    if (this.session.state.players.length < 2 || !this.allOnline) return false;
    this.startCountdown();
    return true;
  }

  private startCountdown(): void {
    if (this.counting || !this.inLobby) return;
    this.session.setCountdown(this.countdownMs);
    this.countdownTimer = setTimeout(() => {
      this.countdownTimer = null;
      if (this.disposed) return;
      if (!this.session.launch()) {
        this.session.setCountdown(null); // un joueur a décroché au dernier moment
        this.sync();
        this.onChange?.();
      }
    }, this.countdownMs);
    this.pushAd();
    this.onChange?.();
  }

  private stopCountdownTimer(): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
  }

  cancelCountdown(): void {
    if (!this.counting) return;
    this.stopCountdownTimer();
    this.session.setCountdown(null);
    this.pushAd();
    this.onChange?.();
  }

  // ---------- pouvoirs de l'hôte ----------

  /** Retire un joueur du salon. S'il était connecté, son téléphone n'est pas réadmis dans cette partie. */
  kick(i: PlayerIndex): boolean {
    if (this.disposed || !this.inLobby) return false;
    const link = this.hub.link(i);
    const peer = link ? this.linkPeer.get(link) : undefined;
    if (!this.session.kick(i)) return false;
    if (peer) this.banned.add(peer);
    this.cancelCountdown();
    this.at = this.now();
    this.sync();
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.open = false;
    this.stopCountdownTimer();
    if (this.idleTimer) clearInterval(this.idleTimer);
    if (this.adTimer) clearTimeout(this.adTimer);
    if (this.roomCloseTimer) clearTimeout(this.roomCloseTimer);
    for (const f of this.unsub) f();
    for (const id of [...this.pending.keys()]) this.dropPending(id);
    this.roomCh?.close();
    this.roomCh = null;
    for (const ch of this.seatChs.values()) ch.close();
    this.seatChs.clear();
    if (this.lastAd !== null) this.backend.removeAd();
    this.lastAd = null;
    if (this.hub.onAdmitted) this.hub.onAdmitted = null;
  }
}

/** Une partie dont ce téléphone est l'hôte : session, hub en étoile et présence au point de rencontre. */
export class HostGame {
  readonly hub: HubHost;
  readonly room: HostRoom;
  constructor(
    deps: OnlineDeps,
    readonly session: PlayerSession,
    countdownMs = COUNTDOWN_MS,
    adDelayMs = 500,
  ) {
    this.hub = new HubHost((hello) => session.admit(hello));
    session.attach(this.hub);
    this.room = new HostRoom(deps, session, this.hub, countdownMs, adDelayMs);
  }

  dispose(): void {
    this.room.dispose();
    this.hub.close();
  }
}

// ---------- côté invité ----------

export type JoinFailure = NoReason | 'timeout' | 'offline' | 'absent' | 'error' | 'rejected' | 'cancelled';
export type JoinResult = { ok: true; hub: HubGuest } | { ok: false; why: JoinFailure; reason?: string };

export interface JoinHandle {
  done: Promise<JoinResult>;
  cancel(): void;
}

export interface JoinOptions extends OnlineDeps {
  session: PlayerSession;
  /** Clé du canal : celui de la partie (arrivée) ou celui, secret, de ma place (reprise). */
  key: string;
  /** Reprise d'une place déjà attribuée. */
  re: boolean;
  /** Délai pour joindre le point de rencontre. */
  onlineTimeoutMs?: number;
}

/**
 * Rejoint un hôte : offre sur le canal, réponse, candidats, puis `hello` au hub de l'hôte. Réussi quand
 * l'hôte a ACCUEILLI ce téléphone (place et jeton reçus) ; la session est alors branchée sur le hub.
 */
export function joinHost(opts: JoinOptions): JoinHandle {
  const { backend, session } = opts;
  const answerMs = opts.answerTimeoutMs ?? 8000;
  const id = randomHex(16);
  let finished = false;
  let link: RtcLink | null = null;
  let hub: HubGuest | null = null;
  let batch: { push(c: IceWire): void; stop(): void } | null = null;
  let iceIn = 0;
  let answered = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  };
  let resolve!: (r: JoinResult) => void;
  const done = new Promise<JoinResult>((r) => (resolve = r));
  const ch = backend.openSignal(opts.key);

  const finish = (r: JoinResult) => {
    if (finished) return;
    finished = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    batch?.stop();
    ch.onMessage = null;
    ch.onStatus = null;
    ch.close();
    if (link) {
      link.onCandidate = null;
      link.onDead = null;
    }
    if (!r.ok) {
      if (hub) {
        hub.onReject = null;
        hub.close();
      } else link?.close();
    }
    resolve(r);
  };

  const begin = async () => {
    try {
      const made = await opts.makeLink();
      if (finished) {
        made.close();
        return;
      }
      link = made;
      batch = candidateBatcher((c) => void ch.send({ t: 'ice', id, by: 'g', c }));
      made.onCandidate = (c) => batch?.push(c);
      made.onDead = () => finish({ ok: false, why: 'timeout' });
      // Le hub de l'invité prend le lien dès maintenant : il dira `hello` à l'ouverture, et la session reçoit tout dès l'accueil.
      const guest = new HubGuest(made, session.hello);
      hub = guest;
      guest.onWelcome = (you, token, rk) => {
        session.setIndex(you);
        session.setToken(token);
        session.setSeatKey(rk);
      };
      guest.onReject = (reason) => finish({ ok: false, why: 'rejected', reason });
      session.attach(guest);
      const prev = guest.onStatus;
      guest.onStatus = (up) => {
        prev?.(up);
        if (up) finish({ ok: true, hub: guest });
      };
      const sdp = await made.createOffer();
      if (finished) return;
      const offer = { t: 'offer', id, from: backend.peerId, fp: appFingerprint(), sdp, re: opts.re };
      ch.send(offer);
      // Une diffusion peut se perdre : l'offre repart une fois ; l'hôte reconnaît son identifiant.
      later(() => !answered && !finished && ch.send(offer), Math.min(2500, answerMs / 2));
      later(() => !answered && finish({ ok: false, why: 'absent' }), answerMs);
      later(() => finish({ ok: false, why: 'timeout' }), opts.openTimeoutMs ?? 25_000);
    } catch {
      finish({ ok: false, why: 'error' });
    }
  };

  ch.onMessage = (raw) => {
    const m = parseSignal(raw);
    if (!m || m.id !== id || finished) return;
    if (m.t === 'answer') {
      if (answered || !link) return;
      answered = true;
      void link.acceptAnswer(m.sdp).catch(() => finish({ ok: false, why: 'error' }));
    } else if (m.t === 'no') {
      if (!answered) finish({ ok: false, why: m.why });
    } else if (m.t === 'ice' && m.by === 'h') {
      iceIn += m.c.length;
      if (iceIn <= MAX_ICE_TOTAL) link?.addCandidates(m.c);
    }
  };

  let started = false;
  const start = () => {
    if (started || finished) return;
    started = true;
    void begin();
  };
  ch.onStatus = (s) => s === 'online' && start();
  if (ch.status === 'online') start();
  later(() => !started && finish({ ok: false, why: 'offline' }), opts.onlineTimeoutMs ?? 8000);

  return { done, cancel: () => finish({ ok: false, why: 'cancelled' }) };
}

/** Demande la fiche d'une partie par son canal (partie privée : le code). null = personne n'a répondu. */
export function askAd(backend: LobbyBackend, key: string, timeoutMs = 5000): { done: Promise<GameAd | null>; cancel(): void } {
  const id = randomHex(16);
  const ch = backend.openSignal(key);
  let finished = false;
  let resolve!: (ad: GameAd | null) => void;
  const done = new Promise<GameAd | null>((r) => (resolve = r));
  const timers: ReturnType<typeof setTimeout>[] = [];
  const finish = (ad: GameAd | null) => {
    if (finished) return;
    finished = true;
    timers.forEach(clearTimeout);
    ch.onMessage = null;
    ch.onStatus = null;
    ch.close();
    resolve(ad);
  };
  ch.onMessage = (raw) => {
    const m = parseSignal(raw);
    if (!m || m.t !== 'ad' || m.id !== id) return;
    const ad = parseAd(m.ad);
    // La fiche doit être celle du canal demandé, et de ma version de l'appli pour être joignable.
    if (ad && ad.room === key) finish(ad);
  };
  let asked = false;
  const ask = () => {
    if (finished) return;
    asked = true;
    ch.send({ t: 'ask', id });
  };
  ch.onStatus = (s) => s === 'online' && !asked && ask();
  if (ch.status === 'online') ask();
  timers.push(setTimeout(() => asked && ask(), Math.min(1500, timeoutMs / 2))); // une diffusion peut se perdre
  timers.push(setTimeout(() => finish(null), timeoutMs));
  return { done, cancel: () => finish(null) };
}

// ---------- reprise automatique ----------

export type ReconnectState =
  | 'idle'
  /** Tentative en cours. */
  | 'trying'
  /** L'hôte ne répond pas : on réessaiera. */
  | 'absent'
  /** L'hôte a refusé (place prise, autre version) : inutile de réessayer. */
  | 'refused';

/** Invité : retrouve sa place après une coupure, par le canal secret de la place, en réessayant tant que l'hôte ne répond pas. */
export class Reconnector {
  state: ReconnectState = 'idle';
  /** Raison donnée par l'hôte quand il refuse. */
  reason = '';
  onState: (() => void) | null = null;
  /** La liaison est revenue : `hub` est le nouveau transport (déjà branché sur la session). */
  onHub: ((hub: HubGuest) => void) | null = null;
  private attempt: JoinHandle | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private stopped = false;

  constructor(
    private deps: OnlineDeps,
    private session: PlayerSession,
    private delays: readonly number[] = [1500, 3000, 6000, 10_000, 15_000],
  ) {}

  /** Peut-on reprendre cette partie sans l'hôte à côté ? (place attribuée et clé de reprise connue) */
  static canResume(session: PlayerSession): boolean {
    const s = session.state;
    return s.me !== 0 && !!s.room?.seat && !!s.players[s.me]?.token;
  }

  private set(state: ReconnectState): void {
    if (this.state === state) return;
    this.state = state;
    this.onState?.();
  }

  /** Lance une tentative maintenant (coupure constatée, page revenue au premier plan, bouton « Reconnecter »). */
  poke(): void {
    if (this.stopped || this.attempt || this.session.connected) return;
    if (this.state === 'refused') return;
    const seat = this.session.state.room?.seat;
    if (!seat || !Reconnector.canResume(this.session)) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.state === 'idle') this.set('trying');
    const attempt = joinHost({ ...this.deps, session: this.session, key: seat, re: true });
    this.attempt = attempt;
    void attempt.done.then((r) => {
      if (this.attempt !== attempt) return;
      this.attempt = null;
      if (this.stopped) return;
      if (r.ok) {
        this.tries = 0;
        this.set('idle');
        this.onHub?.(r.hub);
        return;
      }
      if (r.why === 'rejected' || r.why === 'version' || r.why === 'banned') {
        this.reason = r.reason ?? '';
        this.set('refused');
        return;
      }
      this.set('absent');
      const delay = this.delays[Math.min(this.tries, this.delays.length - 1)];
      this.tries++;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.poke();
      }, delay);
    });
  }

  /** La liaison vient de tomber : premier essai, si aucune série n'est déjà en cours. */
  lost(): void {
    if (this.state === 'idle' && !this.attempt && !this.timer) this.poke();
  }

  /** Essais sans réponse de l'hôte depuis la dernière liaison. */
  get failures(): number {
    return this.tries;
  }

  /** Nouvelle série d'essais (bouton de l'utilisateur, après un refus par exemple). */
  retry(): void {
    this.tries = 0;
    if (this.state === 'refused') this.state = 'idle';
    this.poke();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const a = this.attempt;
    this.attempt = null;
    a?.cancel();
  }
}

// ---------- recherche aléatoire ----------

export type SearchState = 'connecting' | 'searching' | 'joining' | 'hosting';

export type SearchResult = { kind: 'guest'; session: PlayerSession; hub: HubGuest; ad: GameAd } | { kind: 'host'; game: HostGame };

export interface SearchOptions extends OnlineDeps {
  /** Session d'invité pour cette partie (voir createGuestSession). */
  guestSession: (ad: GameAd) => PlayerSession;
  /** Ma propre partie, publiée si je suis désigné hôte (2 joueurs, publique, mes réglages). */
  hostGame: () => HostGame;
  /** Durée d'exclusion d'une partie après un échec (ms). */
  excludeMs?: number;
  /** Temps laissé à l'annuaire pour arriver en entier avant la première décision (ms). */
  settleMs?: number;
}

/**
 * Recherche aléatoire : rejoint la partie publique qui attend depuis le plus longtemps ; sinon, si
 * quelqu'un d'autre cherche aussi, l'un des deux publie une partie que l'autre rejoint (voir decideSeek).
 */
export class RandomSearch {
  state: SearchState = 'connecting';
  onState: (() => void) | null = null;
  /** Trouvé : une partie rejointe, ou ma partie provisoire qu'un joueur vient de rejoindre. */
  onDone: ((r: SearchResult) => void) | null = null;
  /** Nombre d'autres personnes qui cherchent en ce moment. */
  others = 0;

  private watch: LobbyWatch | null = null;
  private excluded = new Map<string, number>();
  private joining: { handle: JoinHandle; ad: GameAd; session: PlayerSession } | null = null;
  private hosting: HostGame | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private finished = false;
  private now: () => number;
  private fp = appFingerprint();
  /** L'annuaire a eu le temps d'arriver : on peut décider (sinon on rejoindrait la première annonce reçue, pas la plus ancienne). */
  private settled = false;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private opts: SearchOptions) {
    this.now = opts.now ?? Date.now;
  }

  start(): void {
    if (this.watch || this.finished) return;
    this.opts.backend.enterQueue(serializeSeeker({ id: this.opts.backend.peerId, fp: this.fp }));
    this.watch = watchLobby(this.opts.backend, () => this.step(), this.now);
  }

  private set(state: SearchState): void {
    if (this.state === state) return;
    this.state = state;
    this.onState?.();
  }

  private step(): void {
    if (this.finished || !this.watch) return;
    const view = this.watch.view();
    const others = view.seekers.filter((s) => s.id !== this.opts.backend.peerId && s.fp === this.fp).length;
    if (others !== this.others) {
      this.others = others;
      this.onState?.();
    }
    if (view.status !== 'online') {
      if (!this.joining && !this.hosting) this.set('connecting');
      return;
    }
    if (!this.settled) {
      this.settleTimer ??= setTimeout(() => {
        this.settleTimer = null;
        this.settled = true;
        this.step();
      }, this.opts.settleMs ?? 600);
      this.set('searching');
      return;
    }
    if (this.joining) return;
    const now = this.now();
    for (const [room, until] of this.excluded) if (until <= now) this.excluded.delete(room);
    const host = this.hosting;
    const decision = decideSeek({
      me: this.opts.backend.peerId,
      fp: this.fp,
      ads: view.ads,
      seekers: view.seekers,
      excluded: new Set(this.excluded.keys()),
      hosting: host ? { room: host.session.state.room!.key, since: host.session.state.room!.since ?? 0, guests: host.session.state.players.length - 1 } : null,
    });
    switch (decision.do) {
      case 'join':
        this.join(decision.ad);
        return;
      case 'yield':
        // Une partie passe avant la mienne et personne ne m'a rejoint : je retire la mienne.
        this.hosting = null;
        host?.dispose();
        this.opts.backend.enterQueue(serializeSeeker({ id: this.opts.backend.peerId, fp: this.fp }));
        this.join(decision.ad);
        return;
      case 'host':
        this.becomeHost();
        return;
      case 'wait':
        this.set(host ? 'hosting' : 'searching');
        this.wakeAtNextExpiry();
        return;
    }
  }

  /** Une exclusion qui expire peut débloquer la recherche : on réévalue à ce moment-là. */
  private wakeAtNextExpiry(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.excluded.size === 0) return;
    const next = Math.min(...this.excluded.values());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.step();
    }, Math.max(50, next - this.now() + 20));
  }

  private join(ad: GameAd): void {
    const session = this.opts.guestSession(ad);
    const handle = joinHost({ backend: this.opts.backend, makeLink: this.opts.makeLink, now: this.now, answerTimeoutMs: this.opts.answerTimeoutMs, openTimeoutMs: this.opts.openTimeoutMs, session, key: ad.room, re: false });
    this.joining = { handle, ad, session };
    this.set('joining');
    void handle.done.then((r) => {
      if (this.joining?.handle !== handle) return;
      this.joining = null;
      if (this.finished) return;
      if (r.ok) {
        this.finish({ kind: 'guest', session, hub: r.hub, ad });
        return;
      }
      // Complète, partie disparue, liaison impossible : cette partie est écartée un moment, et la règle est rejouée.
      const long = r.why === 'version' || r.why === 'banned';
      this.excluded.set(ad.room, this.now() + (long ? 10 * 60_000 : (this.opts.excludeMs ?? 20_000)));
      this.set('searching');
      this.step();
    });
  }

  private becomeHost(): void {
    if (this.hosting) return;
    const game = this.opts.hostGame();
    this.hosting = game;
    game.room.onAdmitted = () => {
      if (this.hosting !== game || this.finished) return;
      this.hosting = null;
      this.finish({ kind: 'host', game });
    };
    game.room.publish();
    this.opts.backend.leaveQueue(); // mon annonce me représente maintenant (même état de présence : aucun trou)
    this.set('hosting');
  }

  private finish(r: SearchResult): void {
    if (this.finished) return;
    this.finished = true;
    this.cleanup(r.kind === 'host' ? null : this.hosting);
    this.onDone?.(r);
  }

  private cleanup(host: HostGame | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = null;
    this.opts.backend.leaveQueue();
    this.watch?.stop();
    this.watch = null;
    host?.dispose();
    this.hosting = null;
  }

  cancel(): void {
    if (this.finished) return;
    this.finished = true;
    const j = this.joining;
    this.joining = null;
    j?.handle.cancel();
    this.cleanup(this.hosting);
  }
}
