/**
 * Edge Function Supabase « turn-credentials » : fabrique des identifiants TURN TEMPORAIRES pour l'appli.
 *
 * Pourquoi une fonction : un relais TURN (pour jouer entre deux réseaux fermés, 4G et box par exemple)
 * demande un secret. Ce secret ne doit jamais être dans l'appli, qui est publique. Il reste ici, dans les
 * secrets du projet Supabase ; l'appli ne reçoit que des identifiants à durée limitée.
 *
 * Fournisseur : Cloudflare Realtime TURN (secrets CLOUDFLARE_TURN_KEY_ID et CLOUDFLARE_TURN_API_TOKEN),
 * sinon Metered (METERED_DOMAIN et METERED_API_KEY). Sans secret, la fonction répond 503 et l'appli
 * continue avec STUN seul.
 *
 * Secrets et réglages (Supabase : Edge Functions > Secrets, ou `supabase secrets set NOM=valeur`) :
 *   CLOUDFLARE_TURN_KEY_ID      identifiant de la clé TURN Cloudflare (« TURN Token ID »)
 *   CLOUDFLARE_TURN_API_TOKEN   jeton d'API de cette clé (montré une seule fois à sa création)
 *   METERED_DOMAIN              (repli) domaine de l'appli Metered, par exemple monappli.metered.live
 *   METERED_API_KEY             (repli) clé d'API d'un identifiant TURN Metered
 *   ALLOWED_ORIGINS             origines autorisées, séparées par des virgules, par exemple
 *                               https://pseudo.github.io,http://localhost:5180 ; vide = toutes
 *   TURN_TTL_SECONDS            durée de vie des identifiants (défaut 14400 = 4 h ; 10 min à 48 h)
 *
 * Cette fonction est publique (vérification JWT désactivée, voir supabase/config.toml) : l'appli n'a pas
 * de compte utilisateur. Elle se protège donc elle-même, au mieux : origine de la page, méthode, et un
 * nombre limité de demandes par adresse. Ce n'est pas une barrière absolue (une origine se falsifie hors
 * d'un navigateur) : la vraie limite est la durée de vie des identifiants et le quota du fournisseur.
 */

const env = (name: string): string => (Deno.env.get(name) ?? '').trim();

const ALLOWED_ORIGINS = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
const TTL = Math.min(172_800, Math.max(600, Math.floor(Number(env('TURN_TTL_SECONDS')) || 14_400)));

/** Demandes par adresse et par minute (au mieux : la mémoire d'une fonction ne dure pas). */
const RATE_MAX = 20;
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; reset: number }>();

function rateLimited(ip: string, now: number): boolean {
  if (hits.size > 5000) hits.clear();
  const h = hits.get(ip);
  if (!h || h.reset <= now) {
    hits.set(ip, { count: 1, reset: now + RATE_WINDOW_MS });
    return false;
  }
  h.count++;
  return h.count > RATE_MAX;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allow = ALLOWED_ORIGINS.length === 0 ? '*' : origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
}

interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Ne garde que des adresses stun:/turn:/turns: ordinaires ; le port 53 est bloqué par les navigateurs. */
function clean(raw: unknown): IceServer[] {
  if (!Array.isArray(raw)) return [];
  const out: IceServer[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const list = Array.isArray(r.urls) ? r.urls : [r.urls];
    const urls = list.filter((u): u is string => typeof u === 'string' && /^(stun|turn|turns):[A-Za-z0-9.\-[\]:]+(\?transport=(udp|tcp))?$/.test(u) && !/:53(\?|$)/.test(u));
    if (urls.length === 0) continue;
    const server: IceServer = { urls };
    if (typeof r.username === 'string' && typeof r.credential === 'string') {
      server.username = r.username;
      server.credential = r.credential;
    }
    out.push(server);
  }
  return out;
}

async function fromCloudflare(keyId: string, token: string): Promise<IceServer[]> {
  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TTL }),
  });
  if (!res.ok) throw new Error(`cloudflare ${res.status}`);
  const body = (await res.json()) as { iceServers?: unknown };
  return clean(body.iceServers);
}

async function fromMetered(domain: string, apiKey: string): Promise<IceServer[]> {
  if (!/^[a-z0-9.-]+$/i.test(domain)) throw new Error('metered domain');
  const res = await fetch(`https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`);
  if (!res.ok) throw new Error(`metered ${res.status}`);
  return clean(await res.json());
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get('origin')?.replace(/\/$/, '') ?? null;
  const headers = corsHeaders(origin);
  const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (ALLOWED_ORIGINS.length > 0 && (!origin || !ALLOWED_ORIGINS.includes(origin))) return json({ error: 'origin' }, 403);

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'inconnue';
  if (rateLimited(ip, Date.now())) return json({ error: 'rate' }, 429);

  const cfId = env('CLOUDFLARE_TURN_KEY_ID');
  const cfToken = env('CLOUDFLARE_TURN_API_TOKEN');
  const meteredDomain = env('METERED_DOMAIN');
  const meteredKey = env('METERED_API_KEY');
  try {
    let iceServers: IceServer[];
    if (cfId && cfToken) iceServers = await fromCloudflare(cfId, cfToken);
    else if (meteredDomain && meteredKey) iceServers = await fromMetered(meteredDomain, meteredKey);
    else return json({ error: 'not-configured' }, 503);
    const relays = iceServers.filter((s) => s.username && s.urls.some((u) => u.startsWith('turn')));
    if (relays.length === 0) return json({ error: 'no-relay' }, 502);
    return json({ iceServers: relays, ttl: TTL }, 200);
  } catch (err) {
    // Jamais de secret dans les journaux : seulement le fournisseur et le code de réponse.
    console.error('turn-credentials:', err instanceof Error ? err.message : 'erreur');
    return json({ error: 'provider' }, 502);
  }
});
