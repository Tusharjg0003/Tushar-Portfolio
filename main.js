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
  const $canvas         = document.getElementById('frame-canvas');
  const $progressFill   = document.getElementById('scroll-progress-fill');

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

    // 1:1 draw — one source pixel → one canvas pixel
    ctx.clearRect(0, 0, $canvas.width, $canvas.height);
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
    toggleActive('project-group-a', t >= 7.0  && t < 9.5);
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

    /* ── Initial states (GSAP owns these from this point forward) ─────── */
    gsap.set('.glass-card:not(.glass-card--dark)', { opacity: 0, y: 30 });
    gsap.set('#project-group-a, #project-group-b', { opacity: 0, y: 40 });
    gsap.set('#logo-zus',    { opacity: 0, x: -30 });
    gsap.set('#logo-um',     { opacity: 0, x:  30 });
    gsap.set('#logo-df',     { opacity: 0, x: -30 });
    gsap.set('#intro-overlay', { opacity: 1 });

    /* ── Frame proxy object ───────────────────────────────────────────── */
    /*  GSAP animates this plain object's .frame property from 0 to 239.
        The onUpdate callback reads it and calls renderFrame().
        This is the standard GSAP pattern for canvas frame scrubbing.       */
    const frameProxy = { frame: 0 };

    /* ══════════════════════════════════════════════════════════════════════
       MASTER TIMELINE
       ──────────────────────────────────────────────────────────────────────
       Duration: 8 "virtual seconds" (matching the 8-second video).
       The ScrollTrigger scrubs this timeline from t=0 to t=8 as the user
       scrolls through the 800 vh page height.
    ══════════════════════════════════════════════════════════════════════ */
    const tl = gsap.timeline({
      scrollTrigger: {
        trigger : '#scroll-container',
        start   : 'top top',     // pin fires when container top hits viewport top
        end     : 'bottom bottom', // releases when container bottom hits vp bottom
        scrub   : 0.5,            // 0.5 s lag → silky cinematic feel

        onUpdate(self) {
          // Live scroll-progress bar
          $progressFill.style.width = `${self.progress * 100}%`;

          // Sync card pointer-events with virtual playhead
          syncCardPointerEvents(self.progress * 14);
        },
      },
    });

    /* ── Track 1: Frame scrubbing engine ───────────────────────────────── */
    /*  Runs the entire 8-unit duration; onUpdate fires on every tick.      */
    tl.to(frameProxy, {
      frame    : TOTAL_FRAMES - 1,  // 0 → 239
      duration : 8,
      ease     : 'none',            // linear — one frame per unit of scroll
      onUpdate() {
        renderFrame(Math.round(frameProxy.frame));
      },
    }, 0);

    /* ── Track 2: Intro overlay fade-out ───────────────────────────────── */
    /*  Starts fading at t=0.3 (just after the first scroll movement),
        fully gone by t=0.8 — gives the user a moment to see the title.    */
    tl.to('#intro-overlay', {
      opacity  : 0,
      duration : 0.5,
      ease     : 'power1.out',
    }, 0.3);

    /* ── Track 3: Card 1 — Data Architect + ZUS logo ──────────────────── */
    /*  Virtual seconds 1 – 2 (frames 31-60)   → slide in from below.
        Virtual second  2.5                     → slide out upward.        */

    // Logo slides in from the left at the same time as the card
    gsap.set('#logo-zus', { opacity: 0, x: -30 });
    tl.fromTo('#logo-zus',
      { opacity: 0, x: -30 },
      { opacity: 1, x: 0, duration: 0.4, ease: 'power2.out' },
      1.0
    );
    tl.to('#logo-zus',
      { opacity: 0, x: -22, duration: 0.35, ease: 'power2.in' },
      2.5
    );

    tl.fromTo('#card-1',
      { opacity: 0, y: 30 },
      { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' },
      1.0
    );
    tl.to('#card-1',
      { opacity: 0, y: -22, duration: 0.35, ease: 'power2.in' },
      2.5
    );

    /* ── Track 4: Card 2 — HDAS / Universiti Malaya + UM logo ─────────── */
    tl.fromTo('#logo-um',
      { opacity: 0, x: 30 },
      { opacity: 1, x: 0, duration: 0.4, ease: 'power2.out' },
      3.0
    );
    tl.to('#logo-um',
      { opacity: 0, x: 22, duration: 0.35, ease: 'power2.in' },
      4.5
    );
    tl.fromTo('#card-2',
      { opacity: 0, y: 30 },
      { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' },
      3.0
    );
    tl.to('#card-2',
      { opacity: 0, y: -22, duration: 0.35, ease: 'power2.in' },
      4.5
    );

    /* ── Track 5: Card 3 — Digital Futures + DF logo ───────────────────── */
    tl.fromTo('#logo-df',
      { opacity: 0, x: -30 },
      { opacity: 1, x: 0, duration: 0.4, ease: 'power2.out' },
      5.0
    );
    tl.to('#logo-df',
      { opacity: 0, x: -22, duration: 0.35, ease: 'power2.in' },
      6.5
    );
    tl.fromTo('#card-3',
      { opacity: 0, y: 30 },
      { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out' },
      5.0
    );
    tl.to('#card-3',
      { opacity: 0, y: -22, duration: 0.35, ease: 'power2.in' },
      6.5
    );

    /* ── Track 6: Project Group A — Splink, AWAS, MyMurid (3 cards) ───── */
    tl.fromTo('#project-group-a',
      { opacity: 0, y: 40 },
      { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' },
      7.0
    );
    tl.to('#project-group-a',
      { opacity: 0, y: -30, duration: 0.4, ease: 'power2.in' },
      9.0
    );

    /* ── Track 7: Project Group B — FSM, Analytics, BND (3 cards) ──────── */
    tl.fromTo('#project-group-b',
      { opacity: 0, y: 40 },
      { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' },
      10.0
    );
    tl.to('#project-group-b',
      { opacity: 0, y: -30, duration: 0.4, ease: 'power2.in' },
      12.0
    );

    /* ── Track 8: Card 11 — Get In Touch (pins and stays) ──────────────── */
    tl.fromTo('#card-11',
      { opacity: 0, y: 40 },
      { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' },
      13.0
    );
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
        // Safe to initialise GSAP now — all images are in memory
        initScrollSequence();
      },
    });
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════════════════════ */

  function init() {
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

      // onComplete — resize to native frame dimensions, draw, then fade out loader
      () => {
        resizeCanvas();     // now refImg is available → sets canvas to native resolution
        renderFrame(0);     // show first frame before loader disappears
        dismissLoader();
      }
    );
  }

  // ── Kick off on DOM ready ─────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);

}());
