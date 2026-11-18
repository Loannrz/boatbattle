/**
 * Affichage du chrono de tour : pastille dans le bandeau de tour fixe et note « a pris trop de temps ».
 * La pastille se met à jour toute seule (sans refaire l'écran) et s'arrête quand elle quitte la page.
 */

import type { PlayerSession } from '../game/session';
import { CLOCK_WARN_SECONDS, formatClock } from '../game/turnClock';
import { buzz, h } from './dom';

/** Compte à rebours du joueur actif (le mien ou celui d'un autre), ou null s'il n'y a pas de chrono. */
export function clockBadge(session: PlayerSession): HTMLElement | null {
  if (!session.clockInfo) return null;
  const el = h('span', { class: 'turn-clock', role: 'timer' });
  let lastSecs = -1;
  const update = () => {
    const info = session.clockInfo;
    if (!info) {
      el.textContent = '';
      el.className = 'turn-clock';
      return;
    }
    const secs = Math.ceil(info.ms / 1000);
    const urgent = secs <= CLOCK_WARN_SECONDS;
    el.textContent = info.paused ? `${formatClock(secs)} · en pause` : formatClock(secs);
    el.className = `turn-clock${urgent ? ' urgent' : ''}${info.paused ? ' paused' : ''}${info.player === session.state.me ? ' mine' : ''}`;
    el.setAttribute('aria-label', `Temps restant : ${formatClock(secs)}${info.paused ? ', en pause' : ''}`);
    // Vibration courte pour le joueur actif : au passage des 10 dernières secondes puis chaque seconde des 5 dernières.
    if (info.player === session.state.me && !info.paused && secs !== lastSecs && secs > 0 && (secs === CLOCK_WARN_SECONDS || secs <= 5)) buzz(40);
    lastSecs = secs;
  };
  update();
  const timer = setInterval(() => {
    if (!el.isConnected) clearInterval(timer);
    else update();
  }, 250);
  return el;
}

/** « {Nom} a pris trop de temps » (ou « passe son tour (mode test) ») si le dernier tour de la partie a été passé faute de temps. */
export function timeoutNote(session: PlayerSession): HTMLElement | null {
  const last = session.state.log[session.state.log.length - 1];
  if (!last || last.action.kind !== 'pass' || session.phase !== 'playing') return null;
  return h('div', { class: 'activity act-timeout', role: 'status' }, session.state.sandbox ? `${session.nameOf(last.by)} passe son tour (mode test)` : `${session.nameOf(last.by)} a pris trop de temps`);
}
