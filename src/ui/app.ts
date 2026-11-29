/**
 * Contrôleur de l'application : navigation entre écrans, sauvegarde, modes de jeu, et parties en
 * ligne (publier, rejoindre, recherche aléatoire, reprise) ; la connexion reste en étoile : l'hôte
 * accueille jusqu'à 3 invités et relaie.
 */

import { edgeLabel, isInsuredMiss, sameEdge, type Edge } from '../engine';
import { driveBot } from '../game/bot';
import type { PlayerIndex } from '../game/protocol';
import { isReflected } from '../game/protocol';
import { COLORS } from '../config/pieces';
import { RULES } from '../config/rules';
import type { Activity } from '../game/protocol';
import { PlayerSession, freshState, newGameId, type Mode, type SessionEvent, type TurnEntry } from '../game/session';
import { createLocalPair } from '../game/transport';
import { Sandbox, robotCountOf, type RobotCount } from '../game/sandbox';
import { sandboxBanner } from './screens/sandbox';
import type { HubGuest } from '../net/hub';
import { HostGame, RandomSearch, Reconnector, createGuestSession, createHostSession, joinHost, type JoinFailure, type JoinHandle, type ReconnectState } from '../net/online';
import type { GameAd } from '../game/lobby';
import { defaultGameName, gameNameError, playerNameError } from '../game/moderation';
import { OnlineCtl, hostSetupFromSettings } from './onlineCtl';
import { buzz, confirmBox, h, modal, toast } from './dom';
import { clearEmotes, showEmote } from './emotes';
import { renderBrowse, renderCreate, renderOnlineLobby, renderSeek, type CreateForm } from './screens/online';
import { renderHandoff, renderOver, renderPlacement, renderPlaying, renderReview, renderWaiting } from './screens/game';
import { renderHome, rulesContent } from './screens/home';
import { renderSettings } from './screens/settings';
import { renderStyles } from './screens/styles';
import { renderTutorial } from './screens/tutorial';
import { renderPuzzle } from './screens/puzzle';
import { renderProfileScreen } from './screens/profile';
import { checkAchievementsSoon } from './achievementToast';
import { renderHistory } from './screens/history';
import { HistoryRecorder } from '../game/history';
import { activeSet, gameModeSetting, spellConfig } from './library';
import { resolveMode } from '../engine/modes';
import { handicapSentence } from './handicapView';
import { fx } from './fx';
import { showVersus, type VersusHandle } from './versus';
import { onlineCards, pairCards, peekPublicProfile, type VersusCard } from '../game/versus';
import { friendRecords } from '../game/playerStats';
import { syncCareer } from '../game/career';
import { describeSpell, frontShotText, ghostNote, reflectText, spellName } from './spellText';
import { emotesEnabled, store, turnLimit } from './storage';

export type Tab = 'shoot' | 'notes' | 'spells' | 'board' | 'test';
export type Tool = 'x' | 'o' | '?' | 'erase' | 'shapes';

export interface UiState {
  tab: Tab;
  selectedEdge: Edge | null;
  tool: Tool;
  selectedPiece: string | null;
  viewTurn: number | null;
  unseenIncoming: boolean;
  /** Une fenêtre de choix de sort est ouverte. */
  picking?: boolean;
  /** À 3 ou 4 joueurs : grille adverse agrandie (cible) dans Tirer et Carnet ; null = vue d'ensemble. */
  target: PlayerIndex | null;
  /** Onglet Tirer : « Coups plus anciens » ouvert (gardé d'un rendu à l'autre). */
  historyOpen?: boolean;
}

export interface GameCtx {
  kind: 'game';
  mode: Mode;
  sessions: Partial<Record<PlayerIndex, PlayerSession>>;
  viewer: PlayerIndex;
  handoff: PlayerIndex | null;
  handoffInfo: string | null;
  cleanup: (() => void)[];
  /** Mode test (bac à sable) : rien n'est sauvegardé ni enregistré. */
  sandbox?: Sandbox;
}

type Ctx =
  | { kind: 'home' }
  | { kind: 'settings'; el: HTMLElement }
  | { kind: 'history'; el: HTMLElement; dispose: () => void }
  /** Écrans des parties en ligne hors partie (créer, liste, recherche) : ils gèrent leur propre affichage. */
  | { kind: 'online'; el: HTMLElement; dispose: () => void }
  | GameCtx;

interface WakeLockLike {
  release(): Promise<void>;
  addEventListener?(type: 'release', fn: () => void): void;
}

const KEY_NAME = 'bb.name';
const KEY_CURRENT = 'bb.current';
/** Réglage du mode test (nombre de robots) : jamais une sauvegarde de partie. */
const KEY_SANDBOX_ROBOTS = 'bb.test.robots';
const keyFor = (mode: Mode, i: PlayerIndex) => (mode === 'online' ? 'bb.online' : `bb.${mode}.${i}`);

export { store };

/** Couleur et initiale de chaque joueur (place 0 à 3), pour les distinguer partout. */
export const PLAYER_COLORS = ['#3F6FAE', '#C4473A', '#5E9A5B', '#9A6DAF'];
export const playerColor = (i: PlayerIndex) => PLAYER_COLORS[i] ?? '#8C8A85';

const defaultUi = (): UiState => ({ tab: 'shoot', selectedEdge: null, tool: 'x', selectedPiece: null, viewTurn: null, unseenIncoming: false, target: null });

export class App {
  ctx: Ctx = { kind: 'home' };
  ui: UiState = defaultUi();
  private dragging = false;
  private renderQueued = false;
  private pendingRender = false;
  private lastKey = '';
  /** Parties en ligne : point de rencontre et fabrique de liens. */
  readonly online = new OnlineCtl();
  /**
   * Partie en ligne vivante (gardée même si on revient à l'accueil : l'hôte continue de relayer).
   * `host` : je suis l'hôte ; `guestHub` et `reconnector` : je suis invité.
   */
  private live: { session: PlayerSession; host: HostGame | null; guestHub: HubGuest | null; reconnector: Reconnector | null; cleanup: (() => void)[] } | null = null;
  private wakeLock: WakeLockLike | null = null;
  /** Historique des parties : enregistre chaque partie terminée, une seule fois. */
  private recorder = new HistoryRecorder(store);
  /** Écran de combat ouvert (purement visuel), et ce qui le met à jour quand un profil arrive. */
  private versus: { handle: VersusHandle; cards: () => VersusCard[]; off: () => void } | null = null;

  constructor(private root: HTMLElement) {
    // Une partie finie et sauvegardée mais pas encore enregistrée (app fermée à la fin) : on la rattrape.
    try {
      const saved = this.loadSaved();
      if (saved) this.recorder.record(Object.values(saved.sessions) as PlayerSession[]);
    } catch {
      /* l'historique ne doit jamais empêcher l'app de démarrer */
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.updateWakeLock();
    });
    // Salon publié puis abandonné (appli fermée avant le lancement) : rien à reprendre, la sauvegarde est retirée.
    if (store.getItem(KEY_CURRENT) === 'online' && !this.loadSaved()) this.clearSaved();
    // L'onglet se ferme : les invités d'un salon pas encore lancé sont prévenus tout de suite (au mieux).
    window.addEventListener('pagehide', () => this.dismissGuests('L’hôte a quitté la partie.'));
    this.render();
  }

  // ---------- rendu ----------

  render(): void {
    if (this.dragging) {
      this.pendingRender = true;
      return;
    }
    if (this.ctx.kind === 'online' || this.ctx.kind === 'settings' || this.ctx.kind === 'history') {
      if (this.root.firstChild !== this.ctx.el) this.root.replaceChildren(this.ctx.el);
      this.lastKey = this.ctx.kind;
      return;
    }
    let el: HTMLElement;
    let key: string;
    if (this.ctx.kind === 'home') {
      el = renderHome(this);
      key = 'home';
    } else {
      const ctx = this.ctx;
      const session = ctx.sessions[ctx.viewer]!;
      // Un seul téléphone : le chrono d'un joueur ne tourne que quand il a le téléphone en main (écran de passage fermé).
      if (ctx.mode === 'local') for (const [i, s] of Object.entries(ctx.sessions)) s?.setClockHold(ctx.handoff !== null || Number(i) !== ctx.viewer);
      if (ctx.handoff !== null) {
        const name = ctx.sessions[ctx.handoff]?.state.myName ?? `Joueur ${ctx.handoff + 1}`;
        el = renderHandoff(this, name, ctx.handoffInfo);
        key = `handoff${ctx.handoff}`;
      } else {
        const phase = session.phase;
        key = `game-${ctx.viewer}-${phase}-${this.ui.tab}-${this.ui.target ?? 'all'}`;
        if (phase === 'lobby') el = renderOnlineLobby(this, ctx, session);
        else if (phase === 'review') el = renderReview(this, ctx, session);
        else if (phase === 'setup') el = renderPlacement(this, ctx, session);
        else if (phase === 'waiting') el = renderWaiting(this, ctx, session);
        else if (phase === 'over') el = renderOver(this, ctx, session);
        else el = renderPlaying(this, ctx, session);
        session.setActivity(phase === 'playing' ? this.currentActivity() : null);
        if (phase === 'over' && !ctx.sandbox) checkAchievementsSoon(); // succès débloqués par la partie (jamais en mode test)
      }
    }
    if (this.ctx.kind === 'game' && this.ctx.sandbox) {
      const top = el.querySelector(':scope > .topbar');
      if (top) top.after(sandboxBanner());
      else el.prepend(sandboxBanner());
    }
    // conserver la position de défilement si on reste sur le même écran
    const oldScroll = this.root.querySelector('.scroll')?.scrollTop ?? 0;
    this.root.replaceChildren(el);
    if (key === this.lastKey) {
      const sc = this.root.querySelector('.scroll');
      if (sc) sc.scrollTop = oldScroll;
    }
    this.lastKey = key;
  }

  /** Rendu groupé (plusieurs changements dans la même image). */
  scheduleRender(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.render();
    });
  }

  setUi(patch: Partial<UiState>): void {
    Object.assign(this.ui, patch);
    if (patch.tab === 'board') this.ui.unseenIncoming = false;
    if (patch.tab && patch.tab !== 'board' && patch.viewTurn === undefined) this.ui.viewTurn = null;
    if (patch.target !== undefined && patch.selectedEdge === undefined) this.ui.selectedEdge = null;
    this.render();
  }

  /** Ce que je fais en ce moment, pour l'afficher chez les autres. */
  private currentActivity(): Activity {
    if (this.ui.picking) return 'spell-pick';
    switch (this.ui.tab) {
      case 'notes':
        return 'notes';
      case 'spells':
        return 'spells';
      case 'board':
        return 'board';
      default:
        return this.ui.selectedEdge ? 'aim' : 'shoot';
    }
  }

  setDragging(active: boolean): void {
    this.dragging = active;
    if (!active && this.pendingRender) {
      this.pendingRender = false;
      this.scheduleRender();
    }
  }

  // ---------- nom ----------

  myName(): string {
    return store.getItem(KEY_NAME) ?? '';
  }

  setMyName(name: string): void {
    store.setItem(KEY_NAME, name.trim().slice(0, 20));
  }

  // ---------- sauvegardes ----------

  private loadSaved(): { mode: Mode; sessions: Partial<Record<PlayerIndex, PlayerSession>> } | null {
    const mode = store.getItem(KEY_CURRENT) as Mode | null;
    if (mode !== 'online' && mode !== 'local' && mode !== 'bot') return null;
    if (mode === 'online') {
      const s = this.live?.session ?? PlayerSession.load(store, keyFor('online', 0));
      // Une partie publiée mais jamais lancée ne se reprend pas : son annonce a disparu avec son créateur.
      if (!s || (!s.state.launched && this.live?.session !== s)) return null;
      return { mode, sessions: { [s.state.me]: s } };
    }
    const a = PlayerSession.load(store, keyFor(mode, 0));
    const b = PlayerSession.load(store, keyFor(mode, 1));
    return a && b ? { mode, sessions: { 0: a, 1: b } } : null;
  }

  savedGameSummary(): string | null {
    const saved = this.loadSaved();
    if (!saved) return null;
    const s = Object.values(saved.sessions)[0]!;
    let label: string;
    if (saved.mode === 'online') {
      const others = s.opponents.map((i) => s.state.players[i].name).filter(Boolean);
      label = others.length ? `En ligne avec ${others.join(', ')}` : 'En ligne';
    } else if (saved.mode === 'bot') label = 'Contre le robot';
    else label = `${saved.sessions[0]!.state.myName} contre ${saved.sessions[1]!.state.myName}`;
    const phase = s.phase === 'over' ? 'terminée' : s.phase === 'lobby' ? 'salon' : s.phase === 'setup' || s.phase === 'waiting' || s.phase === 'review' ? 'placement' : `${s.state.log.length} coups joués`;
    return `${label} · ${phase}`;
  }

  // ---------- démarrage des modes ----------

  private requireName(): string | null {
    const name = this.myName();
    if (!name) {
      toast('Entre d’abord ton prénom.', 'warn');
      (document.getElementById('name') as HTMLInputElement | null)?.focus();
      return null;
    }
    return name;
  }

  private async confirmReplace(): Promise<boolean> {
    if (!this.loadSaved()) return true;
    return confirmBox('Nouvelle partie ?', 'La partie sauvegardée sera remplacée.', 'Continuer', true);
  }

  // ---------- parties en ligne ----------

  /** Prénom vérifié pour jouer avec des inconnus, et parties en ligne disponibles ; sinon un message et null. */
  private onlineName(): string | null {
    const name = this.requireName();
    if (!name) return null;
    const err = playerNameError(name);
    if (err) {
      toast(err, 'warn', 5000);
      (document.getElementById('name') as HTMLInputElement | null)?.focus();
      return null;
    }
    if (!this.online.deps()) {
      toast('Les parties en ligne ne sont pas disponibles sur ce navigateur.', 'error', 5000);
      return null;
    }
    return name;
  }

  private openOnlineScreen(screen: { el: HTMLElement; dispose: () => void }): void {
    this.disposeCtx();
    this.ctx = { kind: 'online', el: screen.el, dispose: screen.dispose };
    this.render();
  }

  /** « Créer une partie » : réglages, nom, nombre de joueurs, publique ou privée. */
  openCreate(): void {
    const name = this.onlineName();
    if (!name) return;
    this.openOnlineScreen(renderCreate(this, defaultGameName(name)));
  }

  /** Redessine « Créer une partie » (après le choix d'un style, qui change les réglages) en gardant nom, joueurs et visibilité. */
  reopenCreate(name: string, prefill: { seats: number; pub: boolean }): void {
    this.openOnlineScreen(renderCreate(this, name, prefill));
  }

  /** « Publier ma partie ». Rend le message d'erreur à afficher dans le formulaire, ou null si c'est publié. */
  async publish(form: CreateForm): Promise<string | null> {
    const name = this.onlineName();
    const deps = this.online.deps();
    if (!name || !deps) return 'Les parties en ligne ne sont pas disponibles.';
    const bad = gameNameError(form.gameName);
    if (bad) return bad;
    if (!(await this.confirmReplace())) return null;
    this.closeOnline();
    this.clearSaved();
    const session = createHostSession(hostSetupFromSettings(name, form.gameName.trim().replace(/\s+/g, ' '), form.seats, form.pub), store, keyFor('online', 0));
    session.setMyProfile(peekPublicProfile(store, name));
    store.setItem(KEY_CURRENT, 'online');
    const game = this.adoptHost(new HostGame(deps, session));
    game.room.publish();
    this.ui = defaultUi();
    this.enterOnlineGame(session);
    return null;
  }

  /** Branche une partie dont ce téléphone est l'hôte (annonces, arrivées, messages non partis). */
  private adoptHost(game: HostGame): HostGame {
    const session = game.session;
    this.live = { session, host: game, guestHub: null, reconnector: null, cleanup: [] };
    game.hub.onSendFailed = (to) => toast(`Un message n’a pas pu être envoyé à ${to === 'all' ? 'tout le monde' : session.nameOf(to)} (connexion instable ou message trop gros). Touche « Renvoyer ».`, 'warn', 5000);
    game.room.onAdmitted = (peer) => {
      if (this.live?.host !== game) return;
      buzz(30);
      // Le prénom arrive juste après l'accueil : on l'annonce une fois connu.
      setTimeout(() => this.live?.host === game && toast(session.state.launched ? `${session.nameOf(peer)} est de retour.` : `${session.nameOf(peer)} a rejoint la partie.`, 'ok'), 250);
      this.scheduleRender();
    };
    let wasIdle = false;
    game.room.onChange = () => {
      if (this.live?.host !== game) return;
      if (game.room.idle && !wasIdle) toast('Ta partie a été retirée de la liste après 10 minutes sans activité. Touche « Republier » pour la remettre.', 'warn', 7000);
      wasIdle = game.room.idle;
      this.scheduleRender();
    };
    return game;
  }

  /** Branche une partie rejointe : liaison à surveiller, reprise automatique, retrait par l'hôte. */
  private adoptGuest(session: PlayerSession, hub: HubGuest | null): void {
    const deps = this.online.deps();
    const cleanup: (() => void)[] = [];
    const reconnector = deps ? new Reconnector(deps, session) : null;
    const live = { session, host: null, guestHub: hub, reconnector, cleanup };
    this.live = live;
    const wire = (h2: HubGuest) => {
      h2.onSendFailed = () => toast('Un message n’a pas pu être envoyé à l’hôte (connexion instable ou message trop gros). Touche « Renvoyer ».', 'warn', 5000);
      h2.onKicked = (reason) => this.live === live && this.leftByHost(reason || 'L’hôte t’a retiré de la partie.');
    };
    if (hub) wire(hub);
    if (!reconnector) return;
    reconnector.onHub = (h2) => {
      if (this.live !== live) return h2.close();
      live.guestHub = h2;
      wire(h2);
      buzz(30);
      toast('Reconnecté à l’hôte.', 'ok');
      this.scheduleRender();
    };
    reconnector.onState = () => {
      if (this.live !== live) return;
      if (reconnector.state === 'refused') toast(`Reprise impossible : ${reconnector.reason || 'l’hôte a refusé la connexion.'}`, 'error', 7000);
      // Salon pas encore lancé et hôte injoignable : la partie n'existe plus (son annonce est partie avec lui).
      if (!session.state.launched && (reconnector.state === 'refused' || (reconnector.state === 'absent' && reconnector.failures >= 2))) {
        this.leftByHost('La partie n’existe plus : son créateur est parti.');
        return;
      }
      this.scheduleRender();
    };
    cleanup.push(session.onChange(() => !session.connected && reconnector.lost()));
    const wake = () => {
      if (document.visibilityState === 'visible' && !session.connected) reconnector.retry();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    cleanup.push(() => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    });
    if (!session.connected) reconnector.lost();
  }

  /** L'hôte m'a retiré, a annulé, ou n'existe plus : retour à l'accueil, sans sauvegarde. */
  private leftByHost(message: string): void {
    const session = this.live?.session;
    this.closeOnline();
    this.clearSaved();
    toast(message, 'warn', 6000);
    if (this.ctx.kind === 'game' && this.ctx.mode === 'online' && Object.values(this.ctx.sessions)[0] === session) this.goHome();
    else this.scheduleRender();
  }

  /** Hôte, salon pas encore lancé : prévient chaque invité avant de partir (ils ne tenteront pas de revenir). */
  private dismissGuests(reason: string): void {
    const game = this.live?.host;
    if (!game || game.session.state.launched) return;
    for (let i = game.session.state.players.length - 1; i >= 1; i--) game.session.kick(i as PlayerIndex, reason);
  }

  /** « Rejoindre une partie » : liste en direct, fiche, code privé. */
  openBrowse(): void {
    if (!this.onlineName()) return;
    this.openOnlineScreen(renderBrowse(this));
  }

  /**
   * Rejoint la partie de cette fiche (rejoindre vaut acceptation de son jeu de pièces). `handle` reçoit de
   * quoi annuler. Rend null si c'est fait (l'écran change), sinon la raison de l'échec.
   */
  async joinGame(ad: GameAd, handle?: (h: JoinHandle) => void): Promise<JoinFailure | null> {
    const name = this.onlineName();
    const deps = this.online.deps();
    if (!name || !deps) return 'error';
    if (!(await this.confirmReplace())) return 'cancelled';
    this.closeOnline();
    this.clearSaved();
    const session = createGuestSession(name, ad, store, keyFor('online', 0));
    session.setMyProfile(peekPublicProfile(store, name));
    const attempt = joinHost({ ...deps, session, key: ad.room, re: false });
    handle?.(attempt);
    const r = await attempt.done;
    if (!r.ok) {
      this.clearSaved();
      return r.why;
    }
    store.setItem(KEY_CURRENT, 'online');
    this.adoptGuest(session, r.hub);
    buzz(30);
    this.ui = defaultUi();
    this.enterOnlineGame(session);
    return null;
  }

  /** « Partie aléatoire » : la partie qui attend depuis le plus longtemps, ou un jumelage avec un autre chercheur. */
  async openSeek(): Promise<void> {
    const name = this.onlineName();
    const deps = this.online.deps();
    if (!name || !deps) return;
    if (!(await this.confirmReplace())) return;
    this.closeOnline();
    this.clearSaved();
    const profile = peekPublicProfile(store, name);
    const search = new RandomSearch({
      ...deps,
      guestSession: (ad) => {
        const s = createGuestSession(name, ad, store, keyFor('online', 0));
        s.setMyProfile(profile);
        return s;
      },
      hostGame: () => {
        // Partie jumelée : deux chercheurs, donc 2 places. Un mode qui demande plus de joueurs (Équipes 2 contre 2)
        // repasse en Standard (resolveMode) : la partie démarre tout de suite au lieu d'attendre deux inconnus de plus.
        const s = createHostSession(hostSetupFromSettings(name, defaultGameName(name), 2, true, true), store, keyFor('online', 0));
        s.setMyProfile(profile);
        return new HostGame(deps, s);
      },
    });
    search.onDone = (r) => {
      store.setItem(KEY_CURRENT, 'online');
      const session = r.kind === 'host' ? this.adoptHost(r.game).session : r.session;
      if (r.kind === 'guest') this.adoptGuest(r.session, r.hub);
      buzz(40);
      const more = session.seats - session.state.players.length; // Équipes : la partie jumelée attend encore des joueurs
      const downgraded = r.kind === 'host' && session.gameMode !== gameModeSetting(); // mode à 4 joueurs : partie à deux en Standard
      toast(r.kind === 'host' ? (more > 0 ? `Adversaire trouvé : en attente de ${more > 1 ? `${more} joueurs` : 'un joueur'} de plus.` : downgraded ? 'Adversaire trouvé : ton mode demande plus de joueurs, la partie se joue en Standard.' : 'Adversaire trouvé : la partie démarre avec tes réglages.') : `Partie trouvée : ${r.ad.name}.`, 'ok', 4000);
      this.ui = defaultUi();
      this.enterOnlineGame(session);
    };
    this.openOnlineScreen(
      renderSeek(this, search, () => {
        search.cancel();
        this.clearSaved();
        this.goHome();
      }),
    );
    search.start();
  }

  // ---------- salon d'une partie publiée ----------

  /** Hôte : la partie en ligne dont ce téléphone est l'hôte (salon, pouvoirs de l'hôte). */
  hostRoom(session: PlayerSession): HostGame['room'] | null {
    return this.live?.host && this.live.session === session ? this.live.host.room : null;
  }

  /** Invité : où en est la reprise de la liaison (pour le bandeau). */
  reconnectState(session: PlayerSession): ReconnectState {
    return this.live?.session === session ? (this.live.reconnector?.state ?? 'idle') : 'idle';
  }

  /** Hôte, seul dans son salon : revient au formulaire pour changer les réglages (l'annonce est retirée entre-temps). */
  editPublication(): void {
    const game = this.live?.host;
    if (!game || game.session.state.players.length > 1 || game.session.state.launched) {
      toast('Les réglages ne changent plus dès qu’un joueur a rejoint.', 'warn');
      return;
    }
    const prev = game.session.state.room;
    this.closeOnline();
    this.clearSaved();
    this.openOnlineScreen(renderCreate(this, prev?.name ?? defaultGameName(this.myName()), prev ? { seats: prev.seats, pub: prev.pub } : undefined));
  }

  /** Quitter le salon : l'hôte annule sa publication (les invités sont prévenus), un invité libère sa place. */
  async leaveLobby(): Promise<void> {
    const live = this.live;
    if (!live) return this.goHome();
    const host = live.host !== null;
    const others = live.session.state.players.length - 1;
    const ok = await confirmBox(host ? 'Annuler la publication ?' : 'Quitter cette partie ?', host ? (others > 0 ? 'La partie sera retirée et les joueurs présents seront renvoyés à l’accueil.' : 'La partie sera retirée de la liste.') : 'Ta place sera libérée pour un autre joueur.', host ? 'Annuler la publication' : 'Quitter', true);
    if (!ok || this.live !== live) return;
    this.dismissGuests('L’hôte a annulé la partie.');
    this.disposeCtx();
    this.closeOnline(host ? 350 : 0);
    this.clearSaved();
    this.goHome();
  }

  /** Hôte, écran de fin : retour au salon et partie remise dans la liste (la place d'un joueur parti redevient libre). */
  republish(): void {
    const game = this.live?.host;
    if (!game) return;
    if (game.session.state.launched) this.rematch(true);
    if (game.session.state.launched) return;
    game.room.publish();
    toast(game.session.state.room?.pub ? 'Partie republiée : la place libre est de nouveau dans la liste.' : 'Partie rouverte : le code fonctionne de nouveau.', 'ok', 4000);
    this.scheduleRender();
  }

  async startLocal(): Promise<void> {
    if (!(await this.confirmReplace())) return;
    const n1 = h('input', { class: 'input', value: this.myName() || 'Joueur 1', maxlength: 20, 'aria-label': 'Joueur 1' });
    const n2 = h('input', { class: 'input', value: 'Joueur 2', maxlength: 20, 'aria-label': 'Joueur 2' });
    const v = await modal(
      'Deux joueurs, un téléphone',
      [
        h('label', { class: 'field' }, h('span', null, 'Joueur 1'), n1),
        h('label', { class: 'field' }, h('span', null, 'Joueur 2'), n2),
        h('p', { class: 'muted small' }, 'Chacun place ses pièces sans regarder, puis on se passe le téléphone à chaque tour.'),
      ],
      [
        { label: 'Annuler', value: 'no' },
        { label: 'Commencer', value: 'go', kind: 'primary' },
      ],
    );
    if (v !== 'go') return;
    this.newPairGame('local', n1.value.trim() || 'Joueur 1', n2.value.trim() || 'Joueur 2');
  }

  async startBot(): Promise<void> {
    if (!(await this.confirmReplace())) return;
    this.newPairGame('bot', this.myName() || 'Moi', 'Robot');
  }

  // ---------- mode test (bac à sable) ----------

  /** Mode test : aucune sauvegarde, aucun historique, pas de chrono ; la sauvegarde en cours n'est jamais touchée. */
  startSandbox(): void {
    const robots = robotCountOf(Number(store.getItem(KEY_SANDBOX_ROBOTS)));
    const sb = new Sandbox({ name: this.myName() || 'Moi', set: activeSet(), mode: gameModeSetting(), robots });
    sb.newGame();
    this.ui = defaultUi();
    this.enterSandbox(sb);
  }

  private enterSandbox(sb: Sandbox): void {
    this.disposeCtx();
    sb.start();
    const sessions: Partial<Record<PlayerIndex, PlayerSession>> = {};
    sb.sessions.forEach((s, i) => (sessions[i as PlayerIndex] = s));
    const ctx: GameCtx = { kind: 'game', mode: 'bot', sessions, viewer: 0, handoff: null, handoffInfo: null, cleanup: [() => sb.stop()], sandbox: sb };
    this.ctx = ctx; // pas de recorder.watch : jamais enregistré
    this.wireSessions(ctx);
    this.render();
  }

  /** Nouvelle partie de test : nouveau placement des robots, réserve à 99, mon placement gardé. */
  async sandboxRestart(ask = true): Promise<void> {
    const sb = this.ctx.kind === 'game' ? this.ctx.sandbox : undefined;
    if (!sb) return;
    if (ask && sb.me.state.log.length > 0 && !(await confirmBox('Recommencer ?', 'Nouveau placement du robot, sorts remis à ×99. Tes pièces restent comme elles sont.', 'Recommencer'))) return;
    const keep = sb.me.state.placement;
    this.disposeCtx();
    sb.newGame(keep);
    this.ui = { ...defaultUi(), tab: 'test' };
    this.enterSandbox(sb);
  }

  /** Revient au début de mon dernier tour. */
  sandboxUndo(): void {
    const sb = this.ctx.kind === 'game' ? this.ctx.sandbox : undefined;
    if (!sb) return;
    this.disposeCtx();
    const ok = sb.undo();
    this.ui = { ...defaultUi(), tab: 'test' };
    if (!ok) sb.newGame();
    this.enterSandbox(sb);
    if (ok) toast('Dernier coup annulé.', 'ok', 1800);
  }

  /** Change le nombre de robots (relance la partie). */
  async sandboxSetRobots(n: RobotCount): Promise<void> {
    const sb = this.ctx.kind === 'game' ? this.ctx.sandbox : undefined;
    if (!sb || sb.robots === n) return;
    if (sb.me.state.log.length > 0 && !(await confirmBox(`${n} robot${n > 1 ? 's' : ''} ?`, 'La partie de test est relancée.', 'Relancer'))) return;
    store.setItem(KEY_SANDBOX_ROBOTS, String(n));
    sb.opts.robots = n;
    this.disposeCtx();
    sb.newGame();
    this.ui = { ...defaultUi(), tab: 'test' };
    this.enterSandbox(sb);
  }

  private newPairGame(mode: 'local' | 'bot', name0: string, name1: string): void {
    this.clearSaved();
    const gameId = newGameId();
    const set = activeSet(); // même jeu pour les deux joueurs, accepté d'office
    const cfg = spellConfig();
    const names = [name0, name1];
    const limit = turnLimit(); // en mode robot, seul le joueur humain est chronométré
    const a = new PlayerSession(freshState(mode, 0, name0, gameId, set, cfg, names, limit, resolveMode(gameModeSetting(), mode)), store, keyFor(mode, 0));
    const b = new PlayerSession(freshState(mode, 1, name1, gameId, set, cfg, names, limit, resolveMode(gameModeSetting(), mode)), store, keyFor(mode, 1));
    a.persist();
    b.persist();
    store.setItem(KEY_CURRENT, mode);
    this.ui = defaultUi();
    this.enterPairGame(mode, a, b);
    this.showPairVersus(mode, a, b); // nouvelle partie seulement (pas à la reprise d'une sauvegarde)
  }

  private enterPairGame(mode: 'local' | 'bot', a: PlayerSession, b: PlayerSession): void {
    this.disposeCtx();
    const [ta, tb] = createLocalPair();
    a.attach(ta);
    b.attach(tb);
    const ctx: GameCtx = { kind: 'game', mode, sessions: { 0: a, 1: b }, viewer: 0, handoff: null, handoffInfo: null, cleanup: [] };
    this.recorder.watch([a, b]);
    if (mode === 'bot') ctx.cleanup.push(driveBot(b));
    // Mode un seul téléphone : reprendre sur le bon joueur.
    if (mode === 'local') {
      const turnOf = a.attackerOf(a.state.log.length);
      if (!a.state.ready) ctx.viewer = 0;
      else if (!b.state.ready) ctx.viewer = 1;
      else if (a.phase === 'playing' && turnOf !== null) ctx.viewer = turnOf;
      if (a.state.log.length > 0 || a.state.ready) ctx.handoff = ctx.viewer;
    }
    this.ctx = ctx;
    this.wireSessions(ctx);
    this.render();
  }

  private wireSessions(ctx: GameCtx): void {
    for (const idx of [0, 1, 2, 3] as PlayerIndex[]) {
      const s = ctx.sessions[idx];
      if (!s) continue;
      ctx.cleanup.push(s.onChange(() => this.scheduleRender()));
      ctx.cleanup.push(s.onEvent((e) => this.onSessionEvent(ctx, idx, e)));
    }
    void this.updateWakeLock();
  }

  private onSessionEvent(ctx: GameCtx, idx: PlayerIndex, e: SessionEvent): void {
    if (this.ctx !== ctx) return;
    const s = ctx.sessions[idx]!;
    const isViewer = idx === ctx.viewer && ctx.handoff === null;
    if (ctx.mode === 'bot' && idx >= 1) return; // les robots (mode test : jusqu'à 3)
    switch (e.type) {
      case 'incoming':
        if (ctx.mode === 'local') return; // affiché au passage du téléphone
        if (s.gameMode === 'fog') {
          // Brouillard : aucun coup ni sort des autres, même sur ma grille (l'élimination vient de l'événement 'eliminated')
          // Exception : mon Contre-espionnage a servi, c'est le résultat de mon propre sort
          if (s.fogOf(e.entry) === 'full' && e.entry.result.kind === 'spell' && e.entry.result.countered) {
            buzz(40);
            toast(`${s.nameOf(e.entry.by)} : ${describeTurn(e.entry, s)}`, 'info', 4500);
          }
          return;
        }
        buzz(40);
        toast(`${s.nameOf(e.entry.by)} : ${describeTurn(e.entry, s)}`, 'info', 4500);
        if (this.ui.tab !== 'board') this.ui.unseenIncoming = true;
        break;
      case 'turn':
        if (!isViewer || s.playerCount < 3) return;
        if (s.gameMode === 'fog') return; // Brouillard : rien des tours des autres
        toast(`${s.nameOf(e.entry.by)}${e.entry.target !== e.entry.by ? ` → ${s.nameOf(e.entry.target)}` : ''} : ${describeTurn(e.entry, s)}`, 'info', 3500);
        break;
      case 'timeout':
        if (!isViewer || ctx.sandbox) return; // mode test : un robot qui passe n'est pas un temps écoulé
        buzz(40);
        toast(`${s.nameOf(e.entry.by)} a pris trop de temps : le tour passe.`, 'warn', 4000);
        break;
      case 'outcome':
        if (!isViewer) return;
        buzz(25);
        // Le résultat d'un tir s'affiche déjà dans la carte « Ton dernier coup ».
        if (e.entry.result.kind === 'spell' && e.entry.result.countered) toast('Contré par Contre-espionnage : ton sort n’a rien donné.', 'warn', 4500);
        if (e.entry.result.kind === 'claim') toast(`${e.entry.result.shield ? `${s.nameOf(e.entry.target)} : ` : ''}${describeTurn(e.entry, s)}`, e.entry.result.ok ? 'ok' : 'warn', 4500);
        break;
      case 'eliminated':
        if (!isViewer) return;
        buzz(60);
        {
          const last = s.state.log[s.state.log.length - 1];
          const admiral = last?.result.kind === 'claim' && last.result.admiral === true; // mode Amiral : son vaisseau amiral vient de couler
          const mine = e.player === s.state.me;
          const text = mine
            ? admiral
              ? 'Ton vaisseau amiral est coulé : tu es éliminé. Tu peux suivre la fin de la partie.'
              : 'Toutes tes pièces sont coulées : tu es éliminé. Tu peux suivre la fin de la partie.'
            : admiral
              ? `Amiral coulé : ${s.nameOf(e.player)} est éliminé !`
              : `${s.nameOf(e.player)} est éliminé !`;
          toast(text, mine || s.isTeammate(e.player) ? 'warn' : 'ok', 5000);
        }
        break;
      case 'emote':
        // Réactions : en ligne seulement, et seulement si je ne les ai pas masquées.
        if (ctx.mode === 'online' && emotesEnabled()) showEmote(s.nameOf(e.from), playerColor(e.from), e.id);
        return;
      case 'spell-gained':
        if (isViewer) toast(`Nouveau sort : ${spellName(e.spell)}`, 'ok', 3500);
        break;
      case 'reflected':
        // Résultat privé de mon Renvoi : affiché aussi en Brouillard (c'est l'effet de mon propre sort)
        if (!isViewer) return;
        buzz(25);
        toast(`Renvoi : ${describeTurn(e.entry, s)}`, 'ok', 6000);
        break;
      case 'started': {
        if (ctx.mode === 'local') {
          if (idx !== 0) return; // un seul message suffit
          const first = e.firstPlayer;
          if (first !== ctx.viewer) {
            ctx.viewer = first;
            ctx.handoff = first;
            ctx.handoffInfo = `Tirage au sort : ${ctx.sessions[first]!.state.myName} commence.`;
          } else {
            toast(`Tirage au sort : ${s.state.myName} commence !`, 'ok');
          }
        } else if (isViewer) {
          toast(e.firstPlayer === s.state.me ? 'Tirage au sort : tu commences !' : `Tirage au sort : ${s.nameOf(e.firstPlayer)} commence.`, 'ok');
        }
        this.ui.selectedEdge = null;
        this.scheduleRender();
        break;
      }
      case 'newgame':
        if (isViewer) toast(s.phase === 'lobby' ? 'Nouvelle partie : retour au salon.' : 'Nouvelle partie : place tes pièces.', 'info');
        this.ui = defaultUi();
        if (ctx.mode === 'online') {
          s.setMyProfile(peekPublicProfile(store, s.state.myName)); // mes chiffres ont changé avec la partie précédente
          if (s.state.launched) this.showOnlineVersus(ctx, s); // revanche sans retour au salon : la partie démarre
        }
        break;
      case 'launched':
        // Le salon vient de se fermer : l'hôte a lancé la partie.
        if (ctx.mode === 'online') this.showOnlineVersus(ctx, s);
        break;
      case 'set-proposed':
        if (isViewer && ctx.mode === 'online') toast(`${s.nameOf(0)} propose un jeu de pièces : à toi de l’accepter.`, 'info', 4500);
        break;
      case 'set-refused':
        if (isViewer) toast(`${s.nameOf(e.by)} a refusé le jeu de pièces.`, 'warn', 4500);
        break;
      case 'set-accepted':
      case 'roster':
        break;
      case 'error':
        if (isViewer || ctx.mode === 'online') toast(e.message, 'error', 6000);
        break;
    }
  }

  // ---------- écran de combat ----------

  private closeVersus(): void {
    const v = this.versus;
    this.versus = null;
    if (v) {
      v.off();
      v.handle.close();
    }
  }

  /** Ouvre l'écran de combat. Purement décoratif : en cas d'erreur, pas d'écran et la partie continue. */
  private openVersus(cards: () => VersusCard[], watch?: PlayerSession): void {
    this.closeVersus();
    if (!fx('versus')) return; // option « Écran de combat » éteinte (Réglages)
    let off: () => void = () => {};
    let entry: { handle: VersusHandle; cards: () => VersusCard[]; off: () => void } | null = null;
    try {
      const handle = showVersus(cards(), () => {
        // fermé (toucher, délai ou fermeture par l'appli) : on ne garde plus rien
        if (entry && this.versus === entry) this.versus = null;
        off();
      });
      // Un profil qui arrive après l'ouverture met la carte à jour (sans rejouer l'animation).
      // Ce rappel s'exécute dans la boucle de la session : il ne doit jamais lever.
      if (watch)
        off = watch.onChange(() => {
          try {
            handle.update(cards());
          } catch {
            /* carte non mise à jour : tant pis */
          }
        });
      entry = { handle, cards, off: () => off() };
      this.versus = entry;
    } catch {
      off();
      this.versus = null;
    }
  }

  /** Ouvre l'écran après la fin du traitement en cours (un événement de session ne doit pas dépendre de lui) et seulement si on est toujours dans cette partie. */
  private deferVersus(ctx: GameCtx, open: () => void): void {
    queueMicrotask(() => {
      if (this.ctx !== ctx) return;
      try {
        open();
      } catch {
        /* pas d'écran de combat, la partie continue */
      }
    });
  }

  /** Partie en ligne qui démarre (jamais à la reprise d'une sauvegarde, jamais en cours de partie). */
  private showOnlineVersus(ctx: GameCtx, session: PlayerSession): void {
    const skip = () => ctx.sandbox || session.state.log.length > 0 || session.state.ready;
    if (skip()) return;
    this.deferVersus(ctx, () => {
      if (skip()) return;
      this.openVersus(() => {
        let friends: ReturnType<typeof friendRecords> = [];
        try {
          friends = friendRecords(syncCareer(store));
        } catch {
          /* pas de bilan : l'écran s'affiche quand même */
        }
        return onlineCards(session, friends);
      }, session);
    });
  }

  /** Partie contre le robot ou à deux sur un téléphone. */
  private showPairVersus(mode: 'local' | 'bot', a: PlayerSession, b: PlayerSession): void {
    const ctx = this.ctx;
    if (ctx.kind !== 'game') return;
    this.deferVersus(ctx, () => this.openVersus(() => pairCards(mode, peekPublicProfile(store, a.state.myName), [a.state.myName, b.state.myName])));
  }

  // ---------- partie en ligne en cours ----------

  private enterOnlineGame(session: PlayerSession): void {
    this.disposeCtx();
    const ctx: GameCtx = { kind: 'game', mode: 'online', sessions: { [session.state.me]: session }, viewer: session.state.me, handoff: null, handoffInfo: null, cleanup: [] };
    this.recorder.watch([session]);
    this.ctx = ctx;
    this.wireSessions(ctx);
    session.setMyProfile(peekPublicProfile(store, session.state.myName));
    session.resumeClock(); // chrono sauvegardé : le minuteur reprend même sans connexion
    this.render();
  }

  /** Bouton « Reconnecter » : l'invité relance la reprise ; l'hôte n'a rien à faire, les joueurs reviennent d'eux-mêmes. */
  reconnect(): void {
    if (this.ctx.kind !== 'game' || this.ctx.mode !== 'online') return;
    const session = this.ctx.sessions[this.ctx.viewer]!;
    if (session.state.me === 0) {
      toast('Les joueurs reviennent tout seuls dès qu’ils retrouvent du réseau : garde l’appli ouverte.', 'info', 5000);
      return;
    }
    const rec = this.live?.session === session ? this.live.reconnector : null;
    if (!rec || !Reconnector.canResume(session)) {
      toast('Cette partie ne peut pas être reprise depuis ce téléphone.', 'warn', 5000);
      return;
    }
    toast('Reconnexion…', 'info', 2000);
    rec.retry();
  }

  /**
   * Ferme la partie en ligne vivante (liens, point de rencontre, reprise). `delayMs` : laisse aux derniers
   * messages (adieu aux invités) le temps de partir avant de couper les liens.
   */
  private closeOnline(delayMs = 0): void {
    const live = this.live;
    this.live = null;
    if (!live) return;
    live.cleanup.forEach((f) => f());
    live.reconnector?.stop();
    const close = () => {
      live.host?.dispose();
      live.guestHub?.close();
      live.session.detach();
    };
    if (delayMs > 0) {
      live.host?.room.unpublish(); // l'annonce sort de la liste tout de suite
      setTimeout(close, delayMs);
    } else close();
  }

  // ---------- reprise ----------

  resume(): void {
    const saved = this.loadSaved();
    if (!saved) {
      toast('Aucune partie sauvegardée.', 'warn');
      return;
    }
    this.ui = defaultUi();
    if (saved.mode === 'online') {
      const s = Object.values(saved.sessions)[0]!;
      // La partie tourne encore dans cet onglet (retour par l'accueil) : on y revient telle quelle.
      if (this.live?.session === s) {
        this.enterOnlineGame(s);
        if (s.state.me !== 0 && !s.connected) this.live.reconnector?.retry();
        return;
      }
      const deps = this.online.deps();
      this.closeOnline();
      if (!deps) {
        this.enterOnlineGame(s);
        toast('Partie reprise hors ligne : les parties en ligne ne sont pas disponibles sur ce navigateur.', 'warn', 5000);
        return;
      }
      if (s.state.me === 0) {
        // L'hôte rouvre ses canaux de reprise : les joueurs reviennent d'eux-mêmes.
        this.adoptHost(new HostGame(deps, s));
        this.enterOnlineGame(s);
        if (s.phase !== 'over') toast('Partie reprise : les joueurs se reconnectent tout seuls.', 'info', 4000);
        return;
      }
      this.adoptGuest(s, null);
      this.enterOnlineGame(s);
      if (!Reconnector.canResume(s)) toast('Partie reprise hors ligne : elle ne peut pas être reconnectée depuis ce téléphone.', 'warn', 6000);
      else if (s.phase !== 'over') toast('Reprise de la partie : reconnexion à l’hôte…', 'info', 3000);
      return;
    }
    this.enterPairGame(saved.mode, saved.sessions[0]!, saved.sessions[1]!);
  }

  private clearSaved(): void {
    for (const k of ['bb.online', 'bb.local.0', 'bb.local.1', 'bb.bot.0', 'bb.bot.1', KEY_CURRENT]) store.removeItem(k);
  }

  // ---------- navigation en jeu ----------

  private disposeCtx(): void {
    this.closeVersus();
    const c = this.ctx;
    if (c.kind === 'game') {
      c.cleanup.forEach((f) => f());
      clearEmotes();
      for (const s of Object.values(c.sessions)) if (s && c.mode !== 'online') s.detach();
    } else if (c.kind === 'online' || c.kind === 'history') {
      c.dispose();
    }
    this.ctx = { kind: 'home' };
  }

  openSettings(): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderSettings(() => this.goHome()) };
    this.render();
  }

  /** Styles de partie : liste, ou (`create`) création d'un style puis son éditeur. Écran autonome, comme les Réglages. */
  openStyles(create = false): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderStyles(() => this.goHome(), create ? 'new' : 'list') };
    this.render();
  }

  /** Tutoriel interactif : écran autonome (même mécanisme que les Réglages). */
  openTutorial(): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderTutorial(() => this.goHome()) };
    this.render();
  }

  /** Puzzle du jour : écran autonome (même mécanisme que les Réglages). */
  openPuzzle(): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderPuzzle(() => this.goHome()) };
    this.render();
  }

  /** Profil du joueur : écran autonome (même mécanisme que les Réglages). */
  openProfile(): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderProfileScreen(this, 'profile') };
    this.render();
  }

  /** Page Succès (depuis l'accueil ; le retour ramène à l'accueil). */
  openAchievements(): void {
    this.disposeCtx();
    this.ctx = { kind: 'settings', el: renderProfileScreen(this, 'achievements') };
    this.render();
  }

  /** « Mes parties » : liste des parties terminées (ou revue directe de la partie `id`). */
  openHistory(id: string | null = null): void {
    this.disposeCtx();
    const { el, dispose } = renderHistory(() => this.goHome(), id);
    this.ctx = { kind: 'history', el, dispose };
    this.render();
  }

  /** Depuis l'écran de fin : revoir la partie qui vient de finir. */
  reviewCurrent(): void {
    const ctx = this.ctx;
    if (ctx.kind !== 'game' || ctx.sandbox) return; // mode test : jamais dans l'historique
    const sessions = [ctx.sessions[0], ctx.sessions[1]].filter((x): x is PlayerSession => !!x);
    const main = ctx.mode === 'online' ? ctx.sessions[ctx.viewer] : ctx.sessions[0];
    const game = main && this.recorder.record(ctx.mode === 'online' ? [main] : sessions);
    if (!game) {
      toast('La partie n’a pas pu être enregistrée.', 'warn');
      return;
    }
    this.openHistory(game.id);
  }

  goHome(): void {
    this.disposeCtx();
    this.ui = defaultUi();
    void this.updateWakeLock();
    this.render();
  }

  async openMenu(): Promise<void> {
    if (this.ctx.kind === 'game' && this.ctx.sandbox) {
      // Mode test : rien n'est sauvegardé, et la partie en cours de l'accueil n'est jamais touchée.
      const t = await modal('Menu', h('p', { class: 'muted' }, 'Mode test : rien n’est enregistré. Ta partie sauvegardée reste intacte.'), [
        { label: 'Règles', value: 'rules' },
        { label: 'Quitter le mode test', value: 'home', kind: 'primary' },
      ]);
      if (t === 'home') this.goHome();
      else if (t === 'rules') await modal('Règles du jeu', rulesContent(), [{ label: 'Compris', value: 'ok', kind: 'primary' }]);
      return;
    }
    // Salon d'une partie publiée : le bouton d'accueil annule la publication ou libère la place.
    if (this.ctx.kind === 'game' && this.ctx.mode === 'online' && this.ctx.sessions[this.ctx.viewer]?.phase === 'lobby') {
      await this.leaveLobby();
      return;
    }
    const v = await modal('Menu', h('p', { class: 'muted' }, 'La partie est sauvegardée automatiquement sur ce téléphone.'), [
      { label: 'Règles', value: 'rules' },
      { label: 'Abandonner', value: 'quit', kind: 'danger' },
      { label: 'Accueil', value: 'home', kind: 'primary' },
    ]);
    if (v === 'home') this.goHome();
    else if (v === 'rules') await modal('Règles du jeu', rulesContent(), [{ label: 'Compris', value: 'ok', kind: 'primary' }]);
    else if (v === 'quit') {
      if (await confirmBox('Abandonner la partie ?', 'La sauvegarde de cette partie sera effacée de ce téléphone.', 'Abandonner', true)) {
        this.dismissGuests('L’hôte a quitté la partie.');
        this.disposeCtx();
        this.closeOnline(350);
        this.clearSaved();
        this.goHome();
      }
    }
  }

  afterReady(session: PlayerSession): void {
    const ctx = this.ctx;
    if (ctx.kind !== 'game' || ctx.mode !== 'local') return;
    const other = ctx.sessions[(1 - session.state.me) as PlayerIndex]!;
    if (!other.state.ready) {
      ctx.viewer = other.state.me;
      ctx.handoff = other.state.me;
      ctx.handoffInfo = `${session.state.myName} a placé ses pièces. À toi !`;
      this.render();
    }
  }

  handoff(to: PlayerIndex): void {
    const ctx = this.ctx;
    if (ctx.kind !== 'game' || ctx.mode !== 'local') return;
    const target = ctx.sessions[to]!;
    const last = [...target.state.log].reverse().find((e) => e.by !== to);
    ctx.viewer = to;
    ctx.handoff = to;
    ctx.handoffInfo = last ? `${ctx.sessions[last.by]!.state.myName} : ${describeTurn(last, target)}` : null;
    this.ui = { ...defaultUi(), tab: 'shoot' };
    this.render();
  }

  endHandoff(): void {
    if (this.ctx.kind !== 'game') return;
    this.ctx.handoff = null;
    this.ctx.handoffInfo = null;
    this.render();
  }

  /** Revanche (hôte / joueur 0). `lobby` : revenir au salon pour changer les joueurs. */
  rematch(lobby = false, handicap = false): void {
    const ctx = this.ctx;
    if (ctx.kind !== 'game') return;
    if (ctx.sandbox) {
      void this.sandboxRestart(false); // mode test : on garde réserve pleine et robots
      return;
    }
    const host = ctx.sessions[0];
    if (!host) {
      toast('Seul l’hôte peut lancer la revanche.', 'warn');
      return;
    }
    // L'hôte (joueur 0) impose les réglages des sorts.
    // Avec désavantage : le gagnant joue avec des pièces en moins, tirées par l'hôte (voir game/handicap.ts).
    // Le mode des Réglages, s'il va avec les joueurs de la partie (Équipes : 4 en ligne), sinon Standard.
    if (!host.startNewGame(undefined, spellConfig(), lobby && ctx.mode === 'online', turnLimit(), resolveMode(gameModeSetting(), ctx.mode, host.playerCount), handicap) && handicap) {
      toast('Revanche avec désavantage impossible pour le moment.', 'warn');
      return;
    }
    this.ui = defaultUi();
    if (ctx.mode === 'local') {
      ctx.viewer = 0;
      ctx.handoff = 0;
      const hc = handicapSentence(host, false);
      ctx.handoffInfo = hc ? `Revanche avec désavantage ! ${hc}. Chacun replace ses pièces.` : 'Revanche ! Chacun replace ses pièces.';
    }
    this.render();
    if (ctx.mode !== 'online' && ctx.sessions[1]) this.showPairVersus(ctx.mode, host, ctx.sessions[1]); // une revanche est une nouvelle partie
  }

  // ---------- écran allumé pendant la partie ----------

  private async updateWakeLock(): Promise<void> {
    const want = this.ctx.kind === 'game' && document.visibilityState === 'visible';
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } };
    try {
      if (want && !this.wakeLock && nav.wakeLock) {
        const lock = await nav.wakeLock.request('screen');
        this.wakeLock = lock;
        // le système relâche le verrou quand l'app passe en arrière-plan
        lock.addEventListener?.('release', () => {
          if (this.wakeLock === lock) this.wakeLock = null;
        });
      } else if (!want && this.wakeLock) {
        await this.wakeLock.release();
        this.wakeLock = null;
      }
    } catch {
      this.wakeLock = null;
    }
  }
}

/** Texte court décrivant un coup (du point de vue de `session`, pour les noms). */
export function describeTurn(e: TurnEntry, session?: PlayerSession): string {
  if (e.action.kind === 'pass') return session?.state.sandbox ? 'passe son tour (mode test).' : 'a pris trop de temps, le tour passe.';
  if (isReflected(e.result)) {
    const t = reflectText(e, (i) => session?.nameOf(i) ?? `Joueur ${i + 1}`, session?.state.me);
    return `${t.charAt(0).toLowerCase()}${t.slice(1)}.`;
  }
  if (e.action.kind === 'shot' && e.result.kind === 'shot' && e.result.front !== undefined) return `${frontShotText(e.action.edge, e.result.front, e.result.ghosts).replace(/^Tir de face/, 'tir de face')}.`;
  if (e.action.kind === 'shot' && e.result.kind === 'shot' && !e.result.reflected) {
    const where = sameEdge(e.action.edge, e.result.exit) ? 'revient au départ' : `ressort en ${edgeLabel(e.result.exit)}`;
    const hit = e.result.colors.length ? `touché ${e.result.colors.map((c) => COLORS[c]?.name ?? c).join(', ')}` : 'rien touché';
    const ghost = ghostNote(e.result.ghosts);
    const warp = session && e.target === session.state.me ? e.secret?.warp : undefined; // Miroir truqué : la vraie sortie, pour moi seul
    return `tir ${edgeLabel(e.action.edge)}, ${where}, ${hit}${ghost ? `, ${ghost}` : ''}.${warp ? ` Miroir truqué : vraie sortie ${edgeLabel(warp.exit)}.` : ''}`;
  }
  if (e.result.kind === 'claim') {
    if (!e.result.ok) {
      if (session && isInsuredMiss(session.state.log, e.n)) return `déclaration fausse. Assurance : ${e.by === session.state.me ? 'tu rejoues' : `${session.nameOf(e.by)} rejoue`}.`;
      return 'déclaration fausse, tour perdu.';
    }
    if (e.result.shield && e.action.kind === 'claim') {
      const c = e.action.claim;
      const piece = `${COLORS[c.color]?.name ?? c.color} ${session?.catalog?.shapes[c.shape]?.name ?? c.shape}`;
      return `bouclier touché sur la pièce ${piece} ; le tour ${RULES.correctClaimPassesTurn ? 'passe' : 'reste à l’auteur'}.`;
    }
    if (e.result.admiral) return 'déclaration juste, vaisseau amiral coulé : éliminé !'; // mode Amiral
    if (e.result.eliminated) return 'déclaration juste, dernière pièce coulée : éliminé !';
    return RULES.correctClaimPassesTurn ? 'déclaration juste, pièce coulée ; le tour passe.' : 'déclaration juste, pièce coulée ; il rejoue.';
  }
  if (e.result.kind === 'spell' && e.result.countered) {
    if (session && e.target === session.state.me) return `a lancé ${spellName(e.result.spell)} sur toi : contré, il n’a rien appris.`;
    return 'contré par Contre-espionnage : ton sort n’a rien donné.';
  }
  if (e.result.kind === 'spell') return `sort : ${describeSpell(e, session?.catalog ?? null, undefined, session ? (i) => session.nameOf(i) : undefined, session?.state.me)}.`;
  return '';
}
