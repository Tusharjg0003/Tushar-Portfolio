/**
 * main.js  ·  Tushar Jaggi Portfolio
 * ─────────────────────────────────────────────────────────────────────────────
 * Scroll-driven video frame sequence using HTML5 Canvas + GSAP ScrollTrigger.
 *
 * Architecture
 * ────────────
 *  1. Preloader  — fetches all 240 frames into Image objects before GSAP starts
 *  2. Canvas     — DPR-aware renderer with object-fit: cover logic
 *  3. Timeline   — single GSAP timeline (8 virtual "seconds") scrubbed by scroll
 *     • Frame proxy  → drives canvas drawing via onUpdate
 *     • Intro overlay → fades out at t = 0.3
 *     • Card 1 (Data Architect)       → t = 1.0 – 2.85
 *     • Card 2 (Simulations)          → t = 3.0 – 4.85
 *     • Card 3 (Interactive Web)      → t = 5.0 – 6.85
 *     • Card 4 (Get In Touch / CTA)   → t = 7.0   (stays visible)
 *  4. Progress bar → updated on every scroll tick
 *  5. Pointer events → toggled per-card so links are only clickable when shown
 */

(function () {
  'use strict';

  /* Prevent the browser from restoring the previous scroll position on reload.
     Must run before DOMContentLoaded so it takes effect before any layout. */
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }
  window.scrollTo(0, 0);

  /* ─── Constants ────────────────────────────────────────────────────────── */

  const TOTAL_FRAMES = 192;

  /**
   * Returns the relative path for a frame by its 0-based index.
   * Index 0 → "frames/ezgif-frame-001.jpg"
   * Index 239 → "frames/ezgif-frame-240.jpg"
   */
  const frameSrc = (index) =>
    `frames/frame_${String(index + 1).padStart(4, '0')}.webp`;

  /* ─── DOM References ───────────────────────────────────────────────────── */

  const $loader         = document.getElementById('loader');
  const $loaderBar      = document.getElementById('loader-bar');
  const $loaderPct      = document.getElementById('loader-pct');
  const $loaderTrack    = document.querySelector('.loader-track');
  const $splash         = document.getElementById('splash');
  const $splashBtn      = document.getElementById('splash-btn');
  const $canvas         = document.getElementById('frame-canvas');
  const $progressFill   = document.getElementById('scroll-progress-fill');
  const $nextBtn        = document.getElementById('next-btn');

  const ctx             = $canvas.getContext('2d', { alpha: false });

  /* ─── State ────────────────────────────────────────────────────────────── */

  /** Pre-loaded Image objects indexed 0 – 239 */
  const images = new Array(TOTAL_FRAMES);

  /** The 0-based index of the frame currently drawn on canvas */
  let currentFrameIndex = 0;

  /* ═══════════════════════════════════════════════════════════════════════════
     CANVAS — native-resolution renderer
     ─────────────────────────────────────────────────────────────────────────
     The canvas pixel dimensions are set to the frame's NATURAL resolution
     (e.g. 1920 × 1080).  drawImage uses a 1:1 copy — zero software resampling.
     Any display scaling to fit the viewport is delegated to the browser's GPU
     compositor via CSS, which uses hardware-accelerated bilinear filtering and
     is far higher quality than canvas 2D software scaling.
  ═══════════════════════════════════════════════════════════════════════════ */

  /**
   * Sizes the canvas to the frame's native pixel dimensions, then sets the
   * CSS dimensions so it fits inside the viewport (object-fit: contain logic).
   * Must be called on init and whenever the window is resized.
   */
  function resizeCanvas() {
    // Use the first already-loaded frame to determine native dimensions.
    // Falls back to a temporary viewport-sized canvas before images arrive.
    const refImg = images.find((img) => img && img.naturalWidth > 0);

    if (!refImg) {
      // Temporary placeholder — will be corrected once the first frame loads
      $canvas.width  = window.innerWidth;
      $canvas.height = window.innerHeight;
      $canvas.style.width  = `${window.innerWidth}px`;
      $canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }

    const nw = refImg.naturalWidth;
    const nh = refImg.naturalHeight;

    // Canvas pixel dimensions = frame's native resolution (1:1, no DPR multiply)
    $canvas.width  = nw;
    $canvas.height = nh;

    // CSS: scale to fit the viewport, preserving aspect ratio.
    // The browser GPU compositor handles this — no canvas software involved.
    const scale = Math.min(window.innerWidth / nw, window.innerHeight / nh);
    $canvas.style.width  = `${Math.round(nw * scale)}px`;
    $canvas.style.height = `${Math.round(nh * scale)}px`;

    // No context transform needed — canvas coords are native pixels
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    renderFrame(currentFrameIndex);
  }

  /**
   * Copies a single frame onto the canvas at 1:1 pixel mapping.
   * No scaling, no cropping — zero software resampling.
   *
   * @param {number} index  0-based frame index (0 – 239)
   */
  function renderFrame(index) {
    const img = images[index];
    if (!img || !img.naturalWidth) return;

    ctx.clearRect(0, 0, $canvas.width, $canvas.height);

    // 1:1 draw — one source pixel → one canvas pixel
    ctx.drawImage(img, 0, 0);

    currentFrameIndex = index;
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     PRELOADER — loads all frames into memory before animation starts
  ═══════════════════════════════════════════════════════════════════════════ */

  /**
   * Kicks off parallel loading of all 240 frames.
   *
   * @param {function(number): void} onProgress  Called with 0 – 1 as each
   *                                             image resolves (or errors).
   * @param {function(): void}       onComplete   Called once every frame has
   *                                             settled (loaded or errored).
   */
  function preloadImages(onProgress, onComplete) {
    let settledCount = 0;

    function onSettle() {
      settledCount += 1;
      onProgress(settledCount / TOTAL_FRAMES);
      if (settledCount === TOTAL_FRAMES) {
        onComplete();
      }
    }

    for (let i = 0; i < TOTAL_FRAMES; i++) {
      const img   = new Image();
      img.onload  = onSettle;
      img.onerror = onSettle; // count failures to prevent hang
      img.src     = frameSrc(i);
      images[i]   = img;
    }
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     CARD POINTER-EVENTS — enable links only when a card is actually visible
  ═══════════════════════════════════════════════════════════════════════════ */

  /**
   * Adds/removes the .is-active class on each card based on the virtual
   * playhead position (in seconds, 0 – 8).
   *
   * @param {number} t  Virtual playhead in seconds
   */
  function syncCardPointerEvents(t) {
    toggleActive('card-1',  t >= 1.0  && t < 2.85);
    toggleActive('card-2',  t >= 3.0  && t < 4.85);
    toggleActive('card-3',  t >= 5.0  && t < 6.85);
    toggleActive('project-group-a', t >= 7.5  && t < 9.5);
    toggleActive('project-group-b', t >= 10.0 && t < 12.5);
    toggleActive('card-11', t >= 13.0);
  }

  function toggleActive(id, active) {
    document.getElementById(id).classList.toggle('is-active', active);
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     GSAP SCROLL SEQUENCE
  ═══════════════════════════════════════════════════════════════════════════ */

  function initScrollSequence() {
    gsap.registerPlugin(ScrollTrigger);

    // Reveal canvas now that we're ready to play
    $canvas.style.opacity = '1';
    renderFrame(0);

    // Reveal UI chrome
    gsap.to(['#site-header', '#scroll-progress-track'], { opacity: 1, duration: 0.5, ease: 'power1.out' });
    gsap.to($nextBtn, { opacity: 1, duration: 0.5, ease: 'power1.out', pointerEvents: 'auto' });
    $nextBtn.style.pointerEvents = 'auto';

    /* ── Initial states ────────────────────────────────────────────────── */
    gsap.set('.glass-card:not(.glass-card--dark)', { opacity: 0, y: 30 });
    gsap.set('#project-group-a', { opacity: 0, y: 40 });
    gsap.set('#intro-overlay', { opacity: 1 });
    gsap.set('#top-light',     { opacity: 0 });
    gsap.set('#work-label',    { opacity: 0 });

    /* ── Pre-inject scan overlays into project group ───────────────────── */
    addScanOverlays(document.getElementById('project-group-a'));

    /* ── Lock scroll during button phases ──────────────────────────────── */
    document.documentElement.style.overflow = 'hidden';

    /* ══════════════════════════════════════════════════════════════════════
       PHASE 1 — frames 0 → 143 (video pauses at frame 144).
       Cards slide IN and STAY.  Continue button activates on complete.
    ══════════════════════════════════════════════════════════════════════ */
    const frameProxy1  = { frame: 0 };
    const TL1_DURATION = (139 / 191) * 8; // ≈ 5.82 s

    const tl1 = gsap.timeline({
      paused: true,
      onComplete() {
        $nextBtn.classList.remove('is-playing');
        $nextBtn.classList.add('is-continue');
        $nextBtn.textContent = 'Continue →';
        $nextBtn.style.display = '';
        gsap.fromTo($nextBtn, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'power1.out' });
        phase = 2;
      },
    });

    tl1.to(frameProxy1, {
      frame    : 139,
      duration : TL1_DURATION,
      ease     : 'none',
      onUpdate() {
        renderFrame(Math.round(frameProxy1.frame));
        $progressFill.style.width = `${(frameProxy1.frame / 191) * 100}%`;
      },
    }, 0);

    tl1.to('#intro-overlay', { opacity: 0, duration: 0.5, ease: 'power1.out' }, 0.3);
    tl1.fromTo('#work-label', { opacity: 0 }, { opacity: 1, duration: 0.5, ease: 'power1.out' }, 0.85);

    /* Card 1 — slides IN, stays (ZUS logo is now embedded inside) */
    tl1.fromTo('#card-1',
      { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' }, 1.0);

    /* Card 2 — slides IN, stays (UM logo is now embedded inside) */
    tl1.fromTo('#card-2',
      { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' }, 2.25);

    /* Card 3 — slides IN, stays */
    tl1.fromTo('#card-3',
      { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' }, 4.0);

    /* Enable pointer events when each card appears */
    tl1.call(() => toggleActive('card-1', true), null, 1.0);
    tl1.call(() => toggleActive('card-2', true), null, 2.25);
    tl1.call(() => toggleActive('card-3', true), null, 4.0);

    /* ══════════════════════════════════════════════════════════════════════
       PHASE 2 — Continue click.
       All three cards + DF logo exit simultaneously.
       Video plays 144 → freeze 171 → black.
       Top light and project-group-a fade in automatically.
    ══════════════════════════════════════════════════════════════════════ */
    const frameProxy2 = { frame: 139 };

    const tl2 = gsap.timeline({ paused: true, onComplete: enableScroll });

    /* All cards + work label exit at the same time */
    tl2.to(['#card-1', '#card-2', '#card-3', '#work-label'],
      { opacity: 0, y: -24, duration: 0.45, ease: 'power2.in', stagger: 0 }, 0);

    /* Video continues to black */
    tl2.to(frameProxy2, {
      frame    : 179,
      duration : 1.1,
      ease     : 'none',
      onUpdate() {
        const raw = Math.round(frameProxy2.frame);
        if (raw >= 179) {
          ctx.clearRect(0, 0, $canvas.width, $canvas.height);
          currentFrameIndex = raw;
        } else if (raw >= 170) {
          renderFrame(170);
        } else if (raw >= 165) {
          renderFrame(165);
        } else {
          renderFrame(raw);
        }
      },
    }, 0);

    /* Zoom canvas in as Continue is clicked — held until flash peaks */
    gsap.set('#frame-canvas', { transformOrigin: '50% 50%' });
    tl2.fromTo('#frame-canvas',
      { scale: 1 },
      { scale: 1.35, duration: 0.75, ease: 'power2.in' }, 0);

    /* Top light fades in as video goes dark */
    tl2.to('#top-light', { opacity: 1, duration: 0.8, ease: 'power2.out' }, 0.5);

    /* Flash burst — ramps to full white, then fades to black (project group behind) */
    tl2.fromTo('#transition-flash',
      { opacity: 0 },
      { opacity: 1, duration: 0.1, ease: 'power4.in' }, 0.72);
    /* Project group is already visible behind the flash as it fades */
    tl2.to('#transition-flash',
      { opacity: 0, duration: 0.7, ease: 'power2.out' }, 0.82);

    /* Project group comes in as flash finishes fading */
    tl2.fromTo('#project-group-a',
      { opacity: 0, scale: 1.04 },
      { opacity: 1, scale: 1, duration: 0.3, ease: 'power3.out' }, 1.42);

    /* Trigger entrance animation (scramble + scan wipe) for group-a */
    tl2.call(() => runEntrance(document.getElementById('project-group-a')), null, 1.52);

    /* ── Button state machine ───────────────────────────────────────────── */
    let phase = 0; // 0 = idle | 1 = playing tl1 | 2 = waiting | 3 = playing tl2

    $nextBtn.addEventListener('click', () => {
      if (phase === 0) {
        phase = 1;
        $nextBtn.classList.add('is-playing');
        gsap.to($nextBtn, { opacity: 0, duration: 0.25, ease: 'power1.in',
          onComplete() { $nextBtn.style.display = 'none'; } });
        tl1.play();
      } else if (phase === 2) {
        phase = 3;
        gsap.to($nextBtn, { opacity: 0, duration: 0.25, ease: 'power1.in',
          onComplete() { $nextBtn.style.display = 'none'; } });
        tl2.play();
      }
    });

    /* ══════════════════════════════════════════════════════════════════════
       PHASE 3 — scroll unlocks; project-group-b + CTA driven by ScrollTrigger.
    ══════════════════════════════════════════════════════════════════════ */
    function enableScroll() {
      toggleActive('card-1', false);
      toggleActive('card-2', false);
      toggleActive('card-3', false);
      toggleActive('project-group-a', true);

      gsap.to($nextBtn, {
        opacity  : 0,
        y        : 10,
        duration : 0.3,
        onComplete() { $nextBtn.style.display = 'none'; },
      });

      window.scrollTo(0, 0);
      document.documentElement.style.overflow = '';

      document.getElementById('scroll-container').style.height = '300vh';

      const tl3 = gsap.timeline({
        scrollTrigger: {
          trigger : '#scroll-container',
          start   : 'top top',
          end     : 'bottom bottom',
          scrub   : 0.5,
          onUpdate(self) {
            $progressFill.style.width = `${self.progress * 100}%`;
            const t = self.progress * 3;
            toggleActive('project-group-a', t < 2.0);
            toggleActive('card-11',         t >= 2.5);
          },
        },
      });

      /* project-group-a is already visible — just exit on scroll */
      tl3.to('#project-group-a',
        { opacity: 0, y: -30, duration: 0.4, ease: 'power2.in' }, 2.0);

      tl3.fromTo('#card-11',
        { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' }, 2.5);
    }
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     LOADER DISMISS
  ═══════════════════════════════════════════════════════════════════════════ */

  function dismissLoader() {
    // Update ARIA for screen-readers
    $loaderTrack.setAttribute('aria-valuenow', '100');

    gsap.to($loader, {
      opacity  : 0,
      duration : 0.75,
      delay    : 0.35,
      ease     : 'power2.inOut',
      onComplete() {
        $loader.style.display = 'none';
        // Reveal the splash screen
        $splash.style.pointerEvents = 'auto';
        gsap.to($splash, { opacity: 1, duration: 0.5, ease: 'power1.out' });
      },
    });

    // One-time click on "Get to know me"
    $splashBtn.addEventListener('click', function onSplash() {
      $splashBtn.removeEventListener('click', onSplash);
      gsap.to($splash, {
        opacity  : 0,
        duration : 0.6,
        ease     : 'power2.inOut',
        onComplete() {
          $splash.style.display = 'none';
          // Reset scroll to top before starting so ScrollTrigger has a clean baseline
          document.documentElement.style.overflow = 'hidden';
          window.scrollTo(0, 0);
          initScrollSequence();
        },
      });
    });
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     ENTRANCE ANIMATIONS — Scramble Text + Scan Line Wipe
  ═══════════════════════════════════════════════════════════════════════════ */

  const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&@!?';

  /**
   * Scrambles an element's text from random chars, resolving left→right over
   * `duration` ms, then restores the original string exactly.
   */
  function scrambleText(el, duration = 600) {
    const original = el.textContent;
    const len = original.length;
    const startTime = performance.now();
    const rand = () => SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];

    const id = setInterval(() => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const resolved = Math.floor(progress * len);
      let out = '';
      for (let i = 0; i < len; i++) {
        if (original[i] === ' ') { out += ' '; }
        else if (i < resolved)   { out += original[i]; }
        else                     { out += rand(); }
      }
      el.textContent = out;
      if (progress >= 1) {
        clearInterval(id);
        el.textContent = original;
      }
    }, 40);
  }

  /**
   * Injects a .scan-overlay div into every .glass-card inside groupEl
   * (idempotent — skips cards that already have one).
   */
  function addScanOverlays(groupEl) {
    groupEl.querySelectorAll('.glass-card').forEach(card => {
      if (!card.querySelector('.scan-overlay')) {
        const overlay = document.createElement('div');
        overlay.className = 'scan-overlay';
        card.appendChild(overlay);
      }
    });
  }

  /**
   * Triggers the full entrance animation for a project group:
   *  - Scrambles .projects-label and each .card-title
   *  - Wipes each .scan-overlay upward revealing card content
   * @param {HTMLElement} groupEl
   * @param {number} baseDelayMs  Extra delay before the first card fires
   */
  function runEntrance(groupEl, baseDelayMs = 0) {
    const label = groupEl.querySelector('.projects-label');
    if (label) scrambleText(label, 2500);

    groupEl.querySelectorAll('.glass-card').forEach((card, i) => {
      const title = card.querySelector('.card-title');
      const overlay = card.querySelector('.scan-overlay');
      const delay = baseDelayMs / 1000 + i * 1.0;

      if (title) {
        setTimeout(() => scrambleText(title, 1000), baseDelayMs + i * 1000);
      }
      if (overlay) {
        gsap.fromTo(overlay,
          { y: '0%' },
          { y: '-101%', duration: 1.0, ease: 'power2.inOut', delay }
        );
      }
    });
  }

  /* ═══════════════════════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════════════════════ */

  function init() {
    // Keep canvas invisible until the splash is dismissed
    $canvas.style.opacity = '0';

    // Size canvas before anything else
    resizeCanvas();

    // Debounced resize → avoid hammering canvas on rapid window drags
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeCanvas, 120);
    });

    // ── Begin preloading all 240 frames ──────────────────────────────────
    preloadImages(

      // onProgress — update the loader UI
      (progress) => {
        const pct = Math.round(progress * 100);
        $loaderBar.style.width            = `${pct}%`;
        $loaderPct.textContent            = `${pct}%`;
        $loaderTrack.setAttribute('aria-valuenow', pct);
      },

      // onComplete — resize to native frame dimensions, then fade out loader
      () => {
        resizeCanvas();     // now refImg is available → sets canvas to native resolution
        dismissLoader();
      }
    );
  }

  // ── Kick off on DOM ready ─────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);

}());
