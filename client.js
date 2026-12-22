window.__ModuleLoader__.load({
  id: '@local/turn-sound',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // ---------------------------------------------------------------------
    // Settings store: browser-local preferences, observable like a Cordis
    // snapshot (stable reference between changes). Precedent: the shipped
    // client plugins persist UI preferences through localStorage.
    // ---------------------------------------------------------------------
    const STORAGE_KEY = 'dsh.turn-sound.settings';
    const DEFAULTS = { done: true, attention: true, volume: 0.7 };

    function loadSettings() {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw === null) return { ...DEFAULTS };
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULTS };
        return {
          done: typeof parsed.done === 'boolean' ? parsed.done : DEFAULTS.done,
          attention: typeof parsed.attention === 'boolean' ? parsed.attention : DEFAULTS.attention,
          volume: typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
            ? parsed.volume : DEFAULTS.volume,
        };
      } catch (error) {
        return { ...DEFAULTS };
      }
    }

    function createSettingsStore() {
      let state = loadSettings();
      const listeners = new Set();
      return {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        update(patch) {
          const next = { ...state, ...patch };
          if (next.done === state.done && next.attention === state.attention && next.volume === state.volume) return;
          state = next;
          try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
          } catch (error) {
            // Storage unavailable (private mode, quota): keep the live value.
          }
          for (const listener of listeners) listener();
        },
      };
    }

    // ---------------------------------------------------------------------
    // Audio: two-note completion chime and a higher double beep for requests
    // that need the user, synthesized with Web Audio (no audio assets).
    //
    // Browsers suspend AudioContexts in hidden tabs and block audio without
    // user activation. A sound triggered while the context is not running is
    // queued and replayed once audio becomes available (the context resumes,
    // the page becomes visible, or the user interacts again), so triggers are
    // never silently dropped. Queued sounds expire after PENDING_TTL_MS.
    // ---------------------------------------------------------------------
    const DONE_NOTES = [659.25, 987.77];
    const ATTENTION_NOTES = [1046.5, 1567.98];
    // Base peaks at 100% volume. Raised 2x after user feedback that the
    // original levels (0.22 / 0.25) were too quiet even at maximum, then ~3x
    // again on request; a limiter (see ensure) keeps >full-scale peaks clean.
    const DONE_PEAK = 1.3;
    const ATTENTION_PEAK = 1.4;
    const MIN_INTERVAL_MS = 300;
    const PENDING_TTL_MS = 5 * 60 * 1000;

    function createPlayer(store) {
      let audio = null;
      let limiter = null;
      let broken = false;
      let lastTest = 0;
      let flushing = false;
      const lastPlayed = { done: 0, attention: 0 };
      const queued = { done: 0, attention: 0 };
      const testTimers = new Set();

      function markBroken() {
        if (broken) return;
        broken = true;
        try {
          console.warn('[turn-sound] Audio is unavailable in this page; notification sounds will stay silent until the page reloads.');
        } catch (cause) {
          // Logging is best-effort.
        }
      }

      function resume() {
        if (!audio || audio.state !== 'suspended') return;
        try { audio.resume().catch(() => {}); } catch (cause) { /* ignore */ }
      }

      function onStateChange() {
        if (audio && audio.state === 'running') flush();
      }

      function ensure() {
        if (broken) return null;
        try {
          if (!audio) {
            const Ctor = window.AudioContext || window.webkitAudioContext;
            if (!Ctor) { markBroken(); return null; }
            audio = new Ctor();
            // Safety limiter: peaks above full scale are squared off instead of
            // hard-clipping, so the louder chimes stay clean at any volume.
            limiter = audio.createDynamicsCompressor();
            limiter.threshold.value = -1;
            limiter.knee.value = 0;
            limiter.ratio.value = 20;
            limiter.attack.value = 0.002;
            limiter.release.value = 0.06;
            limiter.connect(audio.destination);
            audio.addEventListener('statechange', onStateChange);
          }
          resume();
          return audio;
        } catch (cause) {
          markBroken();
          return null;
        }
      }

      function schedule(kind, notes, type, basePeak, noteDur, gap) {
        if (!audio || audio.state !== 'running') return false;
        const volume = store.getSnapshot().volume;
        if (volume <= 0) return false;
        try {
          const t0 = audio.currentTime + 0.005;
          notes.forEach((freq, index) => {
            const start = t0 + index * gap;
            const osc = audio.createOscillator();
            const gain = audio.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, start);
            const peak = Math.min(basePeak * volume, 2);
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + noteDur);
            osc.connect(gain);
            gain.connect(limiter || audio.destination);
            osc.start(start);
            osc.stop(start + noteDur + 0.05);
          });
          return true;
        } catch (cause) {
          // A failed playback must never break the status listener.
          return false;
        }
      }

      // Replay queued sounds once audio is available and the page is visible.
      // A request needing the user wins over the completion chime; at most one
      // sound plays per flush. Only the sound that actually played is removed
      // from the queue, so a second queued kind (or a failed playback) survives
      // for the next wake instead of being silently dropped.
      function flush() {
        if (flushing) return;
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        flushing = true;
        try {
          const now = Date.now();
          const fresh = (kind) => queued[kind] !== 0 && now - queued[kind] <= PENDING_TTL_MS;
          const play = fresh('attention') ? 'attention' : (fresh('done') ? 'done' : null);
          if (play === null) return;
          const played = play === 'attention'
            ? schedule('attention', ATTENTION_NOTES, 'triangle', ATTENTION_PEAK, 0.09, 0.13)
            : schedule('done', DONE_NOTES, 'sine', DONE_PEAK, 0.16, 0.11);
          if (played) queued[play] = 0;
        } finally {
          flushing = false;
        }
      }

      function notes(kind, notes, type, basePeak, noteDur, gap, force) {
        const now = Date.now();
        if (!force && now - lastPlayed[kind] < MIN_INTERVAL_MS) return;
        const ac = ensure();
        if (!ac) return;
        if (ac.state !== 'running') {
          // Suspended (hidden tab, autoplay policy): queue and retry when
          // audio becomes available instead of dropping the sound.
          queued[kind] = now;
          lastPlayed[kind] = now;
          resume();
          return;
        }
        // Hidden (minimized/backgrounded) windows have their output suppressed
        // by the browser even while the context reports 'running'; queue so the
        // sound replays when the page becomes visible again.
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
          queued[kind] = now;
          lastPlayed[kind] = now;
          resume();
          return;
        }
        const volume = store.getSnapshot().volume;
        if (volume <= 0) return;
        lastPlayed[kind] = now;
        schedule(kind, notes, type, basePeak, noteDur, gap);
      }

      return {
        ensure,
        // Resume audio and replay anything queued; safe to call on gestures
        // and visibility changes.
        wake() {
          const ac = ensure();
          if (!ac) return;
          if (ac.state === 'running') {
            flush();
            return;
          }
          // resume() completes asynchronously; replay the queue once the
          // context actually reaches 'running' (the statechange listener also
          // flushes; this closes the ordering gap and surfaces failures).
          try {
            ac.resume().then(() => {
              if (audio === ac && ac.state === 'running') flush();
            }).catch((error) => {
              try {
                console.warn('[turn-sound] AudioContext resume failed:', error);
              } catch (cause) {
                // Logging is best-effort.
              }
            });
          } catch (cause) {
            // A failed resume must never break the gesture listener.
          }
        },
        playDone: (force) => notes('done', DONE_NOTES, 'sine', DONE_PEAK, 0.16, 0.11, force),
        playAttention: (force) => notes('attention', ATTENTION_NOTES, 'triangle', ATTENTION_PEAK, 0.09, 0.13, force),
        // Preview both sounds regardless of the per-event toggles; the
        // volume slider still applies so the user hears the configured level.
        test() {
          const now = Date.now();
          if (now - lastTest < 800) return;
          lastTest = now;
          const ac = ensure();
          if (!ac) return;
          const play = () => {
            notes('done', DONE_NOTES, 'sine', DONE_PEAK, 0.16, 0.11, true);
            const timer = setTimeout(() => {
              testTimers.delete(timer);
              notes('attention', ATTENTION_NOTES, 'triangle', ATTENTION_PEAK, 0.09, 0.13, true);
            }, 650);
            testTimers.add(timer);
          };
          if (ac.state === 'running') play();
          else {
            // The click provides activation; resume first so both notes play.
            try { ac.resume().then(play).catch(() => {}); } catch (cause) { /* ignore */ }
          }
        },
        dispose() {
          for (const timer of testTimers) clearTimeout(timer);
          testTimers.clear();
          if (audio) {
            audio.removeEventListener('statechange', onStateChange);
            audio.close().catch(() => {});
          }
          audio = null;
        },
      };
    }

    // ---------------------------------------------------------------------
    // Settings row in General Settings > Notifications. Markup and tokens
    // follow the shipped settings rows and Switch primitive (classes renamed
    // under the ts- prefix); the stylesheet rides with the row so unmounting
    // removes it.
    // ---------------------------------------------------------------------
    const CSS = `
.ts-row{display:flex;align-items:center;justify-content:space-between;gap:24px;box-sizing:border-box;padding:16px 0}
.ts-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.ts-title{color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}
.ts-desc{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.ts-controls{display:flex;flex-direction:column;gap:10px;align-items:flex-end;flex-shrink:0}
.ts-field{display:flex;align-items:center;gap:10px}
.ts-fieldLabel{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:18px;white-space:nowrap}
.ts-volumeValue{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;min-width:36px;text-align:right;font-variant-numeric:tabular-nums}
.ts-range{width:140px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.ts-button{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;height:36px;min-width:90px;max-width:280px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;white-space:nowrap}
@media (hover:hover){.ts-button:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.ts-button:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.ts-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}
.ts-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary)}
.ts-switch:disabled{cursor:default;opacity:0.5}
.ts-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.ts-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-label-primary-foreground);transition:transform 120ms ease}
.ts-switch[aria-checked='false'] .ts-switch-thumb{background:var(--dsw-alias-switch-thumb)}
.ts-switch[aria-checked='true'] .ts-switch-thumb{transform:translateX(16px)}
`;

    function Switch({ checked, onChange, label, disabled = false }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        'aria-label': label,
        disabled,
        className: 'ts-switch',
        onClick: () => { onChange(!checked); },
      }, h('span', { className: 'ts-switch-thumb' }));
    }

    function SoundSettingsRow({ t, useSettings, setSetting, testSounds }) {
      const done = useSettings((state) => state.done);
      const attention = useSettings((state) => state.attention);
      const volume = useSettings((state) => state.volume);
      const percent = Math.round(volume * 100);
      return h('div', { className: 'ts-row' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        h('div', { className: 'ts-text' },
          h('div', { className: 'ts-title' }, t('rowTitle')),
          h('p', { className: 'ts-desc' }, t('rowDescription'))),
        h('div', { className: 'ts-controls' },
          h('div', { className: 'ts-field' },
            h('span', { className: 'ts-fieldLabel' }, t('doneLabel')),
            h(Switch, { checked: done, label: t('doneLabel'), onChange: (next) => setSetting({ done: next }) })),
          h('div', { className: 'ts-field' },
            h('span', { className: 'ts-fieldLabel' }, t('attentionLabel')),
            h(Switch, { checked: attention, label: t('attentionLabel'), onChange: (next) => setSetting({ attention: next }) })),
          h('div', { className: 'ts-field' },
            h('span', { className: 'ts-fieldLabel' }, t('volumeLabel')),
            h('input', {
              type: 'range',
              className: 'ts-range',
              min: 0,
              max: 100,
              step: 5,
              value: percent,
              'aria-label': t('volumeLabel'),
              onChange: (event) => setSetting({ volume: Number(event.target.value) / 100 }),
            }),
            h('span', { className: 'ts-volumeValue' }, percent + '%')),
          h('div', { className: 'ts-field' },
            h('button', {
              type: 'button',
              className: 'ts-button',
              disabled: percent === 0,
              onClick: testSounds,
            }, t('test')))));
    }

    // ---------------------------------------------------------------------
    // Locale copy for the settings row.
    // ---------------------------------------------------------------------
    const NS = 'turnSound';
    const dictionaries = {
      en: {
        rowTitle: 'Notification sounds',
        rowDescription: 'Plays a short chime when an answer finishes or when your input is needed. The test plays both sounds.',
        doneLabel: 'Play when an answer finishes',
        attentionLabel: 'Play when input is needed',
        volumeLabel: 'Volume',
        test: 'Test sound',
      },
      ja: {
        rowTitle: '通知音',
        rowDescription: '解答が完了したときや、あなたの入力が必要なときに短い音を鳴らします。テストでは両方の音を鳴らします。',
        doneLabel: '解答が完了したときに鳴らす',
        attentionLabel: '入力が必要なときに鳴らす',
        volumeLabel: '音量',
        test: 'テスト音を再生',
      },
    };

    return {
      inject: ['uiSession', 'uiSession.sessionStatus', 'slots', 'locale'],
      apply(ctx) {
        const store = createSettingsStore();
        const player = createPlayer(store);
        const previous = new Map();

        // Pre-warm the audio context as early as possible, and resume + replay
        // queued sounds on user gestures and when the page becomes visible, so
        // autoplay policies and hidden-tab suspension do not silently swallow
        // notifications.
        const unlock = () => { player.wake(); };
        const onVisibility = () => {
          if (document.visibilityState === 'visible') player.wake();
        };
        document.addEventListener('pointerdown', unlock, true);
        document.addEventListener('keydown', unlock, true);
        document.addEventListener('visibilitychange', onVisibility);
        // Returning from another window does not always fire visibilitychange,
        // so resume audio and replay the queue on window focus as well.
        window.addEventListener('focus', unlock);
        player.ensure();

        function reconcile(play) {
          const snapshot = ctx.uiSession.sessionStatus.getSnapshot();
          const seen = new Set();
          let done = false;
          let attention = false;
          for (const [id, status] of snapshot) {
            seen.add(id);
            const before = previous.get(id);
            if (play && before !== undefined) {
              if (before.running === true && status.running === false) done = true;
              const pending = status.pendingInteraction;
              if (pending !== undefined && pending !== before.pending) attention = true;
            }
            previous.set(id, { running: status.running, pending: status.pendingInteraction });
          }
          for (const id of previous.keys()) if (!seen.has(id)) previous.delete(id);
          if (!play) return;
          const settings = store.getSnapshot();
          // One sound per status change; a request needing the user wins.
          if (attention && settings.attention) player.playAttention();
          else if (done && settings.done) player.playDone();
        }

        ctx.effect(() => {
          // Seed existing state silently; only later transitions notify.
          reconcile(false);
          const stop = ctx.uiSession.sessionStatus.subscribe(() => reconcile(true));
          return () => {
            stop();
            document.removeEventListener('pointerdown', unlock, true);
            document.removeEventListener('keydown', unlock, true);
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('focus', unlock);
            player.dispose();
          };
        }, 'turn-sound: session status sounds');

        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'turn-sound: dictionaries');

        ctx.slots.inject('settings.general.group.notifications.item', () =>
          ctx.slots.register({
            name: 'settings.general.group.notifications.item',
            id: 'turn-sound',
            order: 10,
            locale: NS,
            inject: () => ({
              hooks: { settings: store },
              setSetting: (patch) => store.update(patch),
              testSounds: () => player.test(),
            }),
          }, SoundSettingsRow));
      },
    };
  },
});
