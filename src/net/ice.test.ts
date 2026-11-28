/** Serveurs ICE : identifiants TURN temporaires demandés à l'Edge Function, réponse relue, repli sur STUN seul. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICE_SERVERS, TURN_CACHE_MS } from '../config/network';
import { readOnlineConfig } from '../config/online';
import { loadIceServers, resetIceCache, sanitizeIceServers } from './ice';

const config = { url: 'https://exemple.supabase.co', key: 'sb_publishable_exemple' };
const cloudflare = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'],
      username: 'utilisateur-temporaire',
      credential: 'mot-de-passe-temporaire',
    },
  ],
};
const respond = (body: unknown, ok = true) => vi.fn(async () => ({ ok, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }) as unknown as Response);

afterEach(() => {
  resetIceCache();
  vi.useRealTimers();
});

describe('serveurs ICE', () => {
  it('sans configuration (mode essai local) : STUN seul, aucun appel réseau', async () => {
    const fetchFn = respond(cloudflare);
    expect(await loadIceServers(null, fetchFn)).toEqual({ servers: ICE_SERVERS, relay: false });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('ajoute le relais TURN reçu aux serveurs STUN, sans les adresses en port 53', async () => {
    const fetchFn = respond(cloudflare);
    const { servers, relay } = await loadIceServers(config, fetchFn);
    expect(relay).toBe(true);
    expect(servers.slice(0, ICE_SERVERS.length)).toEqual(ICE_SERVERS);
    const turn = servers[servers.length - 1];
    expect(turn).toEqual({ urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'utilisateur-temporaire', credential: 'mot-de-passe-temporaire' });
    expect(JSON.stringify(servers)).not.toContain(':53');
  });

  it('appelle la fonction avec la seule clé publique (en-tête apikey, pas de jeton d’utilisateur)', async () => {
    const fetchFn = respond(cloudflare);
    await loadIceServers(config, fetchFn);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://exemple.supabase.co/functions/v1/turn-credentials');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ apikey: config.key, 'content-type': 'application/json' });
  });

  it('fonction absente, en erreur, lente ou qui répond n’importe quoi : repli sur STUN seul, sans exception', async () => {
    const stun = { servers: ICE_SERVERS, relay: false };
    expect(await loadIceServers(config, respond({ error: 'not-configured' }, false))).toEqual(stun);
    expect(await loadIceServers(config, respond('<html>404</html>'))).toEqual(stun);
    expect(await loadIceServers(config, respond({ iceServers: 'non' }))).toEqual(stun);
    expect(await loadIceServers(config, respond({ iceServers: [{ urls: 'stun:stun.exemple.org:3478' }] }))).toEqual(stun); // pas de relais dans la réponse
    expect(await loadIceServers(config, respond('x'.repeat(30_000)))).toEqual(stun);
    expect(await loadIceServers(config, vi.fn(async () => Promise.reject(new Error('réseau coupé'))))).toEqual(stun);
    expect(await loadIceServers(config, undefined)).toEqual(stun);
    vi.useFakeTimers();
    const never = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abandonné')))));
    const pending = loadIceServers(config, never as unknown as typeof fetch);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toEqual(stun);
  });

  it('réutilise les identifiants quelques minutes, puis en redemande', async () => {
    const fetchFn = respond(cloudflare);
    let now = 1_000_000;
    await loadIceServers(config, fetchFn, () => now);
    now += TURN_CACHE_MS - 1;
    expect((await loadIceServers(config, fetchFn, () => now)).relay).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    now += 2;
    await loadIceServers(config, fetchFn, () => now);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('ne garde que des adresses stun:, turn: ou turns: ordinaires, et un relais seulement avec ses identifiants', () => {
    expect(sanitizeIceServers(null)).toEqual([]);
    expect(sanitizeIceServers([{ urls: 'javascript:alert(1)' }, { urls: ['http://exemple.org', 'turn:<script>'] }, 42, null, { urls: 'turn:relais.exemple.org:3478' }, { urls: 'turn:relais.exemple.org:3478', username: 'u', credential: '' }, { urls: 'turn:relais.exemple.org:3478', username: 'u'.repeat(600), credential: 'c' }])).toEqual([]);
    expect(sanitizeIceServers([{ urls: 'stun:stun.exemple.org:3478', username: 'ignoré', credential: 'ignoré' }])).toEqual([{ urls: ['stun:stun.exemple.org:3478'] }]);
    expect(sanitizeIceServers(Array.from({ length: 50 }, () => ({ urls: 'stun:stun.exemple.org:3478' })))).toHaveLength(6);
  });
});

describe('configuration des parties en ligne', () => {
  it('adresse et clé publique présentes : Supabase ; sinon mode essai local', () => {
    expect(readOnlineConfig({ VITE_SUPABASE_URL: ' https://abc.supabase.co/ ', VITE_SUPABASE_ANON_KEY: ' sb_publishable_x ' })).toEqual({ url: 'https://abc.supabase.co', key: 'sb_publishable_x' });
    expect(readOnlineConfig({})).toBeNull();
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co' })).toBeNull();
    expect(readOnlineConfig({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: 'cle' })).toBeNull();
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'pas une adresse', VITE_SUPABASE_ANON_KEY: 'cle' })).toBeNull();
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'http://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'cle' })).toBeNull(); // jamais en clair
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_ANON_KEY: 'cle' })).toEqual({ url: 'http://localhost:54321', key: 'cle' });
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 42, VITE_SUPABASE_ANON_KEY: {} })).toBeNull();
  });

  it('refuse une clé secrète : elle n’a rien à faire dans une page', () => {
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_secret_abcdef' })).toBeNull();
    expect(readOnlineConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'deux mots' })).toBeNull();
  });
});
