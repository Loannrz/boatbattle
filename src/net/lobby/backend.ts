/**
 * Point de rencontre des parties en ligne : annuaire des parties publiées, file de recherche aléatoire et
 * canal de signalisation par partie. Une fois deux téléphones reliés (WebRTC), plus rien ne passe par ici.
 *
 * `LobbyBackend` a deux réalisations :
 *  - `SupabaseBackend` (supabaseBackend.ts) : Supabase Realtime, presence + broadcast, aucune table ;
 *  - `LocalBackend` (localBackend.ts) : BroadcastChannel entre les onglets d'un même navigateur, pour
 *    essayer sans clés.
 *
 * Tout ce qui SORT d'un backend est brut et NON FIABLE (n'importe qui peut écrire avec la clé publique) :
 * la validation est faite par ceux qui lisent (game/lobby.ts pour les annonces, net/signal.ts pour la
 * signalisation). Un backend ne fait que transporter, et limiter ce que CE téléphone envoie.
 */

import { RateLimiter, randomHex } from '../../game/lobby';

export type BackendStatus = 'connecting' | 'online' | 'offline';

/** Canal de signalisation d'une partie (ou d'une place) : chaque message va à tous les autres présents. */
export interface SignalChannel {
  readonly status: BackendStatus;
  /** false = pas parti (canal pas prêt, fermé, ou trop de messages d'affilée). */
  send(msg: unknown): boolean;
  /** Message BRUT d'un autre présent (à relire avec parseSignal). */
  onMessage: ((raw: unknown) => void) | null;
  onStatus: ((status: BackendStatus) => void) | null;
  close(): void;
}

/** Ce que les autres ont publié en ce moment (brut). Mes propres entrées n'y sont pas. */
export interface LobbySnapshot {
  ads: unknown[];
  seekers: unknown[];
}

export interface LobbyBackend {
  readonly kind: 'supabase' | 'local';
  /** Identifiant de CE téléphone pour cette session de l'appli (aléatoire, jamais gardé). */
  readonly peerId: string;
  /** Annuaire : publie mon annonce, ou remplace la précédente (une seule par téléphone). */
  publishAd(ad: string): void;
  /** Annuaire : retire mon annonce. Elle disparaît aussi d'elle-même si ce téléphone se déconnecte. */
  removeAd(): void;
  /** File de recherche aléatoire : je cherche une partie. */
  enterQueue(entry: string): void;
  leaveQueue(): void;
  /** S'abonne à l'annuaire et à la file. Rend la fonction qui arrête l'abonnement. */
  watch(onSnapshot: (snapshot: LobbySnapshot) => void, onStatus?: (status: BackendStatus) => void): () => void;
  /** Ouvre le canal de signalisation d'une partie ou d'une place (`key` : clé de canal, voir game/lobby.ts). */
  openSignal(key: string): SignalChannel;
  dispose(): void;
}

/** Canal nommé du transport sous-jacent : présence (un état par présent) et diffusion. */
export interface Topic {
  readonly status: BackendStatus;
  /** Mon état de présence (null = aucun). Sans effet tant que le canal n'est pas « online ». */
  setState(state: Record<string, string> | null): void;
  send(data: unknown): boolean;
  onMessage: ((raw: unknown) => void) | null;
  /** États de présence des AUTRES, bruts. */
  onPresence: ((states: unknown[]) => void) | null;
  onStatus: ((status: BackendStatus) => void) | null;
  leave(): void;
}

export interface BackendOptions {
  /**
   * Débit des changements de présence (annonce, file) : `burst` d'affilée, puis un tous les `refillMs`.
   * Par défaut 3 puis un toutes les 11 s, soit 5 au plus par fenêtre de 30 s : Supabase coupe un client au-delà.
   */
  presenceBurst?: number;
  presenceRefillMs?: number;
}

const LOBBY_TOPIC = 'lobby';
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Tout ce qui est commun aux deux backends : une seule présence par téléphone sur le canal « lobby »
 * (annonce et recherche dans le même état, donc sans trou entre « je cherche » et « j'ai publié »),
 * limite de débit à l'envoi, et un canal par partie pour la signalisation.
 */
export abstract class TopicBackend implements LobbyBackend {
  abstract readonly kind: 'supabase' | 'local';
  readonly peerId = randomHex(16);

  private lobby: Topic | null = null;
  private watchers = new Set<{ snap: (s: LobbySnapshot) => void; status?: (s: BackendStatus) => void }>();
  private mine: { ad?: string; seek?: string } = {};
  /** Dernier état réellement envoyé (JSON), pour ne pas renvoyer deux fois la même chose. */
  private sent: string | null = null;
  private last: LobbySnapshot = { ads: [], seekers: [] };
  private presenceLimit: RateLimiter;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private signals = new Set<SignalChannel>();
  protected disposed = false;

  constructor(opts: BackendOptions = {}) {
    this.presenceLimit = new RateLimiter(opts.presenceBurst ?? 3, opts.presenceRefillMs ?? 11_000);
  }

  /** Rejoint un canal nommé du transport. `presence` : ce canal suit la présence des autres. */
  protected abstract join(topic: string, presence: boolean): Topic;

  // ---------- annuaire et file ----------

  publishAd(ad: string): void {
    this.mine.ad = ad;
    this.syncLobby();
  }

  removeAd(): void {
    delete this.mine.ad;
    this.syncLobby();
  }

  enterQueue(entry: string): void {
    this.mine.seek = entry;
    this.syncLobby();
  }

  leaveQueue(): void {
    delete this.mine.seek;
    this.syncLobby();
  }

  watch(onSnapshot: (snapshot: LobbySnapshot) => void, onStatus?: (status: BackendStatus) => void): () => void {
    const w = { snap: onSnapshot, status: onStatus };
    this.watchers.add(w);
    this.syncLobby();
    // Le nouvel abonné reçoit l'état connu sans attendre le prochain changement (après la fin de l'appel en cours).
    queueMicrotask(() => {
      if (!this.watchers.has(w)) return;
      w.status?.(this.lobby?.status ?? 'connecting');
      if (this.lobby?.status === 'online') w.snap(this.last);
    });
    return () => {
      this.watchers.delete(w);
      this.syncLobby();
    };
  }

  private get hasState(): boolean {
    return this.mine.ad !== undefined || this.mine.seek !== undefined;
  }

  /** Ouvre, met à jour ou quitte le canal « lobby » selon ce que ce téléphone y fait. */
  private syncLobby(): void {
    if (this.disposed) return;
    const needed = this.watchers.size > 0 || this.hasState;
    if (!needed) {
      // Plus rien à dire ni à écouter : quitter le canal retire ma présence, sans appel de plus.
      if (this.presenceTimer) clearTimeout(this.presenceTimer);
      this.presenceTimer = null;
      this.lobby?.leave();
      this.lobby = null;
      this.sent = null;
      this.last = { ads: [], seekers: [] };
      return;
    }
    if (!this.lobby) {
      const topic = this.join(LOBBY_TOPIC, true);
      this.lobby = topic;
      this.sent = null;
      topic.onPresence = (states) => {
        if (this.lobby !== topic) return;
        const ads: unknown[] = [];
        const seekers: unknown[] = [];
        for (const s of states) {
          if (!isObj(s)) continue;
          if (typeof s.ad === 'string') ads.push(s.ad);
          if (typeof s.seek === 'string') seekers.push(s.seek);
        }
        this.last = { ads, seekers };
        for (const w of [...this.watchers]) w.snap(this.last);
      };
      topic.onStatus = (status) => {
        if (this.lobby !== topic) return;
        if (status === 'online') {
          this.sent = null; // (re)connexion : le serveur a oublié ma présence
          this.pushPresence();
        }
        for (const w of [...this.watchers]) w.status?.(status);
      };
    }
    this.pushPresence();
  }

  /** Envoie mon état de présence s'il a changé, sans dépasser le débit ; sinon le dernier état partira dès que possible. */
  private pushPresence(): void {
    const topic = this.lobby;
    if (!topic || topic.status !== 'online') return;
    const state = this.hasState ? { ...this.mine } : null;
    const json = JSON.stringify(state);
    if (json === (this.sent ?? 'null')) return;
    if (this.presenceTimer) return; // un envoi est déjà programmé : il prendra le dernier état
    if (!this.presenceLimit.allow('presence')) {
      this.presenceTimer = setTimeout(() => {
        this.presenceTimer = null;
        this.pushPresence();
      }, this.presenceLimit.waitMs('presence') + 20);
      return;
    }
    this.sent = json;
    topic.setState(state);
  }

  // ---------- signalisation ----------

  openSignal(key: string): SignalChannel {
    const topic = this.join(`room:${key}`, false);
    const limit = new RateLimiter(30, 250); // 30 messages d'affilée, puis 4 par seconde : large pour une connexion, court pour un abus
    let closed = false;
    const ch: SignalChannel = {
      get status() {
        return closed ? 'offline' : topic.status;
      },
      send: (msg) => !closed && limit.allow('out') && topic.send(msg),
      onMessage: null,
      onStatus: null,
      close: () => {
        if (closed) return;
        closed = true;
        this.signals.delete(ch);
        topic.onMessage = null;
        topic.onStatus = null;
        topic.leave();
      },
    };
    topic.onMessage = (raw) => !closed && ch.onMessage?.(raw);
    topic.onStatus = (status) => !closed && ch.onStatus?.(status);
    this.signals.add(ch);
    return ch;
  }

  dispose(): void {
    if (this.disposed) return;
    for (const ch of [...this.signals]) ch.close();
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
    this.lobby?.leave();
    this.lobby = null;
    this.watchers.clear();
    this.mine = {};
    this.disposed = true;
  }
}
