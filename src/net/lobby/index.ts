/**
 * Choix automatique du point de rencontre : Supabase si l'adresse et la clé publique sont configurées,
 * sinon le mode essai local (onglets du même navigateur).
 */

import { ONLINE_CONFIG, type OnlineConfig } from '../../config/online';
import type { LobbyBackend } from './backend';
import { LocalBackend } from './localBackend';
import { SupabaseBackend } from './supabaseBackend';

export type { BackendStatus, LobbyBackend, LobbySnapshot, SignalChannel } from './backend';

export function createBackend(config: OnlineConfig | null = ONLINE_CONFIG): LobbyBackend | null {
  if (config) return new SupabaseBackend(config);
  return LocalBackend.available() ? new LocalBackend() : null;
}

/** Sans configuration : seuls les onglets de ce navigateur se voient. */
export const isLocalTrial = (config: OnlineConfig | null = ONLINE_CONFIG): boolean => config === null;
