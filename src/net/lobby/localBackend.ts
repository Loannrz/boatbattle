/**
 * Point de rencontre « mode essai local » : les onglets d'un même navigateur se parlent par
 * BroadcastChannel. Aucun serveur, aucune clé : sert à essayer les parties en ligne sur un seul appareil.
 *
 * Présence sans minuteur : un onglet en arrière-plan voit ses minuteurs fortement ralentis, alors qu'il
 * reçoit toujours ses messages. Donc pas de battement périodique : chacun annonce son état quand il
 * change, répond à « qui est là ? » (`who`) dès qu'on le lui demande, et dit au revoir en partant
 * (`pagehide`). Un onglet tué sans prévenir est repéré par un appel (`ping`) resté sans réponse.
 */

import { TopicBackend, type BackendOptions, type BackendStatus, type Topic } from './backend';

/** Diffusion entre contextes (BroadcastChannel dans le navigateur, mémoire dans les tests). */
export interface Bus {
  post(data: unknown): void;
  onmessage: ((data: unknown) => void) | null;
  close(): void;
}

export const LOCAL_BUS_NAME = 'boatbattle-lobby-1';
/** Sans réponse à un appel après ce délai, un onglet est considéré comme parti. */
const PING_TIMEOUT_MS = 1500;

/** Réseau en mémoire pour les tests : chaque `connect()` rend un bus relié aux autres, livraison asynchrone avec copie. */
export function createMemoryBuses(): { connect(): Bus } {
  const all = new Set<Bus>();
  return {
    connect() {
      let open = true;
      const bus: Bus = {
        onmessage: null,
        post(data) {
          if (!open) return;
          const json = JSON.stringify(data);
          for (const other of all) {
            if (other === bus) continue;
            setTimeout(() => other.onmessage?.(JSON.parse(json)), 0);
          }
        },
        close() {
          open = false;
          bus.onmessage = null;
          all.delete(bus);
        },
      };
      all.add(bus);
      return bus;
    },
  };
}

function browserBus(): Bus {
  const bc = new BroadcastChannel(LOCAL_BUS_NAME);
  const bus: Bus = {
    onmessage: null,
    post: (data) => {
      try {
        bc.postMessage(data);
      } catch {
        /* canal fermé ou donnée non copiable : ignoré */
      }
    },
    close: () => bc.close(),
  };
  bc.onmessage = (ev) => bus.onmessage?.(ev.data);
  return bus;
}

interface LocalTopic {
  name: string;
  presence: boolean;
  state: Record<string, string> | null;
  peers: Map<string, unknown>;
  topic: Topic;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64;

export class LocalBackend extends TopicBackend {
  readonly kind = 'local' as const;
  private bus: Bus;
  private topics = new Map<string, LocalTopic>();
  private pongs = new Set<string>();
  private sweepTimer: ReturnType<typeof setTimeout> | null = null;
  private onPageHide = () => this.bus.post({ k: 'bye', from: this.peerId });
  private sweepEvery: ReturnType<typeof setInterval> | null = null;
  private onVisible = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') this.sweep();
  };
  /** Onglet ressorti du cache de navigation : les autres l'avaient oublié au `pagehide`. */
  private onPageShow = () => {
    for (const t of this.topics.values()) {
      if (t.state) this.bus.post({ k: 'state', topic: t.name, from: this.peerId, state: t.state });
      if (t.presence) this.bus.post({ k: 'who', topic: t.name, from: this.peerId });
    }
  };

  /** `bus` : pour les tests. Par défaut, un BroadcastChannel partagé par les onglets de ce navigateur. */
  constructor(bus?: Bus, opts: BackendOptions = {}) {
    super(opts);
    this.bus = bus ?? browserBus();
    this.bus.onmessage = (data) => this.onBus(data);
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onPageShow);
      document.addEventListener('visibilitychange', this.onVisible);
      this.sweepEvery = setInterval(this.onVisible, 15_000);
    }
  }

  static available(): boolean {
    return typeof BroadcastChannel !== 'undefined';
  }

  protected join(name: string, presence: boolean): Topic {
    const prev = this.topics.get(name);
    if (prev) return prev.topic; // même canal demandé deux fois : même objet
    const entry: LocalTopic = { name, presence, state: null, peers: new Map(), topic: null as unknown as Topic };
    let status: BackendStatus = 'connecting';
    const topic: Topic = {
      get status() {
        return status;
      },
      setState: (state) => {
        if (status !== 'online' || this.topics.get(name) !== entry) return;
        entry.state = state;
        this.bus.post({ k: 'state', topic: name, from: this.peerId, state });
      },
      send: (data) => {
        if (status !== 'online' || this.topics.get(name) !== entry) return false;
        this.bus.post({ k: 'msg', topic: name, from: this.peerId, data });
        return true;
      },
      onMessage: null,
      onPresence: null,
      onStatus: null,
      leave: () => {
        if (this.topics.get(name) !== entry) return;
        this.topics.delete(name);
        if (entry.state) this.bus.post({ k: 'state', topic: name, from: this.peerId, state: null });
        status = 'offline';
      },
    };
    entry.topic = topic;
    this.topics.set(name, entry);
    // « Connexion » asynchrone, comme un vrai réseau : celui qui a rejoint a le temps de poser ses rappels.
    queueMicrotask(() => {
      if (this.topics.get(name) !== entry) return;
      status = 'online';
      topic.onStatus?.('online');
      if (presence) {
        topic.onPresence?.([]);
        this.bus.post({ k: 'who', topic: name, from: this.peerId });
      }
    });
    return topic;
  }

  private notify(entry: LocalTopic): void {
    entry.topic.onPresence?.([...entry.peers.values()]);
  }

  private onBus(m: unknown): void {
    if (this.disposed || !isObj(m) || !isId(m.from) || m.from === this.peerId) return;
    const from = m.from;
    switch (m.k) {
      case 'who': {
        const t = typeof m.topic === 'string' ? this.topics.get(m.topic) : undefined;
        if (t?.state) this.bus.post({ k: 'state', topic: t.name, from: this.peerId, state: t.state });
        return;
      }
      case 'state': {
        const t = typeof m.topic === 'string' ? this.topics.get(m.topic) : undefined;
        if (!t || !t.presence) return;
        if (m.state === null || m.state === undefined) {
          if (!t.peers.delete(from)) return;
        } else t.peers.set(from, m.state);
        this.notify(t);
        return;
      }
      case 'msg': {
        const t = typeof m.topic === 'string' ? this.topics.get(m.topic) : undefined;
        t?.topic.onMessage?.(m.data);
        return;
      }
      case 'bye':
        this.forget(from);
        return;
      case 'ping':
        this.bus.post({ k: 'pong', from: this.peerId, to: from });
        return;
      case 'pong':
        if (m.to === this.peerId) this.pongs.add(from);
        return;
    }
  }

  private forget(peer: string): void {
    for (const t of this.topics.values()) if (t.peers.delete(peer)) this.notify(t);
  }

  /** Appelle tous les onglets connus ; ceux qui ne répondent pas (onglet tué sans au revoir) sont oubliés. */
  sweep(): void {
    if (this.disposed || this.sweepTimer) return;
    const known = new Set<string>();
    for (const t of this.topics.values()) for (const id of t.peers.keys()) known.add(id);
    if (known.size === 0) return;
    this.pongs.clear();
    this.bus.post({ k: 'ping', from: this.peerId });
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null;
      for (const id of known) if (!this.pongs.has(id)) this.forget(id);
    }, PING_TIMEOUT_MS);
  }

  dispose(): void {
    if (this.disposed) return;
    super.dispose();
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    this.sweepTimer = null;
    this.bus.post({ k: 'bye', from: this.peerId });
    this.bus.close();
    this.topics.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('pageshow', this.onPageShow);
      if (this.sweepEvery) clearInterval(this.sweepEvery);
      document.removeEventListener('visibilitychange', this.onVisible);
    }
  }
}
