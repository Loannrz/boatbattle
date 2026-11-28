/**
 * Connexion pair à pair WebRTC. Les messages de connexion (offre, réponse, candidats ICE) sont portés par
 * le point de rencontre (voir net/online.ts et net/signal.ts) ; ce fichier ne connaît que le navigateur.
 *
 *  Invité                              Hôte
 *  createOffer() ──── offre ────────►  acceptOffer(offre)
 *  acceptAnswer(réponse) ◄── réponse ──┘
 *  onCandidate ◄──── candidats ──────► addCandidates()      (« trickle ICE » : au fil de l'eau)
 *  … canal de données ouvert des deux côtés.
 *
 * Le canal de données est « négocié » (id 0) : pas d'échange supplémentaire pour l'ouvrir. Un message de
 * vie (ping) détecte les coupures.
 */

import { HEARTBEAT_MS, HEARTBEAT_TIMEOUT_MS } from '../config/network';
import type { RawLink } from './hub';
import type { IceWire } from './signal';

export type LinkState = 'new' | 'connecting' | 'open' | 'closed' | 'failed';

/** Ce que la couche de rencontre attend d'un lien : un lien brut, plus de quoi le négocier. */
export interface RtcLink extends RawLink {
  createOffer(): Promise<string>;
  acceptOffer(sdp: string): Promise<string>;
  acceptAnswer(sdp: string): Promise<void>;
  /** Candidats reçus de l'autre côté (gardés en attente tant que sa description n'est pas posée). */
  addCandidates(list: IceWire[]): void;
  /** Un candidat local vient d'être trouvé : à envoyer à l'autre côté. */
  onCandidate: ((c: IceWire) => void) | null;
  /** Le lien est fermé ou a échoué (avant ou après son ouverture). */
  onDead: (() => void) | null;
}

/** Fabrique un lien (après avoir demandé les serveurs ICE, relais TURN compris). */
export type LinkFactory = () => Promise<RtcLink>;

/** Un lien brut entre deux appareils (voir net/hub.ts pour l'étoile hôte / invités). */
export class PeerLink implements RtcLink {
  private pc: RTCPeerConnection;
  private dc: RTCDataChannel;
  private heartbeat: number | undefined;
  private lastSeen = 0;
  private remoteSet = false;
  private queued: IceWire[] = [];
  state: LinkState = 'new';
  onMessage: ((text: string) => void) | null = null;
  onStatus: ((connected: boolean) => void) | null = null;
  onCandidate: ((c: IceWire) => void) | null = null;
  onDead: (() => void) | null = null;

  constructor(iceServers: RTCIceServer[]) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.dc = this.pc.createDataChannel('boatbattle', { negotiated: true, id: 0, ordered: true });
    this.dc.onopen = () => this.setState('open');
    this.dc.onclose = () => this.setState('closed');
    this.dc.onmessage = (ev) => {
      this.lastSeen = Date.now();
      if (ev.data === '{"t":"ping"}') return; // message de vie
      if (typeof ev.data === 'string') this.onMessage?.(ev.data);
    };
    this.pc.onicecandidate = (e) => {
      const c = e.candidate;
      if (!c || !c.candidate) return; // fin de la collecte
      this.onCandidate?.({ candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex });
    };
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'failed') this.setState('failed');
      if (s === 'closed') this.setState('closed');
    };
  }

  get connected(): boolean {
    return this.state === 'open' && this.dc.readyState === 'open';
  }

  private setState(s: LinkState): void {
    if (this.state === s) return;
    const wasOpen = this.state === 'open';
    // Après une fermeture/échec, on ne revient pas en arrière.
    if ((this.state === 'closed' || this.state === 'failed') && s !== 'closed') return;
    const wasDead = this.state === 'closed' || this.state === 'failed';
    this.state = s;
    if (s === 'open') {
      this.lastSeen = Date.now();
      this.startHeartbeat();
      this.onStatus?.(true);
    } else if (wasOpen) {
      this.stopHeartbeat();
      this.onStatus?.(false);
    }
    if ((s === 'closed' || s === 'failed') && !wasDead) this.onDead?.();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = window.setInterval(() => {
      if (Date.now() - this.lastSeen > HEARTBEAT_TIMEOUT_MS) {
        this.close();
        return;
      }
      this.rawSend('{"t":"ping"}');
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== undefined) window.clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  /** Dernière erreur d'envoi (message trop gros, canal en cours de fermeture). */
  onSendError: ((err: unknown, size: number) => void) | null = null;

  private rawSend(s: string): boolean {
    if (this.dc.readyState !== 'open') return false;
    try {
      this.dc.send(s);
      return true;
    } catch (err) {
      this.onSendError?.(err, s.length);
      return false;
    }
  }

  sendRaw(text: string): boolean {
    return this.rawSend(text);
  }

  close(): void {
    this.stopHeartbeat();
    try {
      this.dc.close();
      this.pc.close();
    } catch {
      /* déjà fermé */
    }
    this.setState('closed');
  }

  private async setRemote(type: 'offer' | 'answer', sdp: string): Promise<void> {
    await this.pc.setRemoteDescription({ type, sdp });
    this.remoteSet = true;
    const waiting = this.queued;
    this.queued = [];
    this.addCandidates(waiting);
  }

  /** Invité : produit l'offre. Les candidats suivent par `onCandidate`. */
  async createOffer(): Promise<string> {
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.setState('connecting');
    return this.pc.localDescription?.sdp ?? offer.sdp ?? '';
  }

  /** Hôte : lit l'offre et produit la réponse. */
  async acceptOffer(sdp: string): Promise<string> {
    await this.setRemote('offer', sdp);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.setState('connecting');
    return this.pc.localDescription?.sdp ?? answer.sdp ?? '';
  }

  /** Invité : lit la réponse ; la connexion s'établit ensuite toute seule. */
  async acceptAnswer(sdp: string): Promise<void> {
    await this.setRemote('answer', sdp);
  }

  addCandidates(list: IceWire[]): void {
    if (this.state === 'closed' || this.state === 'failed') return;
    if (!this.remoteSet) {
      if (this.queued.length < 100) this.queued.push(...list);
      return;
    }
    // Un candidat illisible ou inutile est simplement ignoré par le navigateur.
    for (const c of list) void this.pc.addIceCandidate(c).catch(() => undefined);
  }
}
