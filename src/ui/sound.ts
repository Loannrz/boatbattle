/**
 * Sons courts synthétisés avec WebAudio : aucun fichier audio.
 * Désactivés par défaut (option « Sons »). Le contexte audio n'est créé qu'après un geste du joueur
 * (toucher, touche du clavier, ou interrupteur des Réglages) : avant, `playSound` ne fait rien.
 */

import { fx } from './fx';
import type { TurnFxEvent } from './fxParticles';

export type SoundKind = 'shot' | 'hit' | 'sunk' | 'win';

export interface Note {
  /** Fréquence de départ (Hz). */
  freq: number;
  /** Fréquence d'arrivée (Hz) : glissando. Absent : note fixe. */
  to?: number;
  /** Début et durée, en secondes depuis le lancement du son. */
  at: number;
  dur: number;
  wave: 'sine' | 'triangle' | 'square' | 'sawtooth';
  /** Volume de crête (0 à 1, garde-le bas). */
  gain: number;
}

const SOUNDS: Record<SoundKind, readonly Note[]> = {
  // tir : « pew » descendant
  shot: [{ freq: 880, to: 220, at: 0, dur: 0.16, wave: 'triangle', gain: 0.12 }],
  // touche : deux tics courts
  hit: [
    { freq: 520, at: 0, dur: 0.07, wave: 'square', gain: 0.07 },
    { freq: 700, at: 0.08, dur: 0.09, wave: 'square', gain: 0.07 },
  ],
  // pièce coulée : chute grave puis éclaboussure
  sunk: [
    { freq: 330, to: 90, at: 0, dur: 0.38, wave: 'sawtooth', gain: 0.1 },
    { freq: 180, to: 60, at: 0.12, dur: 0.3, wave: 'sine', gain: 0.14 },
  ],
  // victoire : petite fanfare montante
  win: [
    { freq: 523.25, at: 0, dur: 0.14, wave: 'triangle', gain: 0.12 },
    { freq: 659.25, at: 0.14, dur: 0.14, wave: 'triangle', gain: 0.12 },
    { freq: 783.99, at: 0.28, dur: 0.14, wave: 'triangle', gain: 0.12 },
    { freq: 1046.5, at: 0.42, dur: 0.4, wave: 'triangle', gain: 0.14 },
  ],
};

/** Notes d'un son (copie : l'appelant ne peut pas abîmer la table). */
export function notesFor(kind: SoundKind): Note[] {
  return SOUNDS[kind].map((n) => ({ ...n }));
}

/** Durée totale d'un son, en secondes. */
export function soundDuration(kind: SoundKind): number {
  return SOUNDS[kind].reduce((m, n) => Math.max(m, n.at + n.dur), 0);
}

/**
 * Son d'une série d'événements de tour : un seul son, le plus parlant (coulée > touche > tir).
 * `impact` n'a pas de son (c'est la secousse). Aucun événement parlant : `null`.
 */
export function soundForEvents(events: readonly TurnFxEvent[]): SoundKind | null {
  if (events.includes('sunk')) return 'sunk';
  if (events.includes('hit')) return 'hit';
  if (events.includes('shot')) return 'shot';
  return null;
}

// ---------- WebAudio ----------

let ctx: AudioContext | null = null;

type AudioCtor = typeof AudioContext;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Crée (ou réveille) le contexte audio. À appeler depuis un geste du joueur. Sans effet si l'option « Sons » est éteinte. */
export function unlockAudio(): boolean {
  if (!fx('sounds')) return false;
  try {
    if (!ctx) {
      const C = audioCtor();
      if (!C) return false;
      ctx = new C();
    }
    if (ctx.state !== 'running') void Promise.resolve(ctx.resume()).catch(() => undefined); // suspendu (ou « interrupted » sur iOS) : on retente à chaque geste
    return true;
  } catch {
    ctx = null;
    return false;
  }
}

/** Gestes qui comptent comme activation sur iOS et Android (un `pointerdown` au doigt n'en est pas un). */
const UNLOCK_EVENTS = ['pointerup', 'touchend', 'click', 'keydown'] as const;

/**
 * Écoute les gestes du joueur pour préparer le son (si l'option est allumée à ce moment-là). À chaque geste,
 * tant que le contexte n'est pas `running`, on retente `resume()` ; les écouteurs partent une fois `running`.
 * Aucun contexte n'est créé hors geste.
 */
export function armAudioUnlock(): void {
  if (typeof document === 'undefined') return;
  const on = () => {
    unlockAudio();
    if (ctx && ctx.state === 'running') for (const ev of UNLOCK_EVENTS) document.removeEventListener(ev, on);
  };
  for (const ev of UNLOCK_EVENTS) document.addEventListener(ev, on, { passive: true });
}

/** Joue un son si l'option est allumée et si le contexte audio existe déjà (donc après un geste). */
export function playSound(kind: SoundKind): void {
  if (!fx('sounds') || !ctx) return;
  try {
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.01;
    for (const n of SOUNDS[kind]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = n.wave;
      osc.frequency.setValueAtTime(n.freq, t0 + n.at);
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, t0 + n.at + n.dur);
      g.gain.setValueAtTime(0.0001, t0 + n.at);
      g.gain.exponentialRampToValueAtTime(n.gain, t0 + n.at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
      osc.connect(g).connect(ctx.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.dur + 0.02);
    }
  } catch {
    /* son non joué : tant pis */
  }
}
