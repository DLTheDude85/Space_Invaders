/* =====================================================================
   SPACE INVADERS — script.js
   ---------------------------------------------------------------------
   What this file does (top to bottom):
     1. Settings + small helpers (storage, sound, vibration)
     2. Game state (ship, alien formation, bullets, shields, UFO)
     3. Building a wave
     4. Physics/rules: one call to step(dt) moves everything forward in time
     5. Drawing the battlefield on the <canvas> (all the art is drawn with code)
     6. Input: mouse, touch (drag) and keyboard
     7. Overlay card, HUD, scoreboard, buttons, and start-up

   Coordinates: the battlefield is a fixed "logical" size of 420 x 560 units.
   The canvas is scaled to fit the screen, so the same numbers work on
   a phone and on a desktop.

   How the game works: a block of aliens marches sideways, then drops a
   row each time it reaches an edge, getting faster as aliens are shot.
   Aliens shoot back. Four shields protect you but get chipped away by
   both sides. Clear every alien to finish the wave; if they reach your
   row, or you run out of lives, the game is over.
   ===================================================================== */
(() => {
  'use strict';

  /* ---------------------------------------------------------------
     1. SETTINGS
     --------------------------------------------------------------- */
  const W = 420, H = 560;            // logical battlefield size
  const SHIP_W = 34, SHIP_H = 16;    // player's ship
  const SHIP_Y = H - 50;             // ship's fixed height (top edge)
  const SHIP_SPEED = 2200;           // how fast the ship can chase your finger/mouse (units/second)
  const KEY_SPEED = 300;             // ship speed while a keyboard key is held
  const FIRE_COOLDOWN = 0.32;        // seconds between your shots
  const MAX_SHOTS = 3;               // your bullets allowed on screen at once
  const BULLET_SPEED = 520;          // your bullet speed
  const ENEMY_BULLET_SPEED = 230;    // alien bullet speed
  const INVULN_S = 1.6;              // seconds of protection (blinking) after you are hit

  // Alien formation: 8 columns. Each alien is AW x AH, placed on a grid of SPX x SPY.
  const COLS = 8, AW = 28, AH = 20, SPX = 40, SPY = 32, DROP = 16;
  const MARGIN = 10;                 // formation turns around when it gets this close to a side wall
  const TOP = 76;                    // where the first row starts

  // Shields: drawn from a text pattern ('#' = a block). Each block is CELL x CELL units and breaks in one hit.
  const CELL = 5;
  const SHIELD_PATTERN = [
    '..#######..',
    '.#########.',
    '###########',
    '###########',
    '####...####',
    '###.....###'
  ];
  const SHIELD_Y = H - 150;
  const SHIELD_COUNT = 4;

  // Difficulty: lives, alien speed multiplier, and how often aliens shoot (higher = more).
  const DIFFS = {
    easy:   { lives: 5, speed: 0.85, fire: 0.7, label: 'Easy' },
    normal: { lives: 3, speed: 1.0,  fire: 1.0, label: 'Normal' },
    hard:   { lives: 2, speed: 1.2,  fire: 1.4, label: 'Hard' }
  };

  // Points for each alien kind (row 0 = top row = hardest to reach = most points).
  const KIND_POINTS = [30, 20, 10];
  const KIND_COL = ['#ff6b9a', '#5ee6a8', '#ffcf8a'];     // alien colours by kind
  const COL = { ship: '#e8eefc', shipAccent: '#4f8cff', shield: '#2ea87a', bullet: '#ffffff', enemyBullet: '#ff8a8a', ufo: '#e5484d', text: '#cdd7f1' };

  /* ---------------------------------------------------------------
     Tiny helpers
     --------------------------------------------------------------- */
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Safe localStorage wrapper: private browsing or blocked storage must never break the game.
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  };

  // Build a DOM element in one line: el('div','cls','text').
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  /* ---------------------------------------------------------------
     SOUND — made with the Web Audio API (no sound files needed).
     The AudioContext is created lazily on the first tap/click, because
     browsers only allow audio after a user gesture.
     --------------------------------------------------------------- */
  let actx = null;
  let soundOn = true;
  function audio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  // Play one short beep: freq (Hz), dur (s), options for wave type, volume, delay and pitch slide.
  function tone(freq, dur, o = {}) {
    if (!soundOn) return;
    const a = audio(); if (!a) return;
    const t0 = a.currentTime + (o.delay || 0);
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, o.slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(o.vol || 0.08, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(a.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }
  const sfx = {
    shoot()   { tone(900, 0.09, { type: 'square', vol: 0.05, slide: 300 }); },
    kill()    { tone(260, 0.12, { type: 'sawtooth', vol: 0.08, slide: 70 }); },
    hurt()    { tone(160, 0.4, { type: 'sawtooth', vol: 0.1, slide: 40 }); },
    ufo()     { tone(700, 0.1, { type: 'sine', vol: 0.05, slide: 900 }); },                 // UFO whoop while it flies
    ufoHit()  { [800, 1000, 1300].forEach((f, i) => tone(f, 0.08, { type: 'sine', delay: i * 0.06, vol: 0.09 })); },
    shield()  { tone(120, 0.05, { type: 'triangle', vol: 0.06 }); },
    wave()    { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, { type: 'triangle', delay: i * 0.1, vol: 0.1 })); },
    over()    { [330, 262, 196, 147].forEach((f, i) => tone(f, 0.2, { type: 'triangle', delay: i * 0.14, vol: 0.09 })); }
  };
  // Short vibration on phones that support it (ignored elsewhere).
  const buzz = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };
  // Unlock audio on the very first touch/click.
  document.addEventListener('pointerdown', () => audio(), { once: true });

  /* ---------------------------------------------------------------
     Saved data: your choices (difficulty, sound) and the scoreboard.
     Best scores are kept separately for each difficulty.
     --------------------------------------------------------------- */
  const prefs = Object.assign({ diff: 'normal', sound: true }, store.get('invaders-prefs', {}));
  const data  = Object.assign({ best: {}, games: 0, bestWave: 0 }, store.get('invaders-data', {}));
  if (!DIFFS[prefs.diff]) prefs.diff = 'normal';
  if (!data.best || typeof data.best !== 'object') data.best = {};     // protects against odd saved data
  for (const k of Object.keys(DIFFS)) data.best[k] = Number(data.best[k]) || 0;
  data.games = Number(data.games) || 0; data.bestWave = Number(data.bestWave) || 0;
  soundOn = prefs.sound !== false;
  const savePrefs = () => store.set('invaders-prefs', prefs);
  const saveData  = () => store.set('invaders-data', data);
  const diff = () => DIFFS[prefs.diff];

  /* ---------------------------------------------------------------
     2. GAME STATE
     status: 'ready' (menu card) · 'playing' · 'paused' · 'clear' (wave finished) · 'over'
     --------------------------------------------------------------- */
  const S = {
    status: 'ready',
    score: 0, wave: 1, lives: 3,
    ship: { x: W / 2, target: W / 2, cool: 0, invuln: 0 },     // x = centre of the ship
    aliens: [],            // each: {c, r, kind, alive}
    gx: 0, gy: TOP, dir: 1,// formation's top-left corner, and its direction (1 right, -1 left)
    total: 0, alive: 0,    // how many aliens this wave started with / still alive
    shots: [],             // your bullets: {x, y}
    bombs: [],             // alien bullets: {x, y}
    shields: [],           // every shield block: {x, y, alive}
    ufo: null,             // the bonus saucer: {x, dir, pts} or null
    ufoTimer: 15,          // seconds until the next saucer
    enemyTimer: 1.5,       // seconds until the next alien shot
    parts: [], popups: [], // sparks and floating score text
    anim: 0,               // clock for the alien "leg" animation
    shake: 0,
    firing: false,         // is a finger/mouse button held? (auto-fire)
    pausedFrom: 'playing'
  };
  const keys = { dir: 0, fire: false };   // keyboard: -1 left / 0 / 1 right, and whether Space is held

  /* ---------------------------------------------------------------
     3. BUILDING A WAVE
     --------------------------------------------------------------- */
  function buildShields() {
    S.shields = [];
    const w = SHIELD_PATTERN[0].length * CELL;
    const gap = (W - SHIELD_COUNT * w) / (SHIELD_COUNT + 1);
    for (let i = 0; i < SHIELD_COUNT; i++) {
      const x0 = gap + i * (w + gap);
      SHIELD_PATTERN.forEach((row, ry) => {
        for (let cx = 0; cx < row.length; cx++) {
          if (row[cx] === '#') S.shields.push({ x: x0 + cx * CELL, y: SHIELD_Y + ry * CELL, alive: true });
        }
      });
    }
  }

  // Create a fresh formation. Later waves have more rows (up to 5) and start a little lower.
  function buildWave(n) {
    const rows = Math.min(5, 3 + Math.min(n, 2));          // wave 1 = 4 rows, wave 2+ = 5 rows
    S.aliens = [];
    for (let r = 0; r < rows; r++) {
      const kind = r === 0 ? 0 : (r <= 2 ? 1 : 2);          // top row kind 0 (30 pts), middle kind 1 (20), bottom kind 2 (10)
      for (let c = 0; c < COLS; c++) S.aliens.push({ c, r, kind, alive: true });
    }
    S.total = S.alive = S.aliens.length;
    S.gx = (W - (COLS * SPX - (SPX - AW))) / 2;              // centred
    S.gy = TOP + Math.min(n - 1, 4) * 12;
    S.dir = 1;
    S.shots.length = 0; S.bombs.length = 0;
    S.ufo = null; S.ufoTimer = rnd(12, 20);
    S.enemyTimer = 1.4;
  }

  /* ---------------------------------------------------------------
     4. RULES + PHYSICS
     --------------------------------------------------------------- */
  const alienX = a => S.gx + a.c * SPX;
  const alienY = a => S.gy + a.r * SPY;

  // Burst of sparks at (x,y) in a colour.
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(40, 200);
      S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rnd(0.25, 0.6), max: 0.6, color });
    }
  }
  function addScore(n, x, y) {
    S.score += n;
    S.popups.push({ x, y, text: '+' + n, life: 0.8 });
    updateHud();
  }

  // The player fires one bullet (if the cooldown is over and not too many are already flying).
  function fire() {
    if (S.status !== 'playing' || S.ship.cool > 0 || S.shots.length >= MAX_SHOTS) return;
    S.shots.push({ x: S.ship.x, y: SHIP_Y - 4 });
    S.ship.cool = FIRE_COOLDOWN;
    sfx.shoot();
  }

  // Aliens speed up as their numbers drop (up to ~3.4x faster for the last one), and with the wave number.
  function alienSpeed() {
    const left = S.alive / S.total;
    return (26 + S.wave * 4) * diff().speed * (1 + 2.4 * (1 - left));
  }

  // An alien shoots: pick a random column that still has aliens, and fire from its lowest alien.
  function alienShoot() {
    const lowest = {};
    for (const a of S.aliens) if (a.alive && (!lowest[a.c] || a.r > lowest[a.c].r)) lowest[a.c] = a;
    const list = Object.values(lowest);
    if (!list.length) return;
    // Bias toward the column above the player half the time, so standing still is risky.
    let pick = list[Math.floor(Math.random() * list.length)];
    if (Math.random() < 0.5) pick = list.reduce((best, a) => Math.abs(alienX(a) + AW / 2 - S.ship.x) < Math.abs(alienX(best) + AW / 2 - S.ship.x) ? a : best, list[0]);
    S.bombs.push({ x: alienX(pick) + AW / 2, y: alienY(pick) + AH });
  }

  // Kill the shield block (if any) that overlaps the point/box. Returns true if one was destroyed.
  function hitShield(x, y, hw, hh) {
    for (const s of S.shields) {
      if (s.alive && x + hw > s.x && x - hw < s.x + CELL && y + hh > s.y && y - hh < s.y + CELL) {
        s.alive = false; sfx.shield();
        burst(s.x + CELL / 2, s.y + CELL / 2, COL.shield, 3);
        return true;
      }
    }
    return false;
  }

  // The player was hit by an alien bullet.
  function playerHit() {
    S.lives--; S.shake = 0.3;
    sfx.hurt(); buzz(80);
    burst(S.ship.x, SHIP_Y + 6, '#ffffff', 22);
    S.bombs.length = 0;
    updateHud();
    if (S.lives <= 0) { finishGame(); return; }
    S.ship.invuln = INVULN_S;
  }

  // Advance the game by dt seconds. Called ~60 times per second while playing.
  function step(dt) {
    if (S.status !== 'playing') return;
    S.anim += dt;

    /* --- your ship --- */
    if (keys.dir) S.ship.target = clamp(S.ship.target + keys.dir * KEY_SPEED * dt, 0, W);
    const half = SHIP_W / 2;
    const want = clamp(S.ship.target, half, W - half), d = want - S.ship.x, mx = SHIP_SPEED * dt;
    S.ship.x = clamp(S.ship.x + (Math.abs(d) <= mx ? d : Math.sign(d) * mx), half, W - half);
    if (S.ship.cool > 0) S.ship.cool -= dt;
    if (S.ship.invuln > 0) S.ship.invuln -= dt;
    if (S.firing || keys.fire) fire();                        // holding = auto-fire

    /* --- alien formation moves sideways; at an edge it drops one row and turns around --- */
    let minX = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const a of S.aliens) if (a.alive) {
      minX = Math.min(minX, alienX(a)); maxX = Math.max(maxX, alienX(a) + AW); maxY = Math.max(maxY, alienY(a) + AH);
    }
    S.gx += S.dir * alienSpeed() * dt;
    if (S.dir > 0 && maxX + S.dir * alienSpeed() * dt > W - MARGIN) { S.gx -= (maxX + alienSpeed() * dt) - (W - MARGIN); S.dir = -1; S.gy += DROP; }
    else if (S.dir < 0 && minX - alienSpeed() * dt < MARGIN) { S.gx += MARGIN - (minX - alienSpeed() * dt); S.dir = 1; S.gy += DROP; }

    // Aliens crush any shield block they touch; if they reach your row the game is over.
    for (const a of S.aliens) if (a.alive) {
      const ax = alienX(a), ay = alienY(a);
      if (ay + AH > SHIELD_Y - 2) for (const s of S.shields) if (s.alive && ax < s.x + CELL && ax + AW > s.x && ay < s.y + CELL && ay + AH > s.y) s.alive = false;
      if (ay + AH >= SHIP_Y - 2) { S.lives = 0; updateHud(); finishGame(); return; }
    }

    /* --- alien shooting --- */
    S.enemyTimer -= dt;
    if (S.enemyTimer <= 0) {
      const maxBombs = Math.min(6, 2 + S.wave);
      if (S.bombs.length < maxBombs) alienShoot();
      S.enemyTimer = rnd(0.45, 1.1) / (diff().fire * (1 + 0.07 * S.wave));
    }

    /* --- bonus saucer --- */
    S.ufoTimer -= dt;
    if (!S.ufo && S.ufoTimer <= 0 && S.alive > 4) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      S.ufo = { x: dir > 0 ? -30 : W + 30, dir, pts: [50, 100, 150, 300][Math.floor(Math.random() * 4)], beep: 0 };
    }
    if (S.ufo) {
      S.ufo.x += S.ufo.dir * 90 * dt;
      S.ufo.beep -= dt; if (S.ufo.beep <= 0) { sfx.ufo(); S.ufo.beep = 0.35; }
      if (S.ufo.x < -40 || S.ufo.x > W + 40) { S.ufo = null; S.ufoTimer = rnd(15, 25); }
    }

    /* --- your bullets (2 sub-steps so they can't skip through thin things) --- */
    for (let i = S.shots.length - 1; i >= 0; i--) {
      const b = S.shots[i];
      let gone = false;
      for (let k = 0; k < 2 && !gone; k++) {
        b.y -= BULLET_SPEED * dt / 2;
        if (b.y < 0) { gone = true; break; }
        if (hitShield(b.x, b.y, 1.5, 5)) { gone = true; break; }
        // saucer
        if (S.ufo && Math.abs(b.x - S.ufo.x) < 18 && Math.abs(b.y - 44) < 10) {
          sfx.ufoHit(); addScore(S.ufo.pts, S.ufo.x, 44); burst(S.ufo.x, 44, COL.ufo, 20);
          S.ufo = null; S.ufoTimer = rnd(15, 25); gone = true; break;
        }
        // aliens
        for (const a of S.aliens) {
          if (!a.alive) continue;
          const ax = alienX(a), ay = alienY(a);
          if (b.x > ax - 1 && b.x < ax + AW + 1 && b.y > ay && b.y < ay + AH) {
            a.alive = false; S.alive--; gone = true;
            sfx.kill(); buzz(8);
            burst(ax + AW / 2, ay + AH / 2, KIND_COL[a.kind], 12);
            addScore(KIND_POINTS[a.kind], ax + AW / 2, ay);
            break;
          }
        }
      }
      if (gone) S.shots.splice(i, 1);
    }
    if (S.alive <= 0) { waveCleared(); return; }

    /* --- alien bullets --- */
    for (let i = S.bombs.length - 1; i >= 0; i--) {
      const b = S.bombs[i];
      let gone = false;
      for (let k = 0; k < 2 && !gone; k++) {
        b.y += ENEMY_BULLET_SPEED * dt / 2;
        if (b.y > H) { gone = true; break; }
        if (hitShield(b.x, b.y, 2, 5)) { gone = true; break; }
        if (S.ship.invuln <= 0 && b.y > SHIP_Y && b.y < SHIP_Y + SHIP_H && Math.abs(b.x - S.ship.x) < SHIP_W / 2) {
          gone = true; playerHit(); if (S.status !== 'playing') return; break;
        }
      }
      if (gone && S.bombs[i] === b) S.bombs.splice(i, 1);
    }
  }

  // Particles, popups and screen shake keep animating in every state (cheap).
  function stepFx(dt) {
    for (let i = S.parts.length - 1; i >= 0; i--) {
      const p = S.parts[i];
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life <= 0) S.parts.splice(i, 1);
    }
    for (let i = S.popups.length - 1; i >= 0; i--) {
      const p = S.popups[i];
      p.life -= dt; p.y -= 28 * dt;
      if (p.life <= 0) S.popups.splice(i, 1);
    }
    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt);
  }

  /* ---------------------------------------------------------------
     Game flow: wave cleared, game over
     --------------------------------------------------------------- */
  function waveCleared() {
    S.status = 'clear';
    S.shots.length = 0; S.bombs.length = 0; S.ufo = null;
    S.firing = false; keys.fire = false;
    const bonus = S.lives * 25;                           // bonus for lives you kept
    S.score += bonus;
    if (S.wave > data.bestWave) { data.bestWave = S.wave; saveData(); }
    sfx.wave(); updateHud(); updateStats(); updateButtons();
    showOverlay('Wave ' + S.wave + ' cleared! 🎉', ['Score: ' + S.score, 'Life bonus: +' + bonus], [{ label: 'Next wave', fn: nextWave }]);
  }
  function nextWave() {
    if (S.status !== 'clear') return;
    S.wave++;
    buildWave(S.wave); buildShields();                    // shields are rebuilt every wave
    S.ship.invuln = 1;
    S.status = 'playing';
    hideOverlay(); updateHud(); updateButtons(); startLoop();
  }
  function finishGame() {
    S.status = 'over';
    S.firing = false; keys.fire = false;
    data.games++;
    const newBest = S.score > data.best[prefs.diff];
    if (newBest) data.best[prefs.diff] = S.score;
    if (S.wave > data.bestWave) data.bestWave = S.wave;
    saveData(); sfx.over();
    updateHud(); updateStats(); updateButtons();
    showOverlay('Game over', [
      'Score: ' + S.score + (newBest && S.score > 0 ? ' — new best! 🎉' : ''),
      'You reached wave ' + S.wave + '.'
    ], [{ label: 'Play again', fn: () => newGame(true) }]);
    startLoop();                                           // lets the last sparks finish
  }

  /* ---------------------------------------------------------------
     5. DRAWING
     The canvas is resized to fit its wrapper, and scaled by devicePixelRatio
     so lines stay crisp on retina/phone screens. In tests (no canvas support) ctx is null and we skip drawing.
     --------------------------------------------------------------- */
  const canvas = $('board');
  const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
  let scale = 1;       // canvas pixels per logical unit
  // A fixed field of tiny stars (positions generated once from simple maths, so they never move or flicker).
  const STARS = Array.from({ length: 50 }, (_, i) => ({ x: (i * 97) % W, y: (i * 61 + (i * i) % 17) % (H - 60), r: i % 5 === 0 ? 1.4 : 0.8 }));

  function resize() {
    const wrap = $('boardWrap');
    const cssW = wrap.clientWidth || 420;
    const cssH = Math.round(cssW * H / W);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    scale = canvas.width / W;
    draw();
  }

  // Filled rounded rectangle helper (uses the current fillStyle).
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
  }

  // The three alien kinds, all drawn from simple shapes (x,y = top-left of the AW x AH box; f = animation frame 0/1).
  function drawAlien(kind, x, y, f) {
    ctx.fillStyle = KIND_COL[kind];
    const cx = x + AW / 2;
    if (kind === 0) {                       // kind 0: round "jellyfish" with dangling tentacles
      ctx.beginPath(); ctx.arc(cx, y + 9, 11, Math.PI, 0); ctx.lineTo(cx + 11, y + 13); ctx.lineTo(cx - 11, y + 13); ctx.closePath(); ctx.fill();
      for (let i = 0; i < 4; i++) ctx.fillRect(x + 4 + i * 6, y + 13, 3, 5 + (i + f) % 2 * 2);
    } else if (kind === 1) {                // kind 1: wide "beetle" with two antennae and wiggly legs
      roundRect(x + 3, y + 5, AW - 6, 10, 5);
      ctx.fillRect(x + 8, y + 1, 2, 5); ctx.fillRect(x + AW - 10, y + 1, 2, 5);
      const o = f ? 3 : 0;
      ctx.fillRect(x + 2 + o, y + 15, 4, 4); ctx.fillRect(x + AW - 6 - o, y + 15, 4, 4); ctx.fillRect(x + 11, y + 15, 6, 3);
    } else {                                // kind 2: "saucer-bug" — dome on a flat base with blinking feet
      ctx.beginPath(); ctx.arc(cx, y + 9, 8, Math.PI, 0); ctx.fill();
      roundRect(x + 1, y + 9, AW - 2, 6, 3);
      ctx.fillRect(x + 5, y + 15, 4, f ? 5 : 3); ctx.fillRect(x + AW - 9, y + 15, 4, f ? 3 : 5);
    }
    ctx.fillStyle = '#0b1220';              // eyes for every kind
    ctx.fillRect(cx - 6, y + 8, 3, 3); ctx.fillRect(cx + 3, y + 8, 3, 3);
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05080f'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (S.shake > 0) ctx.translate(rnd(-3, 3) * (S.shake / 0.3), rnd(-3, 3) * (S.shake / 0.3));

    // Stars.
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (const s of STARS) { ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill(); }

    // Shields.
    ctx.fillStyle = COL.shield;
    for (const s of S.shields) if (s.alive) ctx.fillRect(s.x, s.y, CELL, CELL);

    // Aliens (legs swap every half second of play).
    const f = Math.floor(S.anim * 2.5) % 2;
    for (const a of S.aliens) if (a.alive) drawAlien(a.kind, alienX(a), alienY(a), f);

    // Bonus saucer.
    if (S.ufo) {
      ctx.fillStyle = COL.ufo; ctx.beginPath(); ctx.ellipse(S.ufo.x, 44, 18, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffb3b3'; ctx.beginPath(); ctx.arc(S.ufo.x, 40, 7, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#fff'; for (let i = -1; i <= 1; i++) ctx.fillRect(S.ufo.x + i * 9 - 1.5, 45, 3, 3);
    }

    // Bullets.
    ctx.fillStyle = COL.bullet; for (const b of S.shots) ctx.fillRect(b.x - 1.5, b.y - 6, 3, 12);
    ctx.fillStyle = COL.enemyBullet; for (const b of S.bombs) { ctx.fillRect(b.x - 2, b.y - 6, 4, 12); }

    // Your ship (blinks while protected after a hit; hidden once the game is over).
    const blink = S.ship.invuln > 0 && Math.floor(S.ship.invuln * 10) % 2 === 0;
    if (S.status !== 'over' && !blink) {
      const sx = S.ship.x, sy = SHIP_Y;
      ctx.fillStyle = COL.ship;
      ctx.beginPath(); ctx.moveTo(sx, sy - 4); ctx.lineTo(sx + SHIP_W / 2, sy + SHIP_H); ctx.lineTo(sx - SHIP_W / 2, sy + SHIP_H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = COL.shipAccent; ctx.beginPath(); ctx.arc(sx, sy + 9, 4, 0, Math.PI * 2); ctx.fill();
    }

    // Sparks and floating score texts.
    for (const p of S.parts) { ctx.globalAlpha = clamp(p.life / p.max, 0, 1); ctx.fillStyle = p.color; ctx.fillRect(p.x - 2, p.y - 2, 4, 4); }
    ctx.globalAlpha = 1;
    ctx.font = '700 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffcf8a';
    for (const p of S.popups) { ctx.globalAlpha = clamp(p.life / 0.5, 0, 1); ctx.fillText(p.text, p.x, p.y); }
    ctx.globalAlpha = 1;

    // Faint ground line under the ship.
    ctx.fillStyle = '#1a2542'; ctx.fillRect(0, SHIP_Y + SHIP_H + 8, W, 2);
  }

  /* ---------------------------------------------------------------
     Animation loop. It only runs while something is moving, so the page uses no battery on a menu or when paused.
     --------------------------------------------------------------- */
  let raf = 0, lastT = 0;
  function frame(t) {
    raf = 0;
    const dt = Math.min(0.033, (t - lastT) / 1000 || 0);   // cap dt so a lag spike can't teleport things
    lastT = t;
    step(dt);
    stepFx(dt);
    draw();
    if (S.status === 'playing' || S.parts.length || S.popups.length || S.shake > 0) raf = requestAnimationFrame(frame);
  }
  function startLoop() {
    if (raf || !window.requestAnimationFrame) return;
    lastT = performance.now();
    raf = requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------
     6. INPUT
     --------------------------------------------------------------- */
  // Mouse hover or finger drag: the ship follows the pointer's x position.
  function pointerMove(e) {
    const r = canvas.getBoundingClientRect();
    S.ship.target = clamp((e.clientX - r.left) / r.width * W, 0, W);
    if (S.status !== 'playing') {                         // not running: snap the ship so it still follows
      S.ship.x = clamp(S.ship.target, SHIP_W / 2, W - SHIP_W / 2); draw();
    }
  }
  // Pressing (finger down / mouse button down) starts auto-fire; letting go stops it.
  canvas.addEventListener('pointerdown', e => {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    pointerMove(e);
    S.firing = true;
  });
  canvas.addEventListener('pointermove', pointerMove);
  const stopFiring = () => { S.firing = false; };
  canvas.addEventListener('pointerup', stopFiring);
  canvas.addEventListener('pointercancel', stopFiring);
  canvas.addEventListener('lostpointercapture', stopFiring);

  // Keyboard: ← → or A / D move; Space (hold) fires; P pauses.
  const KEYMAP = { arrowleft: -1, a: -1, arrowright: 1, d: 1 };
  document.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    // Space on a focused button should just press that button (avoids acting twice).
    if (k === ' ' && e.target.tagName === 'BUTTON') return;
    if (k === ' ') {
      e.preventDefault();
      if (S.status === 'ready') { startGame(); return; }
      keys.fire = true; return;
    }
    if (k === 'p') { e.preventDefault(); if (!e.repeat) togglePause(); return; }
    if (k === 'enter' && S.status === 'ready') { startGame(); return; }
    if (k in KEYMAP) { e.preventDefault(); keys.dir = KEYMAP[k]; }
  });
  document.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (k === ' ') keys.fire = false;
    // Only stop if the released key is the one currently driving (prevents sticking when two keys overlap).
    if (k in KEYMAP && keys.dir === KEYMAP[k]) keys.dir = 0;
  });
  // Pause automatically if the tab is hidden, so a phone call never costs a life.
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('blur', () => { keys.dir = 0; keys.fire = false; S.firing = false; });

  /* ---------------------------------------------------------------
     7. OVERLAY, HUD, SCOREBOARD, BUTTONS
     --------------------------------------------------------------- */
  const overlay = $('overlay');
  function hideOverlay() { overlay.hidden = true; overlay.textContent = ''; }
  // Show a card over the battlefield. buttons: [{label, fn, alt}]
  function showOverlay(title, lines, buttons) {
    overlay.textContent = '';
    overlay.appendChild(el('h3', '', title));
    lines.forEach(l => overlay.appendChild(el('p', '', l)));
    const row = el('div', 'row');
    buttons.forEach(b => {
      const btn = el('button', 'btn' + (b.alt ? ' alt' : ''), b.label);
      btn.addEventListener('click', b.fn);
      row.appendChild(btn);
    });
    overlay.appendChild(row);
    overlay.hidden = false;
  }

  function showReady() {
    const chips = el('div', 'chips');
    [diff().label, diff().lives + ' lives'].forEach(t => chips.appendChild(el('span', '', t)));
    showOverlay('Ready?', ['Drag to move your ship — hold your finger down to shoot. Hide behind the green shields!'], [{ label: 'Start', fn: startGame }]);
    overlay.insertBefore(chips, overlay.querySelector('p'));
  }
  function showPaused() {
    showOverlay('Paused', ['The aliens are holding their breath.'], [
      { label: 'Resume', fn: resumeGame },
      { label: 'New game', fn: () => newGame(false), alt: true }
    ]);
  }

  // Top tiles: score, wave, lives as hearts.
  function updateHud() {
    $('score').textContent = S.score;
    $('level').textContent = S.wave;
    $('lives').textContent = S.lives > 5 ? '♥ ×' + S.lives : ('♥'.repeat(Math.max(0, S.lives)) || '–');
  }
  // Saved scoreboard tiles.
  function updateStats() {
    const box = $('stats'); box.textContent = '';
    [['Best (' + diff().label + ')', data.best[prefs.diff]], ['Games', data.games], ['Best wave', data.bestWave]].forEach(([label, val]) => {
      const t = el('div', 'stat'); t.appendChild(el('span', '', label)); t.appendChild(el('b', '', String(val))); box.appendChild(t);
    });
  }
  // Button labels and the pressed state of the pickers.
  function updateButtons() {
    const labels = { ready: 'Start', playing: 'Pause', paused: 'Resume', clear: 'Next wave', over: 'Start' };
    $('startBtn').textContent = labels[S.status] || 'Start';
    $('hintText').textContent = 'Move the mouse or drag your finger to steer. Hold the mouse button or your finger down to shoot. Keyboard: ← → or A / D to move, hold Space to shoot, P = pause.';
    $('soundBtn').setAttribute('aria-pressed', String(soundOn));
    $('soundBtn').textContent = soundOn ? '🔊 Sound' : '🔇 Muted';
    document.querySelectorAll('#diffSeg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.diff === prefs.diff)));
  }

  /* ---------------------------------------------------------------
     Game flow
     --------------------------------------------------------------- */
  // Reset everything. If autoStart is true, begin playing right away; otherwise show the Ready card.
  function newGame(autoStart) {
    S.score = 0; S.wave = 1; S.lives = diff().lives;
    S.ship.x = S.ship.target = W / 2; S.ship.cool = 0; S.ship.invuln = 0;
    S.parts.length = 0; S.popups.length = 0; S.shake = 0; S.anim = 0;
    S.firing = false; keys.dir = 0; keys.fire = false;
    buildWave(1); buildShields();
    S.status = 'ready';
    updateHud(); updateButtons(); draw();
    if (autoStart) startGame(); else showReady();
  }
  function startGame() {
    audio(); hideOverlay();
    S.status = 'playing';
    updateButtons(); startLoop();
  }
  function pauseGame() {
    if (S.status !== 'playing') return;
    S.status = 'paused';
    S.firing = false; keys.dir = 0; keys.fire = false;
    updateButtons(); showPaused(); draw();
  }
  function resumeGame() {
    if (S.status !== 'paused') return;
    S.status = 'playing';
    hideOverlay(); updateButtons(); startLoop();
  }
  function togglePause() {
    if (S.status === 'paused') resumeGame();
    else pauseGame();
  }

  /* ---------------------------------------------------------------
     Button wiring
     --------------------------------------------------------------- */
  $('startBtn').addEventListener('click', () => {
    if (S.status === 'ready') startGame();
    else if (S.status === 'over') newGame(true);
    else if (S.status === 'clear') nextWave();
    else togglePause();
  });
  $('newBtn').addEventListener('click', () => newGame(false));
  $('soundBtn').addEventListener('click', () => {
    soundOn = !soundOn; prefs.sound = soundOn; savePrefs(); updateButtons();
    if (soundOn) sfx.shoot();
  });
  // Difficulty picker: changing it restarts the game (lives and speeds would no longer match).
  $('diffSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    prefs.diff = b.dataset.diff; savePrefs(); newGame(false); updateStats();
  });
  // Reset scoreboard (asks first so a stray tap can't wipe your record).
  $('resetScores').addEventListener('click', () => {
    if (!window.confirm('Reset your best scores, games played and best wave?')) return;
    for (const k of Object.keys(DIFFS)) data.best[k] = 0;
    data.games = data.bestWave = 0; saveData(); updateStats();
  });
  window.addEventListener('resize', resize);

  /* ---------------------------------------------------------------
     START-UP
     --------------------------------------------------------------- */
  updateStats();
  newGame(false);
  resize();
})();
