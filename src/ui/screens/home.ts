import { h, icon, modal } from '../dom';
import { ICONS, icon3d, logo3dSvg, type Icon3dName } from '../icons';
import { activeStyle, loadStyles } from '../../game/gameStyles';
import { loadHistory } from '../../game/history';
import { store } from '../storage';
import { claimRuleText } from './game';
import { tutorialBanner, tutorialEntry } from './tutorial';
import { profileHomeBlock } from './profileHome';
import { onlineHomeBlock } from './online';
import type { App } from '../app';
import '../polish.css';
import '../gameStyles.css';

export function rulesContent(): HTMLElement {
  return h(
    'div',
    { class: 'rules' },
    h('p', null, 'Chaque joueur cache ses pièces sur sa grille, de 10 × 10 cases en général (colonnes A à J, lignes 1 à 10). Tous les joueurs (2 à 4) ont le même jeu de pièces, choisi par celui qui crée la partie ; le jeu fixe aussi la taille de la grille, de 6 × 6 à 14 × 14.'),
    h('p', null, 'À ton tour, tire un laser depuis un bord : une colonne par le haut ou le bas, ou une ligne par la gauche ou la droite.'),
    h(
      'ul',
      null,
      h('li', null, 'Case vide : le laser la traverse.'),
      h('li', null, 'Face plate (carré, barre, L, ou côtés de l’angle droit d’un triangle) : il revient par où il est entré.'),
      h('li', null, 'Diagonale d’un triangle (le miroir) : il tourne à 90°. Un grand triangle a une longue diagonale : le laser y rebondit où qu’il l’atteigne.'),
      h('li', null, 'On annonce où il ressort, et les couleurs touchées dans l’ordre.'),
    ),
    h('p', null, `Au lieu de tirer, tu peux déclarer une pièce adverse (couleur, forme et toutes ses cases). ${claimRuleText()} À deux, le premier qui coule toutes les pièces adverses gagne.`),
    h('p', null, 'À 3 ou 4 joueurs, chacun joue pour soi : à ton tour, tu choisis la grille d’un adversaire et tu tires ou déclares dessus. Les tours tournent entre les joueurs encore en jeu. Un joueur dont toutes les pièces sont coulées est éliminé (il suit la fin de la partie). Le dernier à flot gagne. Les tirs et déclarations sont vus de tous ; un sort visé n’est détaillé qu’au lanceur et à la cible.'),
  );
}

export function renderHome(app: App): HTMLElement {
  const resume = app.savedGameSummary();
  const historyCount = loadHistory(store).games.length;
  const styles = loadStyles(store);
  const nameInput = h('input', {
    id: 'name',
    class: 'input',
    type: 'text',
    maxlength: 20,
    autocomplete: 'given-name',
    value: app.myName(),
    placeholder: 'Ton prénom',
    oninput: (e: Event) => app.setMyName((e.target as HTMLInputElement).value),
  });

  /** Grand bouton de menu, avec une icône 3D ; `tile` : carte carrée en grille de deux. */
  const big = (label: string, sub: string, ic: Icon3dName, onclick: () => void, kind = 'secondary', tile = false) =>
    h('button', { class: `menu-btn btn-${kind}${tile ? ' tile' : ''}`, onclick }, icon3d(ic), h('span', { class: 'menu-text' }, h('strong', null, label), h('small', null, sub)));
  const tiles = (...items: (HTMLElement | null)[]) => h('div', { class: 'home-tiles' }, ...items);

  return h(
    'main',
    { class: 'screen home' },
    h(
      'header',
      { class: 'hero' },
      heroScene(),
      h('div', { class: 'logo', 'aria-hidden': 'true', html: logoSvg() }),
      h('div', { class: 'hero-text' }, h('h1', { class: 'brand' }, 'Boatbattle'), h('p', { class: 'tagline' }, 'Bataille navale aux lasers et miroirs')),
    ),
    h('label', { class: 'field name-field' }, h('span', null, 'Ton prénom'), nameInput),
    resume ? big('Reprendre ma partie', resume, 'play', () => app.resume(), 'primary') : null,
    ...onlineHomeBlock(app, !resume),
    tutorialBanner(app),
    ...profileHomeBlock(app),
    h('h2', { class: 'section-title' }, 'Sur ce téléphone'),
    tiles(
      big('Se passer le téléphone', 'Deux joueurs, chacun son tour', 'phone', () => app.startLocal(), 'secondary', true),
      big('S’entraîner contre un robot', 'Le robot tire au hasard', 'robot', () => app.startBot(), 'secondary', true),
    ),
    h('h2', { class: 'section-title' }, 'Défis et souvenirs'),
    tiles(
      big('Puzzle du jour', 'La même grille cachée pour tout le monde', 'target', () => app.openPuzzle(), 'secondary', true),
      big('Historique', historyCount === 0 ? 'Aucune partie terminée pour l’instant' : `${historyCount} partie${historyCount > 1 ? 's' : ''} terminée${historyCount > 1 ? 's' : ''}, à revoir coup par coup`, 'scroll', () => app.openHistory(), 'secondary', true),
    ),
    ...tutorialEntry(app),
    h('h2', { class: 'section-title' }, 'Réglages'),
    big('Réglages', 'Thème, niveau des effets, réactions émojis', 'gear', () => app.openSettings()),
    h('h2', { class: 'section-title' }, 'Styles de partie'),
    tiles(
      big('Créer un style de partie', 'Mode, sorts, pièces, chrono', 'wand', () => app.openStyles(true), 'secondary', true),
      big('Mes styles de partie', `${styles.styles.length} style${styles.styles.length > 1 ? 's' : ''} · actif : ${activeStyle(styles).name}`, 'shapes', () => app.openStyles(), 'secondary', true),
    ),
    h(
      'div',
      { class: 'home-small' },
      h('button', { class: 'btn btn-ghost', onclick: () => app.startSandbox() }, icon(ICONS.wand), 'Mode test'),
      h('button', { class: 'btn btn-ghost', onclick: () => modal('Règles du jeu', rulesContent(), [{ label: 'Compris', value: 'ok', kind: 'primary' }]) }, icon(ICONS.book), 'Règles du jeu'),
    ),
    h('p', { class: 'footnote' }, 'Aucun compte. Un point de rencontre met les téléphones en relation, puis ils se parlent directement (chaque invité est relié à l’hôte, qui relaie). Le placement de tes pièces ne quitte jamais ton téléphone.'),
  );
}

/** Fond animé discret de l'accueil : deux rangées de vagues qui dérivent et un rayon laser qui balaie (CSS, transform seulement). */
function heroScene(): HTMLElement {
  const wave = '<svg viewBox="0 0 480 18" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg"><path d="M0 9Q30 0 60 9T120 9T180 9T240 9T300 9T360 9T420 9T480 9V18H0Z" fill="currentColor"/></svg>';
  return h(
    'div',
    { class: 'hero-scene', 'aria-hidden': 'true' },
    h('div', { class: 'hero-waves w1', html: wave }),
    h('div', { class: 'hero-waves w2', html: wave }),
    h('span', { class: 'hero-beam' }),
  );
}

/** Logo : un écu doré en relief, un navire, un miroir et le fil du laser. */
export function logoSvg(): string {
  return logo3dSvg();
}
