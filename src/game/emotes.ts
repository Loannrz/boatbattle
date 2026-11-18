/**
 * Réactions émojis : liste autorisée et limite de débit.
 *
 * Le message `emote` ne porte jamais de texte : seulement l'INDEX dans EMOTES. Il est éphémère
 * (hors journal, jamais sauvegardé, jamais rejoué à la reconnexion). Un téléphone qui ne connaît
 * pas ce message l'ignore (parseMessage renvoie null). Les émojis n'ont pas demandé de changement de
 * version, et un téléphone d'une autre version est de toute façon refusé par l'empreinte.
 */

export const EMOTES: readonly string[] = ['😂', '😱', '🔥', '🎯', '💥', '👏', '😎', '🤔', '😭', '😡', '🙏', '👀', '💀', '🚀', '🧊', '🌪️', '🛡️', '👻', '🎉', '🤝'];

/** Index valide dans la liste autorisée. */
export const isEmoteId = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < EMOTES.length;

/** À l'envoi : 1 émoji par seconde. */
export const EMOTE_SEND_MS = 1000;
/** À la réception et au relais : un peu moins, pour tolérer la gigue du réseau (deux envois à 1 s d'écart peuvent arriver à 0,9 s). */
export const EMOTE_RECV_MS = 900;

/** Un émoji au plus par délai et par joueur. */
export class EmoteLimiter {
  private last = new Map<number, number>();
  constructor(private gapMs: number) {}

  /** Vrai (et enregistre l'instant) si ce joueur peut envoyer maintenant. */
  allow(player: number, now: number = Date.now()): boolean {
    const prev = this.last.get(player);
    if (prev !== undefined && now >= prev && now - prev < this.gapMs) return false;
    this.last.set(player, now);
    return true;
  }
}
