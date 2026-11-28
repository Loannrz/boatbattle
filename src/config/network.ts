/**
 * Réglages réseau (WebRTC).
 *
 * Serveurs STUN publics et gratuits : ils servent uniquement à découvrir l'adresse publique de chaque
 * téléphone (aucune donnée de jeu n'y transite). Ils suffisent quand les deux réseaux laissent passer une
 * liaison directe.
 *
 * Relais TURN (4G / box, réseaux d'entreprise) : il n'est PAS configuré ici, car un relais demande un
 * secret, et rien de secret ne doit se trouver dans l'appli. Les identifiants du relais sont temporaires
 * et fabriqués à la demande par l'Edge Function `turn-credentials` (voir net/ice.ts et
 * supabase/functions/turn-credentials/). Sans elle, on retombe sur les serveurs STUN ci-dessous.
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/** Intervalle des messages de vie, et délai sans nouvelles avant de déclarer la connexion perdue (ms). */
export const HEARTBEAT_MS = 3000;
export const HEARTBEAT_TIMEOUT_MS = 12000;

/** Délai de réponse de l'Edge Function TURN avant de se rabattre sur STUN seul (ms). */
export const TURN_FETCH_TIMEOUT_MS = 4000;
/** Durée pendant laquelle des identifiants TURN déjà reçus sont réutilisés pour une nouvelle connexion (ms). */
export const TURN_CACHE_MS = 5 * 60_000;
