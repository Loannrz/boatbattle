/**
 * Effets déclenchés par la partie : sons, secousse de l'écran, confettis de victoire.
 * Purement décoratif : aucune erreur ne doit remonter jusqu'au rendu de la partie.
 */

import { fx } from './fx';
import { CONFETTI_DEFAULT, TurnWatcher, confettiPieces, confettiSpan, seedOf, turnEvents, type TurnLike } from './fxParticles';
import { playSound, soundForEvents } from './sound';
import { buzz, h } from './dom';

/** Ce qu'il faut savoir d'une session (structure minimale). */
export interface FxSession {
  state: { me: number; gameId: string; log: readonly TurnLike[] };
}

const watchers = new WeakMap<object, TurnWatcher>();
const wonGames = new Set<string>();

export const SHAKE_MS = 380;

/** Secousse courte de l'écran de jeu (classe posée sur l'écran affiché, retirée à la fin). */
export function shakeScreen(): void {
  if (!fx('screen-shake') || typeof document === 'undefined') return;
  requestAnimationFrame(() => {
    const el = document.querySelector('#app > .screen');
    if (!el) return;
    el.classList.remove('fx-shake');
    void (el as HTMLElement).offsetWidth; // relance l'animation
    el.classList.add('fx-shake');
    setTimeout(() => el.classList.remove('fx-shake'), SHAKE_MS + 40);
  });
}

/** Pluie de confettis par-dessus l'écran (légère : quelques dizaines de pastilles, transform et opacity). */
export function launchConfetti(seed: string): void {
  if (!fx('confetti') || typeof document === 'undefined') return;
  const pieces = confettiPieces(CONFETTI_DEFAULT, seedOf(seed));
  const layer = h(
    'div',
    { class: 'fx-confetti', 'aria-hidden': 'true' },
    ...pieces.map((p) =>
      h('i', {
        class: `fx-confetti-bit${p.round ? ' round' : ''}`,
        style: {
          left: `${p.x}%`,
          width: `${p.size}px`,
          height: `${Math.round(p.size * 0.6)}px`,
          background: `var(--${p.color})`,
          '--drift': `${p.drift}vw`,
          '--spin': `${p.spin}deg`,
          animationDelay: `${p.delay}ms`,
          animationDuration: `${p.duration}ms`,
        },
      }),
    ),
  );
  document.body.append(layer);
  setTimeout(() => layer.remove(), confettiSpan(pieces) + 200);
}

/** À appeler à chaque affichage de la partie : joue ce qui vient d'arriver dans le journal (rien au premier appel). */
export function playTurnFx(session: FxSession): void {
  try {
    let w = watchers.get(session);
    if (!w) watchers.set(session, (w = new TurnWatcher()));
    const events = turnEvents(w.take(session.state.log), session.state.me);
    const kind = soundForEvents(events);
    if (kind) playSound(kind);
    if (events.includes('impact')) {
      shakeScreen();
      buzz(40);
    }
  } catch {
    /* décoratif */
  }
}

/** Écran de fin : le dernier tour (son, secousse), puis la victoire (son et confettis), une seule fois par partie. */
export function playOverFx(session: FxSession, won: boolean): void {
  const seenLive = watchers.has(session); // sinon : partie finie rouverte (rechargement), on ne rejoue pas la fête
  playTurnFx(session);
  try {
    const id = session.state.gameId;
    if (!won || !seenLive || wonGames.has(id)) return;
    wonGames.add(id);
    playSound('win');
    launchConfetti(id);
  } catch {
    /* décoratif */
  }
}
