/**
 * Messages de connexion WebRTC échangés par le point de rencontre (offre, réponse, candidats ICE), et leur
 * validation. Module pur.
 *
 *  Invité                                   Hôte
 *  offer { id, from, fp, sdp, re } ───────►  place libre ? version ? (l'hôte décide)
 *                         ◄───────────────  answer { id, sdp }   ou   no { id, why }
 *  ice { id, by: 'g', c: […] }  ◄────────►  ice { id, by: 'h', c: […] }
 *  ask { id } ────────────────────────────►  ad { id, ad }   (fiche d'une partie privée, avant de rejoindre)
 *  … puis le canal de données s'ouvre et le jeu ne passe plus par ici.
 *
 * Tout le monde peut écrire sur un canal du point de rencontre : chaque message est NON FIABLE. On vérifie
 * les types, les tailles et les bornes ; `id` (tiré par l'invité) relie les messages d'une même tentative.
 * Rien de ce qui est lu ici n'est affiché tel quel : une offre ou un candidat ne va qu'au navigateur
 * (setRemoteDescription, addIceCandidate), jamais dans la page.
 */

import { MAX_AD_JSON, isPeerId } from '../game/lobby';

/** Pourquoi l'hôte refuse une arrivée. */
export const NO_REASONS = ['full', 'launched', 'version', 'banned', 'busy', 'gone'] as const;
export type NoReason = (typeof NO_REASONS)[number];

/** Un candidat ICE (adresse réseau proposée), tel que le navigateur le donne. */
export interface IceWire {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
}

export type SignalMessage =
  /** `re` : reprise d'une place déjà attribuée (sur le canal secret de la place). */
  | { t: 'offer'; id: string; from: string; fp: string; sdp: string; re: boolean }
  | { t: 'answer'; id: string; sdp: string }
  | { t: 'no'; id: string; why: NoReason }
  /** Partie privée : l'invité demande la fiche avant de rejoindre ; l'hôte répond par son annonce (relue par parseAd). */
  | { t: 'ask'; id: string }
  | { t: 'ad'; id: string; ad: string }
  /** `by` : 'g' = envoyé par l'invité, 'h' = par l'hôte (chacun ignore ses propres échos et ceux du mauvais sens). */
  | { t: 'ice'; id: string; by: 'g' | 'h'; c: IceWire[] };

export const MAX_SDP = 12_000;
export const MAX_CANDIDATE = 600;
/** Candidats par message, et par tentative de connexion (au-delà : ignorés). */
export const MAX_ICE_BATCH = 12;
export const MAX_ICE_TOTAL = 60;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Description de session plausible : texte SDP imprimable, de taille bornée. */
export function isSdp(x: unknown): x is string {
  // eslint-disable-next-line no-control-regex
  return typeof x === 'string' && x.length >= 20 && x.length <= MAX_SDP && x.startsWith('v=0') && !/[^\x20-\x7e\r\n]/.test(x);
}

export function parseIce(x: unknown): IceWire | null {
  if (!isObj(x)) return null;
  const { candidate, sdpMid, sdpMLineIndex } = x;
  // eslint-disable-next-line no-control-regex
  if (typeof candidate !== 'string' || candidate.length < 10 || candidate.length > MAX_CANDIDATE || !/^(a=)?candidate:/.test(candidate) || /[^\x20-\x7e]/.test(candidate)) return null;
  if (!(sdpMid === null || sdpMid === undefined || (typeof sdpMid === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(sdpMid)))) return null;
  if (!(sdpMLineIndex === null || sdpMLineIndex === undefined || (Number.isInteger(sdpMLineIndex) && (sdpMLineIndex as number) >= 0 && (sdpMLineIndex as number) <= 16))) return null;
  return { candidate, sdpMid: (sdpMid as string | null | undefined) ?? null, sdpMLineIndex: (sdpMLineIndex as number | null | undefined) ?? null };
}

/** Lecture stricte d'un message de signalisation (objet déjà décodé) : null au moindre écart. */
export function parseSignal(raw: unknown): SignalMessage | null {
  if (!isObj(raw) || !isPeerId(raw.id)) return null;
  switch (raw.t) {
    case 'offer':
      if (!isPeerId(raw.from) || typeof raw.fp !== 'string' || !/^[0-9a-f]{16}$/.test(raw.fp) || !isSdp(raw.sdp) || typeof raw.re !== 'boolean') return null;
      return { t: 'offer', id: raw.id, from: raw.from, fp: raw.fp, sdp: raw.sdp, re: raw.re };
    case 'answer':
      return isSdp(raw.sdp) ? { t: 'answer', id: raw.id, sdp: raw.sdp } : null;
    case 'no':
      return typeof raw.why === 'string' && (NO_REASONS as readonly string[]).includes(raw.why) ? { t: 'no', id: raw.id, why: raw.why as NoReason } : null;
    case 'ask':
      return { t: 'ask', id: raw.id };
    case 'ad':
      return typeof raw.ad === 'string' && raw.ad.length <= MAX_AD_JSON ? { t: 'ad', id: raw.id, ad: raw.ad } : null;
    case 'ice': {
      if ((raw.by !== 'g' && raw.by !== 'h') || !Array.isArray(raw.c) || raw.c.length < 1 || raw.c.length > MAX_ICE_BATCH) return null;
      const c: IceWire[] = [];
      for (const item of raw.c) {
        const ice = parseIce(item);
        if (!ice) return null;
        c.push(ice);
      }
      return { t: 'ice', id: raw.id, by: raw.by, c };
    }
    default:
      return null;
  }
}

/** Texte montré à l'invité pour chaque refus. */
export function noReasonText(why: NoReason | 'timeout' | 'offline' | 'absent' | 'error' | 'kicked' | 'rejected'): string {
  switch (why) {
    case 'full':
      return 'Cette partie est complète.';
    case 'launched':
      return 'Cette partie a déjà commencé.';
    case 'version':
      return 'Cette partie utilise une autre version de l’appli. Recharge l’appli sur les deux téléphones.';
    case 'banned':
      return 'L’hôte t’a retiré de cette partie.';
    case 'busy':
      return 'L’hôte est très sollicité. Réessaie dans un instant.';
    case 'gone':
      return 'Cette partie n’existe plus.';
    case 'absent':
      return 'Partie introuvable : le code est faux, ou son créateur est parti.';
    case 'timeout':
      return 'La connexion n’a pas abouti. Les deux réseaux bloquent peut-être la liaison directe.';
    case 'offline':
      return 'Le point de rencontre est injoignable. Vérifie ta connexion.';
    case 'kicked':
      return 'L’hôte t’a retiré de la partie.';
    case 'rejected':
      return 'L’hôte a refusé la connexion.';
    default:
      return 'La connexion a échoué.';
  }
}
