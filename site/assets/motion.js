/* abap-cli project site — scroll choreography, parallax and process scrubbing. */
(() => {
  'use strict';

  const doc = document.documentElement;
  const shotMode = doc.classList.contains('shot-mode') || new URLSearchParams(window.location.search).get('shot') === '1';
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  let reduceMotion = shotMode || mqReduce.matches;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
  const easeInOut = (t) => {
    const x = clamp(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const segment = (p, a, b) => clamp((p - a) / (b - a));

  const state = {
    vh: window.innerHeight,
    vw: window.innerWidth,
    headerH: 64,
    canPinLoop: false,
    canStack: false,
    canHero: false,
  };

  /* ------------------------------------------------------------ reveal & counters */
  function animateCount(el) {
    if (el.dataset.counted === '1') return;
    el.dataset.counted = '1';
    const target = Number(el.dataset.count || 0);
    if (!Number.isFinite(target) || reduceMotion || target <= 0) {
      el.textContent = String(Number.isFinite(target) ? target : 0);
      return;
    }
    const start = performance.now();
    const duration = 1150;
    const step = (now) => {
      const p = clamp((now - start) / duration);
      el.textContent = String(Math.round(target * easeOut(p)));
      if (p < 1 && !reduceMotion) requestAnimationFrame(step);
      else el.textContent = String(target);
    };
    requestAnimationFrame(step);
  }

  function wireReveal() {
    const nodes = $$('[data-reveal]');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('revealed'));
      $$('[data-count]').forEach((el) => { el.textContent = el.dataset.count; });
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('revealed');
        if (entry.target.matches('[data-count]')) animateCount(entry.target);
        $$('[data-count]', entry.target).forEach(animateCount);
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.05, rootMargin: '0px 0px 40px 0px' });
    nodes.forEach((node) => observer.observe(node));
  }

  /* ------------------------------------------------------------ cached elements */
  const header = $('#site-header');
  const progressBar = $('#scroll-progress');
  const heroSection = $('#top');
  const heroTilt = $('#hero-tilt');
  const heroCopy = $('[data-hero-copy]');
  const heroLayers = $$('[data-hero-layer]');
  const heroSats = heroTilt ? $$('.hero-sat', heroTilt) : [];

  const loopTrack = $('#loop-track');
  const loopCards = loopTrack ? $$('.loop-card', loopTrack) : [];
  const loopSteps = loopTrack ? $$('.loop-step', loopTrack) : [];
  const loopTabs = loopTrack ? $$('.loop-tab', loopTrack) : [];
  const loopNavBar = $('#loop-nav-bar');
  const loopPipeline = loopTrack ? $('.push-pipeline', loopTrack) : null;

  const stackWrap = $('#stack-wrap');
  const stackCards = stackWrap ? $$('.stack-card', stackWrap) : [];

  const wirePaths = $$('#features .wire-draw').map((path) => ({
    path,
    len: 0,
    offset: Number(path.dataset.draw || 0),
    progress: 0,
  }));
  const chanPackets = $$('.wire-packet').map((circle, index) => ({
    circle,
    wireId: circle.dataset.packet || '',
    path: null,
    len: 0,
    phase: index * 0.45,
  }));
  const adtTarget = $('.adt-card');
  const icfTarget = $('.icf-card');
  const trObjs = $$('.sc-transports .tr-obj');
  const trPaths = $$('.sc-transports .tr-connector path');
  const trSteps = $$('.sc-transports .tr-steps li');
  const trCount = $('#tr-count');
  const alLines = $$('.sc-agent .al-line');
  const exit7Pill = $('.exit7-pill');
  const agentLoopNodes = $$('.agent-loop-row span');

  const archCanvas = $('#arch-canvas');
  const archWiresSvg = archCanvas ? $('.arch-wires', archCanvas) : null;
  const archPacketsSvg = archCanvas ? $('.arch-packets-svg', archCanvas) : null;
  let archWireItems = [];
  let archPacketItems = archCanvas ? $$('.arch-packet', archCanvas).map((circle, index) => ({
    circle,
    wireId: circle.dataset.wire || '',
    path: null,
    len: 0,
    phase: Number(circle.dataset.archPacket || index * 0.2),
    alpha: 0,
  })) : [];

  const startSteps = $('#start-steps');
  const stepItems = startSteps ? $$('.step', startSteps) : [];
  const ctaHorizon = $('.cta-horizon');
  const ctaGlow = $('.cta-horizon-glow');

  const loopCache = { top: 0, scrollable: 1, phase: -1, pushStep: -1 };
  const archCache = { top: 0, height: 0 };

  function offsetWithin(el, stopAt) {
    let x = 0;
    let y = 0;
    let node = el;
    while (node && node !== stopAt) {
      x += node.offsetLeft;
      y += node.offsetTop;
      node = node.offsetParent;
    }
    return { left: x, top: y, width: el.offsetWidth, height: el.offsetHeight };
  }

  /* ------------------------------------------------------------ architecture wires */
  function layoutArch() {
    if (!archCanvas || !archWiresSvg || !archPacketsSvg) return;
    if (window.getComputedStyle(archWiresSvg).display === 'none') {
      archWireItems = [];
      archPacketItems.forEach((item) => { item.path = null; });
      return;
    }
    const w = archCanvas.offsetWidth;
    const h = archCanvas.offsetHeight;
    archWiresSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    archPacketsSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const anchor = (selector, side, dy = 0) => {
      const el = $(selector, archCanvas);
      if (!el) return { x: 0, y: 0 };
      const r = offsetWithin(el, archCanvas);
      return {
        x: side === 'right' ? r.left + r.width : r.left,
        y: r.top + r.height / 2 + dy,
      };
    };

    const specs = [
      { id: 'aw-1', from: () => anchor('.ac-clients .arch-node:nth-child(1)', 'right'), to: () => anchor('.arch-cli-card', 'left', -12), off: 0 },
      { id: 'aw-2', from: () => anchor('.ac-clients .arch-node:nth-child(2)', 'right'), to: () => anchor('.arch-cli-card', 'left', 12), off: 0.06 },
      { id: 'aw-3', from: () => anchor('.arch-cli-card', 'right', -12), to: () => anchor('.adt-chan', 'left'), off: 0.12 },
      { id: 'aw-4', from: () => anchor('.arch-cli-card', 'right', 12), to: () => anchor('.icf-chan', 'left'), off: 0.18 },
      { id: 'aw-5', from: () => anchor('.adt-chan', 'right'), to: () => anchor('.arch-sap-card', 'left', -14), off: 0.26 },
      { id: 'aw-6', from: () => anchor('.icf-chan', 'right'), to: () => anchor('.arch-sap-card', 'left', 14), off: 0.32 },
    ];

    archWireItems = specs.map((spec) => {
      const path = document.getElementById(spec.id);
      if (!path) return null;
      const a = spec.from();
      const b = spec.to();
      const dx = Math.max(24, (b.x - a.x) * 0.5);
      path.setAttribute('d', `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)}, ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      const len = path.getTotalLength();
      path.style.strokeDasharray = String(len);
      return { path, len, off: spec.off, drawn: reduceMotion || shotMode ? 1 : 0 };
    }).filter(Boolean);

    archPacketItems.forEach((item) => {
      const target = archWireItems.find((w) => `#${w.path.id}` === item.wireId);
      item.path = target ? target.path : null;
      item.len = target ? target.len : 0;
    });
  }

  /* ------------------------------------------------------------ channel wires */
  function layoutChannelWires() {
    wirePaths.forEach((item) => {
      item.len = item.path.getTotalLength();
      item.path.style.strokeDasharray = String(item.len);
      if (reduceMotion || shotMode) item.path.style.strokeDashoffset = '0';
    });
    chanPackets.forEach((packet) => {
      const item = wirePaths.find((w) => `#${w.path.id}` === packet.wireId);
      packet.path = item ? item.path : null;
      packet.len = item ? item.len : 0;
    });
  }

  /* ------------------------------------------------------------ measurements & pin toggles */
  function measure() {
    state.vh = window.innerHeight;
    state.vw = window.innerWidth;
    state.headerH = header ? header.offsetHeight : 64;

    state.canHero = !reduceMotion && state.vw >= 961;
    state.canPinLoop = !reduceMotion && state.vw >= 961 && state.vh >= 740;
    state.canStack = !reduceMotion && state.vw >= 961 && state.vh >= 700;

    if (loopTrack) {
      const wasPinned = loopTrack.classList.contains('is-pinned');
      loopTrack.classList.toggle('is-pinned', state.canPinLoop);
      if (wasPinned !== state.canPinLoop) {
        loopCards.forEach((card) => {
          card.style.transform = '';
          card.style.opacity = '';
          card.style.zIndex = '';
        });
      }
      if (state.canPinLoop) {
        loopCache.top = loopTrack.getBoundingClientRect().top + window.scrollY;
        loopCache.scrollable = Math.max(1, loopTrack.offsetHeight - (state.vh - state.headerH));
      }
    }

    if (stackWrap) stackWrap.classList.toggle('is-pinned', state.canStack);


    if (archCanvas) {
      archCache.top = archCanvas.getBoundingClientRect().top + window.scrollY;
      archCache.height = archCanvas.offsetHeight;
    }

    layoutArch();
    layoutChannelWires();
  }

  /* ------------------------------------------------------------ per-module updates */
  function updateChrome() {
    const y = window.scrollY || window.pageYOffset || 0;
    if (header) header.classList.toggle('scrolled', y > 12);
    if (progressBar) {
      const max = doc.scrollHeight - state.vh;
      progressBar.style.width = `${max > 0 ? clamp(y / max) * 100 : 0}%`;
    }
  }

  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let heroVisible = true;
  let channelsVisible = false;
  let archVisible = false;

  function updateHero() {
    if (!heroSection || !heroVisible) return;
    const y = window.scrollY || 0;

    heroLayers.forEach((layer) => {
      const factor = Number(layer.dataset.heroLayer || 0.2);
      layer.style.setProperty('--py', `${(y * factor).toFixed(1)}px`);
    });

    if (state.canHero) {
      const p = clamp(y / (state.vh * 0.62));
      const e = easeOut(p);
      if (heroTilt) {
        heroTilt.style.setProperty('--hero-tilt-x', `${((1 - e) * 24).toFixed(2)}deg`);
        heroTilt.style.setProperty('--hero-scale', (0.9 + 0.1 * e).toFixed(4));
        heroTilt.style.setProperty('--hero-y', `${((1 - e) * 34).toFixed(1)}px`);
      }
      if (heroCopy) heroCopy.style.transform = `translate3d(0, ${(-y * 0.06).toFixed(1)}px, 0)`;
      heroSats.forEach((sat) => {
        const depth = Number(sat.dataset.depth || 60);
        const py = (1 - e) * -depth * 0.75 + pointerY * depth * 0.22;
        const px = pointerX * depth * 0.32 + (1 - e) * Math.sign(depth) * 18;
        sat.style.setProperty('--py', `${py.toFixed(1)}px`);
        sat.style.setProperty('--px', `${px.toFixed(1)}px`);
      });
      if (heroTilt) heroTilt.style.setProperty('--pointer-rx', `${(pointerX * 2.6).toFixed(2)}deg`);
    } else if (heroTilt) {
      heroTilt.style.setProperty('--hero-tilt-x', '0deg');
      heroTilt.style.setProperty('--hero-scale', '1');
      heroTilt.style.setProperty('--hero-y', '0px');
      heroTilt.style.setProperty('--pointer-rx', '0deg');
      if (heroCopy) heroCopy.style.transform = '';
      heroSats.forEach((sat) => {
        sat.style.setProperty('--py', '0px');
        sat.style.setProperty('--px', '0px');
      });
    }
  }

  function updateLoop() {
    if (!loopTrack) return;
    if (!state.canPinLoop) {
      if (loopCache.phase !== -2) {
        loopCache.phase = -2;
        loopTrack.dataset.loopStep = '2';
        loopTrack.dataset.pushStep = '4';
        if (loopPipeline) loopPipeline.style.setProperty('--pp-scale', '1');
        if (loopNavBar) loopNavBar.style.transform = 'scaleX(1)';
        loopCards.forEach((card) => {
          card.style.transform = '';
          card.style.opacity = '';
          card.style.zIndex = '';
        });
        loopTabs.forEach((tab) => tab.setAttribute('aria-selected', tab.dataset.loopJump === '0' ? 'true' : 'false'));
      }
      return;
    }

    const trackTopDoc = loopCache.top - state.headerH;
    const rect = loopTrack.getBoundingClientRect();
    if (rect.bottom < -200 || rect.top > state.vh + 200) return;

    const p = clamp(((window.scrollY || 0) - trackTopDoc) / loopCache.scrollable);
    const t1 = easeInOut(segment(p, 0.24, 0.41));
    const t2 = easeInOut(segment(p, 0.6, 0.77));

    const [c0, c1, c2] = loopCards;
    if (c0) {
      c0.style.opacity = (1 - segment(t1, 0.06, 0.85)).toFixed(3);
      c0.style.transform = `translate3d(0, ${(-36 * t1).toFixed(1)}px, ${(-190 * t1).toFixed(1)}px) scale(${(1 - 0.04 * t1).toFixed(4)}) rotateX(${(-7 * t1).toFixed(2)}deg)`;
      c0.style.zIndex = '1';
    }
    if (c1) {
      const enter = easeOut(t1);
      const enterLeft = 1 - enter;
      const y = 58 * enterLeft - 34 * t2;
      const z = -240 * enterLeft - 190 * t2;
      const rx = 9 * enterLeft - 7 * t2;
      const s = lerp(0.9, 1, enter) * lerp(1, 0.96, t2);
      c1.style.opacity = (segment(t1, 0.04, 0.58) * (1 - segment(t2, 0.06, 0.85))).toFixed(3);
      c1.style.transform = `translate3d(0, ${y.toFixed(1)}px, ${z.toFixed(1)}px) scale(${s.toFixed(4)}) rotateX(${rx.toFixed(2)}deg)`;
      c1.style.zIndex = '2';
    }
    if (c2) {
      const enter = easeOut(t2);
      const left = 1 - enter;
      const y = 64 * left;
      const z = -260 * left;
      const rx = 10 * left;
      const s = lerp(0.9, 1, enter);
      c2.style.opacity = segment(t2, 0.04, 0.6).toFixed(3);
      c2.style.transform = `translate3d(0, ${y.toFixed(1)}px, ${z.toFixed(1)}px) scale(${s.toFixed(4)}) rotateX(${rx.toFixed(2)}deg)`;
      c2.style.zIndex = '3';
    }

    const phase = p < 0.33 ? 0 : p < 0.68 ? 1 : 2;
    if (loopCache.phase !== phase) {
      loopCache.phase = phase;
      loopTrack.dataset.loopStep = String(phase);
      loopSteps.forEach((step) => step.classList.toggle('is-active', Number(step.dataset.step) === phase));
      loopTabs.forEach((tab) => {
        const active = Number(tab.dataset.loopJump) === phase;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
      });
    }
    if (loopNavBar) loopNavBar.style.transform = `scaleX(${Math.max(0.04, p).toFixed(4)})`;

    const pushP = segment(p, 0.75, 0.97);
    const pushStep = pushP < 0.08 ? 0 : pushP < 0.32 ? 1 : pushP < 0.56 ? 2 : pushP < 0.8 ? 3 : 4;
    if (loopCache.pushStep !== pushStep) {
      loopCache.pushStep = pushStep;
      loopTrack.dataset.pushStep = String(pushStep);
    }
    if (loopPipeline) loopPipeline.style.setProperty('--pp-scale', (pushStep === 0 ? 0 : clamp((pushP - 0.05) / 0.88)).toFixed(3));
  }

  function wireLoopJumps() {
    if (!loopTrack) return;
    const jump = (index) => {
      if (state.canPinLoop) {
        const targets = [0.06, 0.5, 0.96];
        const targetP = targets[index] || 0;
        const top = loopCache.top - state.headerH + targetP * loopCache.scrollable;
        window.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' });
      } else {
        const card = loopCards[index];
        if (card) card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      }
    };
    loopTabs.forEach((tab) => {
      tab.addEventListener('click', () => jump(Number(tab.dataset.loopJump)));
    });
    loopSteps.forEach((step) => {
      step.addEventListener('click', () => {
        if (state.canPinLoop) jump(Number(step.dataset.step));
      });
    });
  }

  function setCardDepth(card, travelP) {
    const nodes = $$('[data-card-depth]', card);
    nodes.forEach((node) => {
      const depth = Number(node.dataset.cardDepth || 0);
      node.style.setProperty('--py', `${((0.5 - travelP) * depth * 1.35).toFixed(1)}px`);
    });
  }

  function updateStack() {
    if (!stackWrap) return;
    const wrapRect = stackWrap.getBoundingClientRect();
    if (wrapRect.bottom < -200 || wrapRect.top > state.vh + 200) return;

    stackCards.forEach((card, i) => {
      const rect = card.getBoundingClientRect();
      const travelP = clamp((state.vh - rect.top) / (state.vh + rect.height));
      const ip = state.canStack
        ? clamp((state.vh - rect.top) / (state.vh * 0.72))
        : clamp((state.vh * 0.92 - rect.top) / (state.vh * 0.62));

      if (reduceMotion || shotMode) return;

      setCardDepth(card, travelP);
      card.classList.toggle('is-engaged', ip > 0.42);

      if (state.canStack) {
        let cover = 0;
        if (i < stackCards.length - 1) {
          const nextTop = stackCards[i + 1].getBoundingClientRect().top;
          const topNext = 82 + (i + 1) * 15;
          cover = clamp((state.vh - nextTop) / Math.max(1, state.vh - topNext));
        }
        card.style.setProperty('--cover', cover.toFixed(4));
        card.style.setProperty('--veil', (cover * 0.52).toFixed(3));
      } else {
        card.style.setProperty('--cover', '0');
        card.style.setProperty('--veil', '0');
      }

      if (card.classList.contains('sc-channels')) {
        wirePaths.forEach((item, idx) => {
          const start = item.offset;
          const local = clamp((ip - start) / (0.78 - start));
          item.progress = local;
          item.path.style.strokeDashoffset = (item.len * (1 - easeInOut(local))).toFixed(1);
          if (idx === 0 && adtTarget) adtTarget.classList.toggle('is-lit', local > 0.62);
          if (idx === 1 && icfTarget) icfTarget.classList.toggle('is-lit', local > 0.62);
        });
      }

      if (card.classList.contains('sc-transports')) {
        let linked = 0;
        trObjs.forEach((obj, idx) => {
          const on = ip > 0.2 + idx * 0.12;
          obj.classList.toggle('is-linked', on);
          if (on) linked += 1;
        });
        if (trCount && trCount.textContent !== String(linked)) trCount.textContent = String(linked);
        trPaths.forEach((path, idx) => {
          path.style.opacity = clamp((ip - 0.18 - idx * 0.05) * 4).toFixed(3);
        });
        trSteps.forEach((li, idx) => li.classList.toggle('is-lit', ip > 0.54 + idx * 0.09));
      }

      if (card.classList.contains('sc-agent')) {
        alLines.forEach((line, idx) => {
          const th = idx * 0.082;
          const v = clamp((ip - th) / 0.075);
          line.style.opacity = v.toFixed(3);
          line.style.transform = v >= 1 ? 'none' : `translate3d(0, ${((1 - v) * 10).toFixed(1)}px, 0)`;
        });
        if (exit7Pill) exit7Pill.classList.toggle('is-hot', ip > 0.32);
        const loopThresholds = [0.08, 0.26, 0.44, 0.88];
        agentLoopNodes.forEach((node, idx) => node.classList.toggle('is-lit', ip > loopThresholds[idx]));
      }
    });
  }

  function updateArch() {
    if (!archCanvas) return;
    const rect = archCanvas.getBoundingClientRect();
    if (rect.bottom < -200 || rect.top > state.vh + 200) return;

    const drawP = reduceMotion || shotMode ? 1 : clamp((state.vh - rect.top) / (state.vh * 0.62));
    archWireItems.forEach((item) => {
      const local = clamp((drawP - item.off) / 0.58);
      item.drawn = easeOut(local);
      item.path.style.strokeDashoffset = reduceMotion || shotMode ? '0' : (item.len * (1 - item.drawn)).toFixed(1);
    });

    const parallaxSettle = reduceMotion || shotMode || state.vw <= 1100
      ? 0
      : clamp((rect.top - state.headerH) / (state.vh * 0.5));
    $$('.arch-col', archCanvas).forEach((col) => {
      const base = Number(col.dataset.parallaxY || 0);
      col.style.setProperty('--py', `${(base * parallaxSettle).toFixed(1)}px`);
    });
  }

  function updateStartAndCta() {
    if (startSteps && !reduceMotion && !shotMode) {
      const rect = startSteps.getBoundingClientRect();
      if (rect.bottom > -100 && rect.top < state.vh + 100) {
        const p = clamp((state.vh * 0.74 - rect.top) / Math.max(1, rect.height * 0.86));
        startSteps.style.setProperty('--rail-p', p.toFixed(4));
        stepItems.forEach((step) => {
          const r = step.getBoundingClientRect();
          step.classList.toggle('is-lit', r.top < state.vh * 0.74);
        });
      }
    } else if (startSteps) {
      startSteps.style.setProperty('--rail-p', '1');
      stepItems.forEach((step) => step.classList.add('is-lit'));
    }

    if (ctaHorizon && ctaGlow && !reduceMotion && !shotMode) {
      const rect = ctaHorizon.getBoundingClientRect();
      if (rect.bottom > -100 && rect.top < state.vh + 100) {
        const p = easeOut(clamp((state.vh - rect.top) / (state.vh * 0.85)));
        ctaGlow.style.setProperty('--py', `${((1 - p) * 140).toFixed(1)}px`);
      }
    }
  }

  /* ------------------------------------------------------------ ambient packets */
  let ambientRunning = false;

  function ambientFrame(now) {
    const seconds = now * 0.001;
    let keepRunning = false;

    if (!reduceMotion && !shotMode && !document.hidden) {
      if (heroVisible && state.canHero && finePointer.matches) {
        pointerX = lerp(pointerX, pointerTargetX, 0.08);
        pointerY = lerp(pointerY, pointerTargetY, 0.08);
        if (Math.abs(pointerX - pointerTargetX) > 0.001 || Math.abs(pointerY - pointerTargetY) > 0.001) {
          updateHero();
          keepRunning = true;
        } else if (Math.abs(pointerTargetX) > 0.001) {
          updateHero();
          keepRunning = true;
        }
      }

      if (channelsVisible) {
        chanPackets.forEach((packet) => {
          const wire = wirePaths.find((w) => `#${w.path.id}` === packet.wireId);
          const ready = wire ? clamp((wire.progress - 0.35) * 2) : 0;
          if (packet.path && ready > 0.05) {
            const pos = (seconds * 0.42 + packet.phase) % 1;
            const pt = packet.path.getPointAtLength(packet.len * pos);
            packet.circle.setAttribute('cx', pt.x.toFixed(1));
            packet.circle.setAttribute('cy', pt.y.toFixed(1));
            packet.circle.style.opacity = (Math.sin(pos * Math.PI) * ready).toFixed(2);
            keepRunning = true;
          } else {
            packet.circle.style.opacity = '0';
          }
        });
      }

      if (archVisible) {
        archPacketItems.forEach((item) => {
          if (!item.path) return;
          const wire = archWireItems.find((w) => w.path === item.path);
          const drawn = wire ? wire.drawn : 1;
          const pos = (seconds * 0.2 + item.phase) % 1;
          const pt = item.path.getPointAtLength(item.len * pos);
          item.circle.setAttribute('cx', pt.x.toFixed(1));
          item.circle.setAttribute('cy', pt.y.toFixed(1));
          item.circle.style.opacity = (Math.sin(pos * Math.PI) * clamp(drawn * 1.4 - 0.4)).toFixed(2);
          keepRunning = true;
        });
      }
    }

    if (keepRunning) {
      requestAnimationFrame(ambientFrame);
    } else {
      ambientRunning = false;
    }
  }

  function ensureAmbient() {
    if (!ambientRunning && !reduceMotion && !shotMode) {
      ambientRunning = true;
      requestAnimationFrame(ambientFrame);
    }
  }

  /* ------------------------------------------------------------ main scheduler */
  let ticking = false;
  function tick() {
    ticking = false;
    updateChrome();
    updateHero();
    updateLoop();
    updateStack();
    updateArch();
    updateStartAndCta();
  }

  function requestTick() {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(tick);
    }
  }

  function wireVisibilityGates() {
    if (!('IntersectionObserver' in window)) {
      heroVisible = true;
      channelsVisible = true;
      archVisible = true;
      ensureAmbient();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.target === heroSection) heroVisible = entry.isIntersecting;
        if (entry.target === stackWrap) channelsVisible = entry.isIntersecting;
        if (entry.target === archCanvas) archVisible = entry.isIntersecting;
      });
      ensureAmbient();
      requestTick();
    }, { rootMargin: '120px 0px' });
    [heroSection, stackWrap, archCanvas].filter(Boolean).forEach((el) => observer.observe(el));

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) ensureAmbient();
    });
  }

  function wirePointer() {
    if (!heroSection) return;
    heroSection.addEventListener('pointermove', (event) => {
      if (!finePointer.matches || reduceMotion || shotMode) return;
      pointerTargetX = (event.clientX / Math.max(1, state.vw)) * 2 - 1;
      pointerTargetY = (event.clientY / Math.max(1, state.vh)) * 2 - 1;
      ensureAmbient();
    }, { passive: true });
    heroSection.addEventListener('pointerleave', () => {
      pointerTargetX = 0;
      pointerTargetY = 0;
      ensureAmbient();
    }, { passive: true });
  }

  function resetStaticState() {
    $$('[data-reveal]').forEach((el) => el.classList.add('revealed'));
    if (loopTrack) {
      loopTrack.classList.remove('is-pinned');
      loopTrack.dataset.pushStep = '4';
      loopCards.forEach((card) => {
        card.style.transform = '';
        card.style.opacity = '';
        card.style.zIndex = '';
      });
    }
    if (stackWrap) stackWrap.classList.remove('is-pinned');
    wirePaths.forEach((item) => { item.path.style.strokeDashoffset = '0'; item.progress = 1; });
    chanPackets.forEach((packet) => { packet.circle.style.opacity = '0.8'; });
    archWireItems.forEach((item) => { item.path.style.strokeDashoffset = '0'; item.drawn = 1; });
    archPacketItems.forEach((item) => { item.circle.style.opacity = '0.8'; });
    if (trCount) trCount.textContent = String(trObjs.length || 3);
    trObjs.forEach((obj) => obj.classList.add('is-linked'));
    trSteps.forEach((li) => li.classList.add('is-lit'));
    trPaths.forEach((path) => { path.style.opacity = '1'; });
    agentLoopNodes.forEach((node) => node.classList.add('is-lit'));
    if (adtTarget) adtTarget.classList.add('is-lit');
    if (icfTarget) icfTarget.classList.add('is-lit');
    alLines.forEach((line) => { line.style.opacity = '1'; line.style.transform = 'none'; });
  }

  function init() {
    measure();
    wireReveal();
    wireLoopJumps();
    wireVisibilityGates();
    wirePointer();

    if (reduceMotion || shotMode) resetStaticState();

    window.addEventListener('scroll', requestTick, { passive: true });
    window.addEventListener('resize', () => {
      requestAnimationFrame(() => {
        measure();
        if (reduceMotion || shotMode) resetStaticState();
        requestTick();
      });
    }, { passive: true });

    mqReduce.addEventListener('change', (event) => {
      reduceMotion = shotMode || event.matches;
      requestAnimationFrame(() => {
        measure();
        if (reduceMotion) resetStaticState();
        requestTick();
        ensureAmbient();
      });
    });

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        measure();
        requestTick();
      });
    }

    requestTick();
    ensureAmbient();
    window.setTimeout(() => {
      measure();
      requestTick();
    }, 400);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
