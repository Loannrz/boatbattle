/**
 * Point de rencontre par Supabase Realtime : presence (annuaire, file de recherche) et broadcast
 * (signalisation), sur des canaux publics. Aucune table, aucun compte : seulement l'adresse du projet et
 * sa clé PUBLIQUE.
 *
 * La bibliothèque est chargée à la demande (import dynamique) : elle ne pèse rien tant qu'on ne joue pas
 * en ligne, et l'appli démarre hors ligne sans elle.
 *
 * Conséquence des canaux publics : quiconque a la clé publique peut lire et écrire sur n'importe quel
 * canal dont il connaît le nom. Rien de ce qui arrive ici n'est donc fiable (voir backend.ts) ; les canaux
 * de reprise d'une place ont un nom secret (96 bits), connu de l'hôte et du joueur seulement.
 */

import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { OnlineConfig } from '../../config/online';
import { TopicBackend, type BackendOptions, type BackendStatus, type Topic } from './backend';

/** Préfixe des canaux de l'appli dans le projet Supabase. */
const PREFIX = 'boatbattle:';
const EVENT = 'm';

export class SupabaseBackend extends TopicBackend {
  readonly kind = 'supabase' as const;
  private client: Promise<SupabaseClient> | null = null;

  constructor(
    private config: OnlineConfig,
    opts: BackendOptions = {},
  ) {
    super(opts);
  }

  private getClient(): Promise<SupabaseClient> {
    this.client ??= import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(this.config.url, this.config.key, {
        // Pas de compte : ni session gardée, ni jeton rafraîchi, ni lecture de l'adresse de la page.
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
    );
    return this.client;
  }

  protected join(name: string, presence: boolean): Topic {
    let status: BackendStatus = 'connecting';
    let channel: RealtimeChannel | null = null;
    let left = false;
    const setStatus = (s: BackendStatus) => {
      if (left || status === s) return;
      status = s;
      topic.onStatus?.(s);
    };
    const topic: Topic = {
      get status() {
        return status;
      },
      setState: (state) => {
        if (left || status !== 'online' || !channel) return;
        // Les erreurs de présence (débit dépassé, coupure) ne doivent jamais remonter : le prochain « online » renverra l'état.
        void (state ? channel.track(state) : channel.untrack()).catch(() => undefined);
      },
      send: (data) => {
        // Jamais d'envoi avant l'abonnement : la bibliothèque passerait par une requête HTTP à la place.
        if (left || status !== 'online' || !channel) return false;
        void channel.send({ type: 'broadcast', event: EVENT, payload: { d: data } }).catch(() => undefined);
        return true;
      },
      onMessage: null,
      onPresence: null,
      onStatus: null,
      leave: () => {
        if (left) return;
        left = true;
        status = 'offline';
        const ch = channel;
        channel = null;
        if (ch) void this.getClient().then((c) => c.removeChannel(ch)).catch(() => undefined);
      },
    };
    void this.getClient()
      .then((client) => {
        if (left || this.disposed) return;
        const ch = client.channel(PREFIX + name, { config: { broadcast: { self: false, ack: false }, presence: { key: this.peerId } } });
        channel = ch;
        ch.on('broadcast', { event: EVENT }, (msg: { payload?: unknown }) => {
          if (left) return;
          const p = msg?.payload;
          if (p && typeof p === 'object' && !Array.isArray(p)) topic.onMessage?.((p as { d?: unknown }).d);
        });
        if (presence) {
          ch.on('presence', { event: 'sync' }, () => {
            if (left) return;
            const state = ch.presenceState() as Record<string, unknown>;
            const others: unknown[] = [];
            for (const [key, metas] of Object.entries(state)) {
              if (key === this.peerId || !Array.isArray(metas) || metas.length === 0) continue;
              others.push(metas[metas.length - 1]); // un même identifiant présent deux fois : son état le plus récent
            }
            topic.onPresence?.(others);
          });
        }
        ch.subscribe((s) => {
          // SUBSCRIBED revient après chaque reconnexion (la connexion publique est coupée au bout de 24 h au plus).
          if (s === 'SUBSCRIBED') setStatus('online');
          else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') setStatus('offline');
        });
      })
      .catch(() => setStatus('offline')); // bibliothèque non chargée (hors ligne) : pas de point de rencontre
    return topic;
  }

  dispose(): void {
    if (this.disposed) return;
    super.dispose();
    const c = this.client;
    this.client = null;
    if (c) void c.then((client) => client.removeAllChannels()).catch(() => undefined);
  }
}
