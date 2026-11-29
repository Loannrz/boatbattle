import { afterEach, describe, expect, it, vi } from 'vitest';
import { notesFor, playSound, soundDuration, soundForEvents, unlockAudio, type SoundKind } from './sound';

const KINDS: SoundKind[] = ['shot', 'hit', 'sunk', 'win'];

afterEach(() => vi.unstubAllGlobals());

describe('sons synthétisés', () => {
  it.each(KINDS)('« %s » : notes valides, courtes et à volume bas', (kind) => {
    const notes = notesFor(kind);
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(n.freq).toBeGreaterThan(20);
      expect(n.freq).toBeLessThan(5000);
      if (n.to !== undefined) expect(n.to).toBeGreaterThan(20);
      expect(n.at).toBeGreaterThanOrEqual(0);
      expect(n.dur).toBeGreaterThan(0.02);
      expect(n.gain).toBeGreaterThan(0);
      expect(n.gain).toBeLessThanOrEqual(0.2);
    }
    expect(soundDuration(kind)).toBeLessThanOrEqual(1);
  });

  it('notesFor rend une copie : la table d’origine ne peut pas être abîmée', () => {
    notesFor('shot')[0].freq = 1;
    expect(notesFor('shot')[0].freq).toBe(880);
  });

  it('la victoire monte, le tir descend', () => {
    const win = notesFor('win').map((n) => n.freq);
    expect([...win].sort((a, b) => a - b)).toEqual(win);
    const shot = notesFor('shot')[0];
    expect(shot.to!).toBeLessThan(shot.freq);
  });

  it('choix du son : coulée > touche > tir, la secousse seule ne sonne pas', () => {
    expect(soundForEvents(['shot', 'hit', 'sunk'])).toBe('sunk');
    expect(soundForEvents(['shot', 'hit'])).toBe('hit');
    expect(soundForEvents(['hit', 'impact'])).toBe('hit');
    expect(soundForEvents(['shot'])).toBe('shot');
    expect(soundForEvents(['impact'])).toBeNull();
    expect(soundForEvents([])).toBeNull();
  });

  it('aucun contexte audio avant un geste : rien ne se joue, rien ne plante', () => {
    const data = new Map<string, string>([['bb.fx.sounds', 'on']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: () => undefined, removeItem: () => undefined });
    expect(() => playSound('win')).not.toThrow();
  });

  it('option « Sons » éteinte (défaut) : aucun contexte n’est créé', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    const Ctor = vi.fn();
    vi.stubGlobal('window', { AudioContext: Ctor });
    expect(unlockAudio()).toBe(false);
    expect(Ctor).not.toHaveBeenCalled();
  });

  it('option « Sons » allumée : le contexte n’est créé que par unlockAudio (donc après un geste)', () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'bb.fx.sounds' ? 'on' : null), setItem: () => undefined, removeItem: () => undefined });
    const resume = vi.fn();
    const Ctor = vi.fn(function (this: Record<string, unknown>) {
      this.state = 'suspended';
      this.resume = resume;
    });
    vi.stubGlobal('window', { AudioContext: Ctor });
    expect(Ctor).not.toHaveBeenCalled();
    expect(unlockAudio()).toBe(true);
    expect(Ctor).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalled();
    expect(unlockAudio()).toBe(true);
    expect(Ctor).toHaveBeenCalledTimes(1);
  });
});

describe('déverrouillage audio sur téléphone', () => {
  it('écoute pointerup / touchend / click / keydown (pas pointerdown), réessaie resume() à chaque geste et se détache une fois « running »', async () => {
    vi.resetModules();
    const { armAudioUnlock } = await import('./sound');
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'bb.fx.sounds' ? 'on' : null), setItem: () => undefined, removeItem: () => undefined });
    const handlers = new Map<string, () => void>();
    vi.stubGlobal('document', {
      addEventListener: (ev: string, fn: () => void) => void handlers.set(ev, fn),
      removeEventListener: (ev: string, fn: () => void) => void (handlers.get(ev) === fn && handlers.delete(ev)),
    });
    let created = 0;
    let resumes = 0;
    const acceptAt = 3; // le 3e resume() réussit seulement
    const Ctor = vi.fn(function (this: { state: string; resume: () => Promise<void> }) {
      created++;
      this.state = 'suspended';
      this.resume = () => {
        resumes++;
        if (resumes >= acceptAt) this.state = 'running';
        return Promise.resolve();
      };
    });
    vi.stubGlobal('window', { AudioContext: Ctor });
    armAudioUnlock();
    expect([...handlers.keys()].sort()).toEqual(['click', 'keydown', 'pointerup', 'touchend']);
    expect(created).toBe(0); // rien hors geste
    handlers.get('pointerup')!();
    expect(created).toBe(1);
    expect(resumes).toBe(1);
    expect(handlers.size).toBe(4); // pas encore « running » : on garde les écouteurs
    handlers.get('touchend')!();
    expect(resumes).toBe(2);
    expect(handlers.size).toBe(4);
    handlers.get('click')!();
    expect(resumes).toBe(3); // le contexte passe « running » : les écouteurs sont retirés
    expect(handlers.size).toBe(0);
    expect(created).toBe(1);
  });
});

