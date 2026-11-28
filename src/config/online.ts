/**
 * Réglages des parties en ligne : adresse et clé PUBLIQUE du point de rencontre (Supabase).
 *
 * Les deux valeurs viennent de l'environnement de build (`.env.local` en local, variables du dépôt sur
 * GitHub Actions) : VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY. La clé est la clé publique du projet
 * (« publishable key », ou l'ancienne clé « anon ») : elle est faite pour être dans la page. Aucun secret
 * ne doit jamais arriver ici : tout ce qui commence par VITE_ est copié dans le fichier servi à tout le monde.
 * Sans ces valeurs, l'appli passe en mode essai local (les onglets d'un même navigateur se voient).
 */

export interface OnlineConfig {
  url: string;
  key: string;
}

/** Lit et vérifie une configuration ; null si elle est absente ou inutilisable. */
export function readOnlineConfig(env: { VITE_SUPABASE_URL?: unknown; VITE_SUPABASE_ANON_KEY?: unknown }): OnlineConfig | null {
  const rawUrl = typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL.trim() : '';
  const key = typeof env.VITE_SUPABASE_ANON_KEY === 'string' ? env.VITE_SUPABASE_ANON_KEY.trim() : '';
  if (!rawUrl || !key || key.length > 2000 || /\s/.test(key)) return null;
  // Une clé secrète n'a rien à faire dans une page : on refuse de s'en servir (et Supabase la refuserait aussi).
  if (key.startsWith('sb_secret_')) return null;
  try {
    const u = new URL(rawUrl);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return { url: u.origin, key };
  } catch {
    return null;
  }
}

/** Configuration du build en cours (null = mode essai local). */
export const ONLINE_CONFIG: OnlineConfig | null = readOnlineConfig(import.meta.env ?? {});

/** Nom de l'Edge Function qui fabrique les identifiants TURN temporaires (voir supabase/functions/). */
export const TURN_FUNCTION = 'turn-credentials';
