/**
 * Accès de l'interface aux parties en ligne : le point de rencontre (créé à la première demande), la
 * fabrique de liens WebRTC (qui demande d'abord les serveurs ICE, relais TURN compris) et les réglages
 * de la prochaine partie publiée.
 */

import { resolveMode } from '../engine/modes';
import { SEAT_CHOICES } from '../game/lobby';
import { loadIceServers } from '../net/ice';
import { createBackend, isLocalTrial, type LobbyBackend } from '../net/lobby';
import { watchLobby, type HostSetup, type LobbyWatch, type OnlineDeps } from '../net/online';
import { PeerLink } from '../net/peer';
import { activeSet, gameModeSetting, spellConfig } from './library';
import { store, turnLimit } from './storage';

const KEY_SEATS = 'bb.online.seats';
const KEY_PUBLIC = 'bb.online.public';

/** Nombre de joueurs choisi la dernière fois (2 par défaut). */
export function seatsSetting(): number {
  const n = Number(store.getItem(KEY_SEATS));
  return SEAT_CHOICES.includes(n) ? n : 2;
}
export const saveSeats = (n: number): void => store.setItem(KEY_SEATS, String(n));

/** Partie publique (par défaut) ou privée, comme la dernière fois. */
export const publicSetting = (): boolean => store.getItem(KEY_PUBLIC) !== 'no';
export const savePublic = (pub: boolean): void => store.setItem(KEY_PUBLIC, pub ? 'yes' : 'no');

/** Réglages de la partie qui serait publiée maintenant : ceux des Réglages (jeu, mode, sorts, chrono). */
export function hostSetupFromSettings(name: string, gameName: string, seats: number, pub: boolean, auto = false): HostSetup {
  return { name, gameName, seats, pub, auto, set: activeSet(), cfg: spellConfig(), limit: turnLimit(), mode: resolveMode(gameModeSetting(), 'online', seats) };
}

export class OnlineCtl {
  /** Mode essai local : pas de clés, seuls les onglets de ce navigateur se voient. */
  readonly local = isLocalTrial();
  private backend: LobbyBackend | null | undefined;

  private getBackend(): LobbyBackend | null {
    if (this.backend === undefined) {
      try {
        this.backend = createBackend();
      } catch {
        this.backend = null; // navigateur sans BroadcastChannel, stockage bloqué… : pas de parties en ligne
      }
    }
    return this.backend;
  }

  /** De quoi publier, rejoindre et chercher ; null si les parties en ligne sont impossibles sur ce navigateur. */
  deps(): OnlineDeps | null {
    const backend = this.getBackend();
    if (!backend || typeof RTCPeerConnection === 'undefined') return null;
    return {
      backend,
      makeLink: async () => new PeerLink((await loadIceServers()).servers),
    };
  }

  /** Annuaire en direct ; null si indisponible. */
  watch(onChange: () => void): LobbyWatch | null {
    const backend = this.getBackend();
    return backend ? watchLobby(backend, onChange) : null;
  }
}

/** Bandeau discret du mode essai local. */
export const LOCAL_TRIAL_TEXT = 'Mode essai local : seuls les onglets de ce navigateur se voient.';
