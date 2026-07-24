/* ═══════════════════════════════════════════════════════════════════════
   calitrack-lowambition.js
   Low-Ambition mode + reminders + UI, self-initializing.

   Shrinks a session to 3 moves · 1 set · ~5 min and changes the win from
   "finished the workout" to "showed up at all" (attendance streak with a
   weekly freeze). Purely additive — remove the one script tag in index.html
   to fully disable.

   Integrated against CaliTrack's real source:
     - state object is the global `S`; persist is the global `save()`.
     - Today card anchors to #la-today-anchor (a stable div that renderToday()
       never wipes); Data card appends to #page-data.
     - LA.session() returns {id,name,sets,target} to match workout.js's shape.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── CONFIG ──────────────────────────────────────────────────────────── */
  const CONFIG = {
    todayAnchor:  '#la-today-anchor',   // stable div in page-today (see index.html)
    dataAnchor:   '#page-data',         // Data screen container
    deloadPromptDays: 3                 // after N missed days, offer easy mode (0 = off)
  };

  /* ── Persistence: own key + mirror into host `S` so backup captures it ── */
  const KEY = 'ct_lowamb';
  const STORE = {
    d: null,
    load() {
      if (this.d) return this.d;
      try { this.d = JSON.parse(localStorage.getItem(KEY)) || {}; }
      catch (e) { this.d = {}; }
      // adopt whatever a previous import restored onto S
      if (!this.d.cfg && typeof S !== 'undefined' && S && S.lowAmb) this.d = S.lowAmb;
      return this.d;
    },
    save() {
      try { localStorage.setItem(KEY, JSON.stringify(this.d)); } catch (e) {}
      // mirror into host app state (global `S`) so JSON export/import captures it
      if (typeof S !== 'undefined' && S) {
        S.lowAmb = this.d;
        if (typeof save === 'function') save();
      }
    }
  };
  const TODAY = () => new Date().toISOString().slice(0, 10);
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };

  /* ═══════════════════ LOW-AMBITION CORE ═══════════════════ */
  const LA = {
    ensure() {
      const s = STORE.load();
      if (!s.cfg) {
        s.cfg = {
          on: false,
          pool: ['Push-ups', 'Squats', 'Sit-ups'],
          sets: 1, capMinutes: 5,
          streak: 0, best: 0, lastDone: null,
          freezesLeft: 1, freezeWeek: null, log: {}
        };
        STORE.save();
      }
      if (!s.reminder) {
        s.reminder = { enabled: false, time: '18:00', lastShown: null };
        STORE.save();
      }
      this._refillFreeze();
      return s;
    },
    cfg() { return this.ensure().cfg; },
    rem() { return this.ensure().reminder; },

    toggle(force) {
      const c = this.cfg();
      c.on = (force === undefined) ? !c.on : !!force;
      STORE.save(); UI.renderToday(); UI.renderData();
      toast(c.on ? '🟢 Low-ambition mode on' : 'Back to full mode');
      return c.on;
    },
    isOn() { return this.cfg().on; },

    _weekKey(d = new Date()) {
      const t = new Date(d); t.setHours(0, 0, 0, 0);
      t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7));
      const w1 = new Date(t.getFullYear(), 0, 4);
      const wk = 1 + Math.round(((t - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
      return t.getFullYear() + '-W' + wk;
    },
    _refillFreeze() {
      const c = STORE.load().cfg; if (!c) return;
      const wk = this._weekKey();
      if (c.freezeWeek !== wk) { c.freezeWeek = wk; c.freezesLeft = 1; STORE.save(); }
    },
    _reconcile() {
      const c = this.cfg(); if (!c.lastDone) return;
      const gap = Math.round((new Date(TODAY()) - new Date(c.lastDone)) / 864e5);
      if (gap <= 1) return;
      const missed = gap - 1; this._refillFreeze();
      if (missed <= c.freezesLeft) c.freezesLeft -= missed;
      else c.streak = 0;
      STORE.save();
    },

    markDone(tier = 'floor') {
      const c = this.cfg(); const t = TODAY(); this._reconcile();
      if (c.log[t]) { if (tier === 'full') c.log[t] = 'full'; STORE.save(); return c.streak; }
      c.log[t] = tier; c.streak += 1; c.best = Math.max(c.best, c.streak); c.lastDone = t;
      STORE.save(); UI.renderToday(); toast('✅ Logged — streak safe');
      return c.streak;
    },

    nudge() {
      const c = this.cfg(); this._reconcile(); const t = TODAY();
      if (c.log[t]) return '✅ Done today — streak safe.';
      const missed = c.lastDone && Math.round((new Date(t) - new Date(c.lastDone)) / 864e5) >= 2;
      if (missed) return "Don't miss twice — just 1 set counts today.";
      if (c.streak > 0) return `🔥 ${c.streak}-day streak. One set keeps it alive.`;
      return `Just ${c.sets} set of ${c.pool.length} moves. ~${c.capMinutes} min.`;
    },

    // Consecutive missed days based on the app's real workout history
    // (S.streakData maps completed-workout dates -> true). Returns
    // { missed, since } where `since` is the last completed date (or null).
    daysMissed() {
      const sd = (typeof S !== 'undefined' && S && S.streakData) || null;
      if (!sd) return { missed: 0, since: null };
      const today = new Date(TODAY());
      for (let i = 1; i <= 365; i++) {
        const d = new Date(today); d.setDate(d.getDate() - i);
        const ds = d.toISOString().slice(0, 10);
        if (sd[ds]) return { missed: i - 1, since: ds };
      }
      return { missed: 0, since: null };  // no history to compare against
    },

    // After N missed days, offer to switch into easy mode (once per absence).
    maybePromptDeload(days) {
      if (!days) return;
      const c = this.cfg();
      if (c.on) return;                        // already easy — nothing to offer
      const { missed, since } = this.daysMissed();
      if (missed < days || !since) return;
      if (c.deloadPromptSeen === since) return; // already asked this absence
      UI.showDeloadPrompt(missed);
    },
    _dismissDeload(accept) {
      const c = this.cfg();
      const { since } = this.daysMissed();
      c.deloadPromptSeen = since;              // don't re-ask until they train again
      STORE.save();
      UI.closeDeloadPrompt();
      if (accept) this.toggle(true);
    },

    // Matches workout.js exercise shape {id,name,sets,target}; ids are stable
    // per pool slot so set-logging keys stay consistent across renders.
    session() {
      const c = this.cfg();
      return c.pool.map((name, i) => ({
        id: 'la' + (i + 1),
        name,
        sets: c.sets,
        target: 'a few reps short of failure'
      }));
    },

    // Manual test hook — forces the missed-days prompt regardless of the
    // real streak/seen guards. Surfaced via the ?ladev=1 test button.
    previewDeloadPrompt() { UI.showDeloadPrompt(this.daysMissed().missed || 3); }
  };
  // Show the test affordance only when the app is opened with ?ladev=1
  const DEV = (() => { try { return new URLSearchParams(location.search).has('ladev'); } catch (e) { return false; } })();

  /* ═══════════════════ REMINDERS ═══════════════════ */
  const Notify = {
    async enable() {
      const r = LA.rem();
      if (!('Notification' in window)) { toast('Notifications not supported here'); return false; }
      let p = Notification.permission;
      if (p === 'default') p = await Notification.requestPermission();
      if (p !== 'granted') { toast('Enable notifications in settings'); return false; }
      r.enabled = true; STORE.save(); this.scheduleTimed(); toast('🔔 Reminders on');
      UI.renderData(); return true;
    },
    disable() { LA.rem().enabled = false; STORE.save(); UI.renderData(); },

    async _fire(body) {
      const r = LA.rem(); r.lastShown = TODAY(); STORE.save();
      const reg = navigator.serviceWorker && await navigator.serviceWorker.ready;
      const opts = { body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'ct-nudge', data: { url: './index.html' } };
      if (reg) reg.showNotification('CaliTrack', opts);
      else if (Notification.permission === 'granted') new Notification('CaliTrack', opts);
    },

    catchUpOnOpen() {
      const r = LA.rem(); if (!r.enabled) return;
      const c = LA.cfg(); const t = TODAY();
      if (r.lastShown === t || (c.log && c.log[t])) return;
      if (this._nowHM() < r.time) return;
      this._fire(LA.nudge());
    },

    scheduleTimed() {
      const r = LA.rem(); if (!r.enabled) return;
      clearTimeout(this._t);
      const [h, m] = r.time.split(':').map(Number);
      const now = new Date(); const at = new Date(now); at.setHours(h, m, 0, 0);
      if (at <= now) return;
      this._t = setTimeout(() => {
        const c = LA.cfg();
        if (LA.rem().enabled && !(c.log && c.log[TODAY()])) this._fire(LA.nudge());
      }, at - now);
    },
    _nowHM() { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  };

  /* ═══════════════════ UI (self-injecting) ═══════════════════ */
  const UI = {
    _styleInjected: false,
    injectStyle() {
      if (this._styleInjected) return; this._styleInjected = true;
      // Uses the app's own theme tokens (--surface/--surface2/--border/--text/
      // --muted/--teal) so the cards follow the dark/light theme toggle.
      const css = `
      #la-data-card *,#la-today-card *{box-sizing:border-box}
      #la-data-card input[type=time]{-webkit-appearance:none;appearance:none;box-sizing:border-box;width:100%;max-width:100%;min-width:0}
      #la-data-card input[type=time]::-webkit-date-and-time-value{margin:0;text-align:left}
      .la-card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px;margin:12px 0;color:var(--text)}
      .la-head{display:flex;justify-content:space-between;align-items:center}
      .la-title{font-weight:800;letter-spacing:.5px;color:var(--text)}
      .la-streak{color:var(--teal);font-weight:700}
      .la-sub{color:var(--muted);font-size:13px;margin:8px 0 12px}
      .la-btn{width:100%;padding:12px;border:0;border-radius:12px;color:#fff;font-weight:700;cursor:pointer}
      .la-btn.done{background:var(--surface2);color:var(--muted)}
      .la-btn:not(.done){background:var(--teal)}
      .la-notif{display:flex;gap:11px;align-items:flex-start;background:var(--surface2);border:1px solid var(--border);border-radius:14px;padding:11px 12px;margin-top:8px}
      .la-nic{width:34px;height:34px;border-radius:9px;flex:none;background:linear-gradient(140deg,var(--teal),#0f7a66);display:flex;align-items:center;justify-content:center;font-size:18px}
      .la-ntxt{font-size:13px;color:var(--text);margin-top:2px;line-height:1.35}
      .la-modal-ov{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.55)}
      .la-modal{background:var(--surface);border:1px solid var(--border);color:var(--text);border-radius:18px;padding:22px;max-width:340px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.4)}
      .la-modal-emoji{font-size:34px;line-height:1;margin-bottom:10px}
      .la-modal-title{font-weight:800;font-size:18px;letter-spacing:.3px;margin-bottom:8px}
      .la-modal-body{color:var(--muted);font-size:14px;line-height:1.5;margin-bottom:18px}
      .la-modal-body b{color:var(--text)}
      .la-modal-actions{display:flex;flex-direction:column;gap:9px}
      .la-modal-primary{width:100%;padding:13px;border:0;border-radius:12px;background:var(--teal);color:#fff;font-weight:700;font-size:15px;cursor:pointer}
      .la-modal-ghost{width:100%;padding:11px;border:0;border-radius:12px;background:transparent;color:var(--muted);font-weight:600;font-size:14px;cursor:pointer}`;
      const el = document.createElement('style'); el.textContent = css; document.head.appendChild(el);
    },

    renderToday() {
      const host = document.querySelector(CONFIG.todayAnchor);
      if (!host) return;
      let card = host.querySelector('#la-today-card');
      if (!card) { card = document.createElement('div'); card.id = 'la-today-card'; host.insertBefore(card, host.firstChild); }
      const c = LA.cfg(); const done = !!c.log[TODAY()];
      card.className = 'la-card';
      card.innerHTML = `
        <div class="la-head">
          <div class="la-title">🟢 LOW-AMBITION</div>
          <div class="la-streak">🔥 ${c.streak}</div>
        </div>
        <div class="la-sub">${LA.nudge()}</div>
        <button class="la-btn${done ? ' done' : ''}"
          onclick="LA.markDone('floor')">${done ? '✅ Logged today' : 'Did 1 set → count it'}</button>`;
      card.style.display = LA.isOn() ? '' : 'none';   // only show in easy mode
    },

    renderData() {
      const host = document.querySelector(CONFIG.dataAnchor);
      if (!host) return;
      let card = host.querySelector('#la-data-card');
      if (!card) { card = document.createElement('div'); card.id = 'la-data-card'; card.style.padding = '0 16px 12px'; host.appendChild(card); }
      const c = LA.cfg(); const r = LA.rem();
      card.innerHTML = `
        <div style="font-size:10px;color:var(--muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:9px">Low-ambition</div>
        <div class="la-card" style="margin:0">
          <div class="la-head">
            <div><div style="font-weight:600">Easy mode</div>
              <div class="la-sub" style="margin:2px 0 0">3 moves · 1 set · ~5 min</div></div>
            <button class="ios-toggle ${c.on ? 'on' : ''}" onclick="LA.toggle()" aria-label="Toggle easy mode"></button>
          </div>
          <div style="height:1px;background:var(--border);margin:14px 0"></div>
          <div class="la-head">
            <div><div style="font-weight:600">🔔 Daily nudge</div>
              <div class="la-sub" style="margin:2px 0 0">Reminder if you haven't trained</div></div>
            <button class="ios-toggle ${r.enabled ? 'on' : ''}" onclick="${r.enabled ? 'Notify.disable()' : 'Notify.enable()'}" aria-label="Toggle reminder"></button>
          </div>
          ${r.enabled ? `
          <div style="margin-top:12px">
            <div style="font-size:10px;color:var(--muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:6px">Remind me at</div>
            <input type="time" value="${r.time}" onchange="Notify.setTime(this.value)"
              style="-webkit-appearance:none;appearance:none;box-sizing:border-box;display:block;width:100%;max-width:100%;min-width:0;margin:0;background:var(--surface2);border:1px solid var(--border);color:var(--text);border-radius:10px;padding:11px 12px;font-size:15px">
            <div class="la-notif"><div class="la-nic">💪</div>
              <div><div style="font-size:12px;font-weight:700">CaliTrack</div>
              <div class="la-ntxt">${LA.nudge()}</div></div></div>
            <div class="la-sub" style="margin-top:12px">💡 On iPhone, add CaliTrack to your Home Screen for reminders to work.</div>
          </div>` : ''}
          ${DEV ? `
          <div style="height:1px;background:var(--border);margin:14px 0"></div>
          <button class="la-modal-ghost" style="text-align:left;color:var(--teal);font-weight:700"
            onclick="LA.previewDeloadPrompt()">🧪 Preview missed-days prompt</button>` : ''}
        </div>`;
    }
    ,

    showDeloadPrompt(missed) {
      if (document.getElementById('la-deload-modal')) return;
      const ov = document.createElement('div');
      ov.className = 'la-modal-ov'; ov.id = 'la-deload-modal';
      const dayWord = missed === 1 ? 'day' : 'days';
      ov.innerHTML = `
        <div class="la-modal" role="dialog" aria-modal="true">
          <div class="la-modal-emoji">🟢</div>
          <div class="la-modal-title">You've missed ${missed} ${dayWord} in a row</div>
          <div class="la-modal-body">Want to turn on <b>Easy mode</b>? It's built to keep you
            motivated by shrinking the daily workout to <b>1 set to failure</b> of the 3 core
            exercises — push-ups, sit-ups and squats.</div>
          <div class="la-modal-actions">
            <button class="la-modal-primary" onclick="LA._dismissDeload(true)">Turn on Easy mode</button>
            <button class="la-modal-ghost" onclick="LA._dismissDeload(false)">Not now</button>
          </div>
        </div>`;
      // dismiss (as "not now") when tapping the backdrop
      ov.addEventListener('click', (e) => { if (e.target === ov) LA._dismissDeload(false); });
      document.body.appendChild(ov);
    },
    closeDeloadPrompt() {
      const ov = document.getElementById('la-deload-modal');
      if (ov) ov.remove();
    }
  };
  Notify.setTime = function (v) { LA.rem().time = v; STORE.save(); this.scheduleTimed(); UI.renderData(); };

  /* ═══════════════════ BOOT ═══════════════════ */
  function boot() {
    LA.ensure();
    UI.injectStyle();
    LA.maybePromptDeload(CONFIG.deloadPromptDays);
    UI.renderToday();
    UI.renderData();
    Notify.catchUpOnOpen();
    Notify.scheduleTimed();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { Notify.catchUpOnOpen(); Notify.scheduleTimed(); UI.renderToday(); }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // expose for inline onclick handlers + workout.js hook
  window.LA = LA; window.Notify = Notify; window.CaliLowAmbUI = UI;
})();
