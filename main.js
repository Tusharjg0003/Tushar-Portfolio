/**
 * main.js  ·  Tushar Jaggi Portfolio
 * ─────────────────────────────────────────────────────────────────────────────
 * Scroll-driven video frame sequence using HTML5 Canvas + GSAP ScrollTrigger.
 *
 * Architecture
 * ────────────
 *  1. Preloader  — fetches the first frames, then streams the rest in the background
 *  2. Canvas     — DPR-aware renderer with object-fit: cover logic
 *  3. Timeline   — single GSAP timeline (8 virtual "seconds") scrubbed by scroll
 *     • Frame proxy  → drives canvas drawing via onUpdate
 *     • Intro overlay → fades out at t = 0.3
 *     • Logo showcase                  → t = 0.88 – frame 0102
 *     • Work Experience reveal         → frame 0102
 *     • Work Experience title          → frame 0102 – projects
 *     • Projects                       → t = 7.25 – 18.0 (one full page each)
 *     • Contact CTA                    → t = 18.2  (stays visible)
 *  4. Progress bar → updated on every scroll tick
 *  5. Pointer events → toggled per-card so links are only clickable when shown
 */

(function () {
  'use strict';

  /* ─── Constants ────────────────────────────────────────────────────────── */

  const TOTAL_FRAMES = 192;
  const INITIAL_FRAME_COUNT = 16;
  const BACKGROUND_FRAME_CONCURRENCY = 6;
  const FRAME_SEQUENCE_DURATION = 8;
  const ROADMAP_START_TIME = 7.35;
  const ROADMAP_END_TIME = 9.62;
  const WORK_REVEAL_FRAME = 102;
  const MOBILE_LANDSCAPE_QUERY = window.matchMedia('(max-width: 768px) and (orientation: portrait)');
  const WORK_REVEAL_TIME =
    ((WORK_REVEAL_FRAME - 1) / (TOTAL_FRAMES - 1)) * FRAME_SEQUENCE_DURATION;

  /**
   * Returns the relative path for a frame by its 0-based index.
   * Index 0 → "frames/frame_0001.webp"
   * Index 191 → "frames/frame_0192.webp"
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

  /** Pre-loaded Image objects indexed 0 – 191 */
  const images = new Array(TOTAL_FRAMES);
  const framePromises = new Array(TOTAL_FRAMES);
  const frameStates = new Array(TOTAL_FRAMES).fill('idle');

  /** The 0-based index of the frame currently drawn on canvas */
  let currentFrameIndex = 0;
  let desiredFrameIndex = 0;
  let scrollSequenceInitialized = false;

  /* ═══════════════════════════════════════════════════════════════════════════
     CANVAS — native-resolution renderer
     ─────────────────────────────────────────────────────────────────────────
     The canvas pixel dimensions are set to the frame's NATURAL resolution
     (e.g. 1920 × 1080).  drawImage uses a 1:1 copy — zero software resampling.
     Any display scaling to fit the viewport is delegated to the browser's GPU
     compositor via CSS, which uses hardware-accelerated bilinear filtering and
     is far higher quality than canvas 2D software scaling.
  ═══════════════════════════════════════════════════════════════════════════ */

  function getStageViewport() {
    if (MOBILE_LANDSCAPE_QUERY.matches) {
      return {
        width: Math.max(window.innerWidth, window.innerHeight),
        height: Math.min(window.innerWidth, window.innerHeight),
      };
    }

    return {
      width: window.innerWidth,
      height: window.innerHeight,
    };
  }

  /**
   * Sizes the canvas to the frame's native pixel dimensions, then sets the
   * CSS dimensions so it fits inside the viewport (object-fit: contain logic).
   * Must be called on init and whenever the window is resized.
   */
  function resizeCanvas() {
    const stageViewport = getStageViewport();

    // Use the first already-loaded frame to determine native dimensions.
    // Falls back to a temporary viewport-sized canvas before images arrive.
    const refImg = images.find((img) => img && img.naturalWidth > 0);

    if (!refImg) {
      // Temporary placeholder — will be corrected once the first frame loads
      $canvas.width  = stageViewport.width;
      $canvas.height = stageViewport.height;
      $canvas.style.width  = `${stageViewport.width}px`;
      $canvas.style.height = `${stageViewport.height}px`;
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
    const scale = Math.min(stageViewport.width / nw, stageViewport.height / nh);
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
   * @param {number} index  0-based frame index (0 – 191)
   */
  function renderFrame(index) {
    desiredFrameIndex = index;

    const img = images[index];
    if (!img || !img.naturalWidth) {
      loadFrame(index, 'high');

      const fallbackIndex = findNearestLoadedFrame(index);
      if (fallbackIndex === null || fallbackIndex === currentFrameIndex) return;

      renderFrame(fallbackIndex);
      desiredFrameIndex = index;
      return;
    }

    // 1:1 draw — one source pixel → one canvas pixel
    ctx.clearRect(0, 0, $canvas.width, $canvas.height);
    ctx.drawImage(img, 0, 0);

    currentFrameIndex = index;
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     PRELOADER — staged image loading for fast first paint
  ═══════════════════════════════════════════════════════════════════════════ */

  function loadFrame(index, fetchPriority = 'low') {
    if (framePromises[index]) return framePromises[index];

    const img = new Image();
    img.decoding = 'async';
    img.fetchPriority = fetchPriority;
    images[index] = img;
    frameStates[index] = 'loading';

    framePromises[index] = new Promise((resolve) => {
      img.onload = () => {
        frameStates[index] = 'loaded';
        resolve(img);

        if (desiredFrameIndex === index) {
          renderFrame(index);
        }
      };

      img.onerror = () => {
        frameStates[index] = 'error';
        resolve(null);
      };

      img.src = frameSrc(index);
    });

    return framePromises[index];
  }

  function findNearestLoadedFrame(index) {
    if (frameStates[index] === 'loaded') return index;

    for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
      const previous = index - offset;
      const next = index + offset;

      if (previous >= 0 && frameStates[previous] === 'loaded') return previous;
      if (next < TOTAL_FRAMES && frameStates[next] === 'loaded') return next;
    }

    return null;
  }

  function preloadInitialFrames(onProgress, onComplete) {
    const initialCount = Math.min(INITIAL_FRAME_COUNT, TOTAL_FRAMES);
    let settledCount = 0;

    function onSettle() {
      settledCount += 1;
      onProgress(settledCount / initialCount);
      if (settledCount === initialCount) {
        onComplete();
      }
    }

    for (let i = 0; i < initialCount; i++) {
      loadFrame(i, i === 0 ? 'high' : 'auto').then(onSettle);
    }
  }

  function preloadRemainingFrames() {
    const queue = [];

    for (let i = INITIAL_FRAME_COUNT; i < TOTAL_FRAMES; i++) {
      queue.push(i);
    }

    function loadNext() {
      const index = queue.shift();
      if (index === undefined) return;

      loadFrame(index).then(loadNext);
    }

    for (let i = 0; i < BACKGROUND_FRAME_CONCURRENCY; i++) {
      loadNext();
    }
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     CARD POINTER-EVENTS — enable links only when a card is actually visible
  ═══════════════════════════════════════════════════════════════════════════ */

  /**
   * Adds/removes the .is-active class on each card based on the virtual
   * playhead position.
   *
   * @param {number} t  Virtual playhead in seconds
   */
  function syncCardPointerEvents(t) {
    document.body.classList.toggle('is-project-mode', t >= 9.52 && t < 17.95);

    const roadmapActive = t >= ROADMAP_START_TIME && t < ROADMAP_END_TIME;
    toggleActive('experience-roadmap', roadmapActive);
    if (!roadmapActive) closeRoadmapCards();

    toggleActive('project-1', t >= 10.33 && t < 12.1);
    toggleActive('project-2', t >= 12.25 && t < 13.85);
    toggleActive('project-3', t >= 14.0  && t < 15.6);
    toggleActive('project-4', t >= 15.75 && t < 17.35);
    toggleActive('card-11', t >= 17.95);
  }

  function toggleActive(id, active) {
    const element = document.getElementById(id);
    if (element) element.classList.toggle('is-active', active);
  }

  function closeRoadmapCards() {
    document.querySelectorAll('[data-roadmap-card].is-expanded').forEach((card) => {
      card.classList.remove('is-expanded');
      card.setAttribute('aria-expanded', 'false');
    });
  }

  function initRoadmapInteractions() {
    const cards = document.querySelectorAll('[data-roadmap-card]');

    cards.forEach((card) => {
      function toggleCard() {
        const willExpand = !card.classList.contains('is-expanded');
        closeRoadmapCards();
        if (willExpand) {
          card.classList.add('is-expanded');
          card.setAttribute('aria-expanded', 'true');
        }
      }

      card.addEventListener('click', toggleCard);
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggleCard();
        }
      });
    });
  }

  function splitProjectsIntroTitle() {
    const heading = document.querySelector('#projects-intro h2');
    if (!heading || heading.dataset.split === 'true') return;

    const text = heading.textContent;
    heading.textContent = '';

    Array.from(text).forEach((char) => {
      const letter = document.createElement('span');
      letter.className = 'projects-intro__letter';
      letter.textContent = char;
      heading.appendChild(letter);
    });

    heading.dataset.split = 'true';
  }

  /* ═══════════════════════════════════════════════════════════════════════════
     GSAP SCROLL SEQUENCE
  ═══════════════════════════════════════════════════════════════════════════ */

  function initScrollSequence() {
    if (scrollSequenceInitialized) return;
    scrollSequenceInitialized = true;

    gsap.registerPlugin(ScrollTrigger);
    initRoadmapInteractions();
    splitProjectsIntroTitle();

    /* ── Initial states (GSAP owns these from this point forward) ─────── */
    gsap.set('.glass-card:not(.glass-card--dark)', { opacity: 0, y: 30 });
    gsap.set('#projects-intro', { opacity: 0, yPercent: 8 });
    gsap.set('#projects-intro h2', { opacity: 1, y: 0, scale: 1 });
    gsap.set('.projects-intro__letter', {
      opacity: 1,
      x: 0,
      y: 0,
      rotation: 0,
      scale: 1,
      filter: 'blur(0px)',
    });
    gsap.set('.project-page', { opacity: 0, yPercent: 12 });
    gsap.set('#project-1', { clipPath: 'inset(0% 0% 100% 0%)' });
    gsap.set('#project-1 .project-page__visual', {
      clipPath: 'inset(24% 54% 24% 54%)',
      rotation: 2.5,
      scale: 1.16,
    });
    gsap.set('#project-1 .project-page__content > *', { opacity: 0, y: 32 });
    gsap.set('#experience-roadmap', { opacity: 0, yPercent: 8 });
    gsap.set('.roadmap-line', { '--line-progress': 0 });
    gsap.set('.roadmap-step', { opacity: 0, y: 28, scale: 0.96 });
    gsap.set('.roadmap-header', { opacity: 0, y: 22 });
    gsap.set('#logo-showcase', { opacity: 0 });
    gsap.set('.company-logo', { opacity: 0, '--pop': 0.62 });
    gsap.set('.company-logo-label', { opacity: 0, x: 18 });
    gsap.set('#company-caption', { opacity: 0, y: 18 });
    gsap.set('#work-experience-reveal', { opacity: 0, scale: 0.9 });
    gsap.set('#frame-canvas', { filter: 'grayscale(0) contrast(1) brightness(1)' });
    gsap.set('#intro-overlay', { opacity: 1 });

    /* ── Frame proxy object ───────────────────────────────────────────── */
    /*  GSAP animates this plain object's .frame property from 0 to 191.
        The onUpdate callback reads it and calls renderFrame().
        This is the standard GSAP pattern for canvas frame scrubbing.       */
    const frameProxy = { frame: 0 };

    /* ══════════════════════════════════════════════════════════════════════
       MASTER TIMELINE
       ──────────────────────────────────────────────────────────────────────
       Frame scrubbing runs for the first 8 virtual seconds, then the same
       scroll-linked timeline continues through projects and contact.
    ══════════════════════════════════════════════════════════════════════ */
    const tl = gsap.timeline({
      scrollTrigger: {
        trigger : '#scroll-container',
        start   : 'top top',     // pin fires when container top hits viewport top
        end     : 'bottom bottom', // releases when container bottom hits vp bottom
        scrub   : 0.5,            // 0.5 s lag → silky cinematic feel

        onUpdate(self) {
          // Live scroll-progress bar
          $progressFill.style.transform = `scaleX(${self.progress})`;
        },
      },
      onUpdate() {
        syncCardPointerEvents(this.time());
      },
    });

    /* ── Track 1: Frame scrubbing engine ───────────────────────────────── */
    /*  Runs the entire 8-unit duration; onUpdate fires on every tick.      */
    tl.to(frameProxy, {
      frame    : TOTAL_FRAMES - 1,  // 0 → 191
      duration : FRAME_SEQUENCE_DURATION,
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

    /* ── Track 3: Company logo showcase, ending at frame 0102 ──────────── */
    tl.to('#logo-showcase',
      { opacity: 1, duration: 0.2, ease: 'power2.out' },
      0.72
    );
    tl.to('#company-caption',
      { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out' },
      0.78
    );

    [
      ['.company-logo--zus, .company-logo-label--zus', 0.86],
      ['.company-logo--um, .company-logo--monash', 1.52],
      ['.company-logo--df, .company-logo-label--df', 2.18],
      ['.company-logo--splink, .company-logo-label--splink', 2.84],
      ['.company-logo--vurloe, .company-logo-label--vurloe', 3.50],
    ].forEach(([selector, start]) => {
      tl.fromTo(selector,
        { opacity: 0, '--pop': 0.62 },
        { opacity: 1, '--pop': 1.08, duration: 0.26, ease: 'back.out(1.9)' },
        start
      );
      tl.to(selector,
        { opacity: 0, '--pop': 0.72, duration: 0.24, ease: 'back.in(1.4)' },
        start + 0.42
      );
    });

    tl.to('#logo-showcase',
      { opacity: 0, duration: 0.25, ease: 'power2.in' },
      WORK_REVEAL_TIME - 0.05
    );
    tl.to('#company-caption',
      { opacity: 0, y: -12, duration: 0.25, ease: 'power2.in' },
      WORK_REVEAL_TIME - 0.24
    );
    tl.to('#frame-canvas',
      {
        filter: 'grayscale(1) contrast(1.08) brightness(0.92)',
        duration: 0.28,
        ease: 'power1.out',
      },
      WORK_REVEAL_TIME - 0.18
    );
    tl.fromTo('#work-experience-reveal',
      { opacity: 0, scale: 0.9 },
      { opacity: 1, scale: 1, duration: 0.35, ease: 'power3.out' },
      WORK_REVEAL_TIME
    );
    tl.to('#work-experience-reveal',
      { opacity: 0, scale: 1.04, duration: 0.34, ease: 'power2.in' },
      7.12
    );
    tl.to('#frame-canvas',
      {
        filter: 'grayscale(0) contrast(1) brightness(1)',
        duration: 0.38,
        ease: 'power1.out',
      },
      7.12
    );

    /* ── Track 4: Work roadmap — flow-chart bridge into projects ───────── */
    tl.fromTo('#experience-roadmap',
      { opacity: 0, yPercent: 8 },
      { opacity: 1, yPercent: 0, duration: 0.5, ease: 'power2.out' },
      7.50
    );
    tl.fromTo('.roadmap-header',
      { opacity: 0, y: 22 },
      { opacity: 1, y: 0, duration: 0.42, ease: 'power2.out' },
      7.62
    );
    tl.to('.roadmap-line',
      { '--line-progress': 1, duration: 1.0, ease: 'power2.inOut' },
      7.86
    );
    tl.to('.roadmap-step',
      {
        opacity: 1,
        y: 0,
        scale: 1,
        duration: 0.42,
        stagger: 0.18,
        ease: 'back.out(1.25)',
      },
      7.94
    );
    tl.to('#experience-roadmap',
      { opacity: 0, yPercent: -8, duration: 0.45, ease: 'power2.in' },
      9.46
    );

    /* ── Track 5: Projects — intro, then one white page per project ────── */
    tl.fromTo('#projects-intro',
      { opacity: 0, yPercent: 8 },
      { opacity: 1, yPercent: 0, duration: 0.46, ease: 'power2.out' },
      9.52
    );
    tl.to('.projects-intro__letter',
      {
        opacity: 0,
        x(index) {
          const side = index % 4 < 2 ? -1 : 1;
          return side * (220 + (index % 7) * 46);
        },
        y(index) {
          const lanes = [-280, -190, -105, -28, 64, 150, 238, 315];
          return lanes[index % lanes.length];
        },
        rotation(index) {
          const side = index % 4 < 2 ? -1 : 1;
          return side * (18 + (index % 6) * 9);
        },
        scale(index) {
          return index % 5 === 0 ? 0.78 : 1.08;
        },
        filter: 'blur(12px)',
        duration: 0.58,
        stagger: {
          each: 0.012,
          from: 'center',
        },
        ease: 'expo.in',
      },
      9.96
    );
    tl.to('#projects-intro',
      { opacity: 0, yPercent: -4, duration: 0.34, ease: 'power2.in' },
      10.34
    );

    tl.fromTo('#project-1',
      { opacity: 0, yPercent: 14, clipPath: 'inset(0% 0% 100% 0%)' },
      {
        opacity: 1,
        yPercent: 0,
        clipPath: 'inset(0% 0% 0% 0%)',
        duration: 0.54,
        ease: 'power4.out',
      },
      10.33
    );
    tl.to('#project-1 .project-page__visual',
      {
        clipPath: 'inset(0% 0% 0% 0%)',
        rotation: 0,
        scale: 1,
        duration: 0.62,
        ease: 'expo.out',
      },
      10.38
    );
    tl.to('#project-1 .project-page__content > *',
      {
        opacity: 1,
        y: 0,
        duration: 0.38,
        stagger: 0.045,
        ease: 'power3.out',
      },
      10.47
    );
    tl.to('#project-1',
      { opacity: 0, yPercent: -10, duration: 0.45, ease: 'power2.in' },
      11.85
    );

    [
      ['#project-2', 12.25],
      ['#project-3', 14.0],
      ['#project-4', 15.75],
    ].forEach(([selector, start]) => {
      tl.fromTo(selector,
        { opacity: 0, yPercent: 12 },
        { opacity: 1, yPercent: 0, duration: 0.5, ease: 'power2.out' },
        start
      );
      tl.to(selector,
        { opacity: 0, yPercent: -10, duration: 0.45, ease: 'power2.in' },
        start + 1.35
      );
    });

    /* ── Track 7: Card 11 — Get In Touch (pins and stays) ──────────────── */
    tl.fromTo('#card-11',
      { opacity: 0, y: 40 },
      { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' },
      17.95
    );
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     LOADER DISMISS
  ═══════════════════════════════════════════════════════════════════════════ */

  function dismissLoader() {
    // Update ARIA for screen-readers
    $loaderTrack.setAttribute('aria-valuenow', '100');

    resetScrollPosition();
    initScrollSequence();

    gsap.to($loader, {
      opacity  : 0,
      duration : 0.75,
      delay    : 0.35,
      ease     : 'power2.inOut',
      onComplete() {
        $loader.style.display = 'none';
        preloadRemainingFrames();
      },
    });
  }


  /* ═══════════════════════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════════════════════ */

  function resetScrollPosition() {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }

    window.scrollTo(0, 0);
  }

  function init() {
    resetScrollPosition();

    // Size canvas before anything else
    resizeCanvas();

    // Debounced resize → avoid hammering canvas on rapid window drags
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resizeCanvas, 120);
    });

    // Load enough frames for an instant first interaction, then stream the rest.
    preloadInitialFrames(

      // onProgress — update the loader UI
      (progress) => {
        const pct = Math.round(progress * 100);
        $loaderBar.style.width            = `${pct}%`;
        $loaderPct.textContent            = `${pct}%`;
        $loaderTrack.setAttribute('aria-valuenow', pct);
      },

      () => {
        resizeCanvas();
        renderFrame(0);
        dismissLoader();
      }
    );
  }

  // ── Kick off on DOM ready ─────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);

}());
