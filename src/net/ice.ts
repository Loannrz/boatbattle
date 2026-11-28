/**
 * Serveurs ICE d'une connexion : les serveurs STUN fixes, plus un relais TURN quand il est disponible.
 *
 * Le secret du relais n'est jamais dans l'appli : une Edge Function Supabase fabrique des identifiants
 * temporaires (supabase/functions/turn-credentials/). L'appli les demande juste avant de créer une
 * connexion. Si la fonction est absente, lente ou en erreur, on continue avec STUN seul : la connexion
 * marchera sur la plupart des réseaux, pas entre deux réseaux fermés.
 *
 * La réponse de la fonction est relue comme n'importe quelle donnée reçue : seules des adresses
 * stun:, turn: ou turns: de forme ordinaire sont gardées.
 */

import { ICE_SERVERS, TURN_CACHE_MS, TURN_FETCH_TIMEOUT_MS } from '../config/network';
import { ONLINE_CONFIG, TURN_FUNCTION, type OnlineConfig } from '../config/online';

const MAX_SERVERS = 6;
const MAX_URLS = 8;
const URL_RE = /^(stun|turn|turns):[A-Za-z0-9.\-[\]:]{1,200}(\?transport=(udp|tcp))?$/;

/** Port 53 : bloqué par les navigateurs, il ne ferait que ralentir la connexion. */
const usesPort53 = (url: string): boolean => /:53(\?|$)/.test(url);

/** Garde ce qui ressemble à une liste de serveurs ICE, et rien d'autre. */
export function sanitizeIceServers(raw: unknown): RTCIceServer[] {
  if (!Array.isArray(raw)) return [];
  const out: RTCIceServer[] = [];
  for (const item of raw.slice(0, MAX_SERVERS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const list = (Array.isArray(r.urls) ? r.urls : [r.urls]).slice(0, MAX_URLS);
    const urls = list.filter((u): u is string => typeof u === 'string' && URL_RE.test(u) && !usesPort53(u));
    if (urls.length === 0) continue;
    const server: RTCIceServer = { urls };
    const relay = urls.some((u) => u.startsWith('turn'));
    if (relay) {
      // Un relais sans identifiants ne sert à rien (et ferait échouer la création de la connexion).
      if (typeof r.username !== 'string' || typeof r.credential !== 'string' || !r.username || !r.credential || r.username.length > 512 || r.credential.length > 512) continue;
      server.username = r.username;
      server.credential = r.credential;
    }
    out.push(server);
  }
  return out;
}

let cache: { at: number; servers: RTCIceServer[] } | null = null;

/** Pour les tests. */
export function resetIceCache(): void {
  cache = null;
}

/**
 * Serveurs ICE à utiliser pour une nouvelle connexion. Ne lève jamais : au pire, STUN seul.
 * `relay` dit si un relais TURN a été obtenu (pour l'expliquer en cas d'échec de connexion).
 */
export async function loadIceServers(
  config: OnlineConfig | null = ONLINE_CONFIG,
  fetchFn: typeof fetch | undefined = typeof fetch === 'function' ? fetch : undefined,
  now: () => number = Date.now,
): Promise<{ servers: RTCIceServer[]; relay: boolean }> {
  const fallback = { servers: ICE_SERVERS, relay: false };
  if (!config || !fetchFn) return fallback;
  if (cache && now() - cache.at < TURN_CACHE_MS) return { servers: [...ICE_SERVERS, ...cache.servers], relay: true };
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => abort?.abort(), TURN_FETCH_TIMEOUT_MS);
  try {
    // Seulement l'en-tête `apikey` : la clé publique n'est pas un jeton d'utilisateur.
    const res = await fetchFn(`${config.url}/functions/v1/${TURN_FUNCTION}`, { method: 'POST', headers: { apikey: config.key, 'content-type': 'application/json' }, body: '{}', signal: abort?.signal, cache: 'no-store' });
    if (!res.ok) return fallback;
    const text = await res.text();
    if (text.length > 20_000) return fallback;
    const body: unknown = JSON.parse(text);
    const servers = sanitizeIceServers((body as { iceServers?: unknown } | null)?.iceServers).filter((s) => (s.urls as string[]).some((u) => u.startsWith('turn')));
    if (servers.length === 0) return fallback;
    cache = { at: now(), servers };
    return { servers: [...ICE_SERVERS, ...servers], relay: true };
  } catch {
    return fallback; // fonction absente, réseau coupé, réponse illisible : STUN seul
  } finally {
    clearTimeout(timer);
  }
}
