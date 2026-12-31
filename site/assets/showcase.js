/* abap-cli project site — interactive showpiece layer. */
(() => {
  'use strict';

  const doc = document.documentElement;
  const shotMode = doc.classList.contains('shot-mode') || new URLSearchParams(window.location.search).get('shot') === '1';
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  let still = shotMode || mqReduce.matches;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fitCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /* =====================================================================
     1. Hero circuit field — PCB traces, flowing packets, cursor lens
     ===================================================================== */
  function initCircuitField() {
    const canvas = $('#hero-circuit');
    const hero = $('#top');
    if (!canvas || !hero) return;

    const COLORS = {
      adt: [45, 91, 227],
      icf: [124, 58, 237],
      auto: [8, 145, 178],
    };
    const KEYS = ['adt', 'icf', 'auto'];
    let traces = [];
    let packets = [];
    let vias = [];
    let w = 0;
    let h = 0;
    let visible = true;
    let rafId = 0;
    let lastTime = 0;
    const pointer = { x: -9999, y: -9999, active: false };

    function buildNetwork() {
      const rand = mulberry32(20261231);
      traces = [];
      packets = [];
      vias = [];

      const count = w < 760 ? 12 : 22;
      for (let i = 0; i < count; i++) {
        const fromLeft = i % 2 === 0;
        const key = KEYS[i % KEYS.length];
        let x0;
        let y0;
        let x1;
        let y1;

        if (i < count * 0.75) {
          x0 = fromLeft ? -20 : w + 20;
          y0 = h * (0.06 + rand() * 0.88);
          x1 = fromLeft ? w * (0.24 + rand() * 0.16) : w * (0.6 + rand() * 0.16);
          y1 = h * (0.52 + rand() * 0.42);
        } else {
          x0 = fromLeft ? w * (0.05 + rand() * 0.15) : w * (0.8 + rand() * 0.15);
          y0 = -20;
          x1 = fromLeft ? w * (0.2 + rand() * 0.2) : w * (0.6 + rand() * 0.2);
          y1 = h * (0.45 + rand() * 0.4);
        }

        const dx = Math.abs(x1 - x0);
        const dy = y1 - y0;
        const diag = Math.min(dx * 0.38, Math.abs(dy));
        const sx = x1 >= x0 ? 1 : -1;
        const sy = dy >= 0 ? 1 : -1;
        const midX = x0 + (x1 - x0) * (0.38 + rand() * 0.24);

        const pts = [
          { x: x0, y: y0 },
          { x: midX - diag * 0.5 * sx, y: y0 },
          { x: midX + diag * 0.5 * sx, y: y0 + sy * diag },
          { x: x1, y: y1 },
        ];

        const segs = [];
        let total = 0;
        for (let s = 0; s < pts.length - 1; s++) {
          const len = Math.hypot(pts[s + 1].x - pts[s].x, pts[s + 1].y - pts[s].y);
          segs.push({ a: pts[s], b: pts[s + 1], len, start: total });
          total += len;
        }
        traces.push({ pts, segs, total, key });

        vias.push({ x: pts[0].x, y: pts[0].y, key, r: 3 }, { x: x1, y: y1, key, r: 3.5 });
        if (rand() > 0.45) vias.push({ x: midX, y: y0, key, r: 2 });

        const per = w < 760 ? 2 : 3;
        for (let k = 0; k < per; k++) {
          packets.push({
            trace: traces.length - 1,
            t: rand(),
            speed: (0.05 + rand() * 0.08) / Math.max(1, total / 900),
            dir: 1,
          });
        }
      }
    }

    function pointOnTrace(trace, t) {
      const target = clamp(t, 0, 1) * trace.total;
      for (const seg of trace.segs) {
        if (target <= seg.start + seg.len || seg === trace.segs[trace.segs.length - 1]) {
          const local = seg.len > 0 ? (target - seg.start) / seg.len : 0;
          return {
            x: seg.a.x + (seg.b.x - seg.a.x) * local,
            y: seg.a.y + (seg.b.y - seg.a.y) * local,
          };
        }
      }
      return trace.pts[0];
    }

    function render(dt, time) {
      const { ctx } = fitCanvas(canvas);
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const trace of traces) {
        const rgb = COLORS[trace.key];
        ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.085)`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(trace.pts[0].x, trace.pts[0].y);
        for (let s = 1; s < trace.pts.length; s++) ctx.lineTo(trace.pts[s].x, trace.pts[s].y);
        ctx.stroke();

        if (pointer.active) {
          ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.34)`;
          ctx.lineWidth = 1.6;
          for (const seg of trace.segs) {
            const mx = (seg.a.x + seg.b.x) / 2;
            const my = (seg.a.y + seg.b.y) / 2;
            if (Math.hypot(mx - pointer.x, my - pointer.y) < 130) {
              ctx.beginPath();
              ctx.moveTo(seg.a.x, seg.a.y);
              ctx.lineTo(seg.b.x, seg.b.y);
              ctx.stroke();
            }
          }
        }
      }

      for (const via of vias) {
        const rgb = COLORS[via.key];
        ctx.beginPath();
        ctx.arc(via.x, via.y, via.r + 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.07)`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(via.x, via.y, via.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.32)`;
        ctx.fill();
      }

      for (const packet of packets) {
        if (!still) {
          packet.t += packet.speed * packet.dir * dt;
          if (packet.t > 1.04) packet.t = -0.04;
          if (packet.t < -0.04) packet.t = 1.04;
        }
        const trace = traces[packet.trace];
        const rgb = COLORS[trace.key];
        const head = pointOnTrace(trace, packet.t);
        const near = pointer.active && Math.hypot(head.x - pointer.x, head.y - pointer.y) < 140;
        let px = head.x;
        let py = head.y;

        if (near) {
          const dx = head.x - pointer.x;
          const dy = head.y - pointer.y;
          const d = Math.hypot(dx, dy) || 1;
          const push = (1 - d / 140) * 16;
          px += (dx / d) * push;
          py += (dy / d) * push;
        }

        for (let tail = 5; tail >= 1; tail--) {
          const tp = pointOnTrace(trace, packet.t - tail * 0.012);
          ctx.beginPath();
          ctx.arc(px - (px - tp.x), py - (py - tp.y), near ? 2.4 : 1.8, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(0.1 * (6 - tail) / 5).toFixed(3)})`;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(px, py, near ? 3.2 : 2.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${near ? 0.85 : 0.55})`;
        ctx.fill();
      }

      if (pointer.active) {
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 44 + Math.sin(time * 0.003) * 4, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(45, 91, 227, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    function resize() {
      w = hero.offsetWidth;
      h = hero.offsetHeight;
      fitCanvas(canvas);
      buildNetwork();
      render(0, performance.now());
    }

    function loop(now) {
      rafId = 0;
      if (still || !visible || document.hidden) return;
      const dt = Math.min(0.05, (now - (lastTime || now)) / 1000);
      lastTime = now;
      render(dt, now);
      rafId = requestAnimationFrame(loop);
    }

    function ensureLoop() {
      if (!still && visible && !document.hidden && !rafId) {
        lastTime = 0;
        rafId = requestAnimationFrame(loop);
      }
    }

    hero.addEventListener('pointermove', (event) => {
      const rect = hero.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
      if (still) render(0, performance.now());
    }, { passive: true });
    hero.addEventListener('pointerleave', () => {
      pointer.active = false;
      if (still) render(0, performance.now());
    }, { passive: true });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = Boolean(entries[0] && entries[0].isIntersecting);
        if (visible) ensureLoop();
      }, { rootMargin: '80px 0px' }).observe(hero);
    }
    document.addEventListener('visibilitychange', ensureLoop);
    window.addEventListener('resize', () => {
      resize();
    }, { passive: true });

    resize();
    ensureLoop();

    mqReduce.addEventListener('change', () => {
      still = shotMode || mqReduce.matches;
      if (still) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        render(0, performance.now());
      } else {
        ensureLoop();
      }
    });
  }

  /* =====================================================================
     2. Spring-physics draggable terminal + typing-synced pipeline HUD
     ===================================================================== */
  function initTerminalPhysics() {
    const terminal = $('#hero-terminal');
    const tilt = $('#hero-tilt');
    if (!terminal || !tilt) return;

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let x = 0;
    let y = 0;
    let vx = 0;
    let vy = 0;
    let lastX = 0;
    let lastY = 0;
    let rafId = 0;

    function apply() {
      tilt.style.setProperty('--drag-x', `${x.toFixed(2)}px`);
      tilt.style.setProperty('--drag-y', `${y.toFixed(2)}px`);
      const rz = clamp(vx * 0.35 + x * 0.016, -6.5, 6.5);
      tilt.style.setProperty('--drag-rz', `${rz.toFixed(2)}deg`);
    }

    function stepSpring() {
      rafId = 0;
      if (dragging) {
        const tx = clamp(lastX - startX, -170, 170);
        const ty = clamp(lastY - startY, -110, 110);
        vx = (tx - x) * 0.45;
        vy = (ty - y) * 0.45;
        x += vx;
        y += vy;
        apply();
        rafId = requestAnimationFrame(stepSpring);
        return;
      }
      vx = (vx - x * 0.11) * 0.84;
      vy = (vy - y * 0.11) * 0.84;
      x += vx;
      y += vy;
      apply();
      if (Math.abs(x) > 0.05 || Math.abs(y) > 0.05 || Math.abs(vx) > 0.05 || Math.abs(vy) > 0.05) {
        rafId = requestAnimationFrame(stepSpring);
      } else {
        x = 0;
        y = 0;
        vx = 0;
        vy = 0;
        apply();
      }
    }

    function kick() {
      if (!rafId && !still) rafId = requestAnimationFrame(stepSpring);
    }

    terminal.addEventListener('pointerdown', (event) => {
      if (still || event.pointerType !== 'mouse' || event.button !== 0) return;
      if (event.target.closest('button, a')) return;
      dragging = true;
      startX = event.clientX - x;
      startY = event.clientY - y;
      lastX = event.clientX;
      lastY = event.clientY;
      vx = 0;
      vy = 0;
      terminal.classList.add('is-dragging');
      try { terminal.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      kick();
    });

    terminal.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      lastX = event.clientX;
      lastY = event.clientY;
    });

    const release = () => {
      if (!dragging) return;
      dragging = false;
      vx *= 1.35;
      vy *= 1.35;
      terminal.classList.remove('is-dragging');
      kick();
    };
    terminal.addEventListener('pointerup', release);
    terminal.addEventListener('pointercancel', release);

    const body = $('#terminal-body');
    const status = $('#tp-status');
    const stages = {
      pull: $('.tp-stage[data-tp="pull"]'),
      edit: $('.tp-stage[data-tp="edit"]'),
      push: $('.tp-stage[data-tp="push"]'),
      verify: $('.tp-stage[data-tp="verify"]'),
    };
    if (!body || !status) return;

    let scheduled = false;
    function updatePipeline() {
      scheduled = false;
      const lines = $$('.t-line', body).map((el) => ({ text: el.textContent, type: Array.from(el.classList).find((c) => c.startsWith('t-') && c !== 't-line') || '' }));
      const state = { pull: 0, edit: 0, push: 0, verify: 0, statusText: 'running', statusKind: '' };

      for (const line of lines) {
        if (line.type === 't-agent') {
          state.statusText = 'agent loop';
        } else if (line.text.includes('abap pull')) {
          state.pull = 1;
          if (state.verify === 0) state.statusText = 'pulling';
        } else if (line.type === 't-dim' && line.text.includes('edit')) {
          state.pull = 2;
          state.edit = 1;
          state.statusText = 'editing';
        } else if (line.text.includes('abap transport create')) {
          state.push = 1;
          state.verify = 0;
          state.statusText = 'transport';
          state.statusKind = '';
        } else if (line.text.includes('abap push')) {
          if (state.pull > 0) state.pull = 2;
          state.edit = 2;
          state.push = 1;
          state.verify = 0;
          state.statusText = 'pushing';
          state.statusKind = '';
        } else if (line.type === 't-error' || line.text.startsWith('Error [')) {
          state.statusText = 'exit 7 · retry';
          state.statusKind = 'err';
        } else if (line.text.includes('Created transport request')) {
          state.statusText = 'retrying';
          state.statusKind = '';
        } else if (line.text.includes('activated') && line.type === 't-ok') {
          state.pull = 2;
          state.edit = 2;
          state.push = 2;
          state.verify = 2;
          state.statusText = 'exit 0';
          state.statusKind = 'ok';
        }
      }

      Object.entries(stages).forEach(([key, el]) => {
        if (!el) return;
        el.classList.toggle('is-active', state[key] === 1);
        el.classList.toggle('is-done', state[key] === 2);
        el.classList.toggle('is-error', key === 'push' && state.statusKind === 'err' && state.push === 1);
      });
      status.className = `tp-status${state.statusKind ? ' ' + state.statusKind : ''}`;
      status.textContent = state.statusText;
    }

    function schedulePipeline() {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(updatePipeline);
      }
    }

    new MutationObserver(schedulePipeline).observe(body, { childList: true, characterData: true, subtree: true });
    updatePipeline();
  }

  /* =====================================================================
     3. Object constellation — 52 real types, physics, two-way filter sync
     ===================================================================== */
  function initConstellation() {
    const canvas = $('#type-constellation');
    const rows = Array.isArray(window.ABAP_OBJECTS) ? window.ABAP_OBJECTS : [];
    if (!canvas || !rows.length) return;

    const tooltip = $('#cp-tooltip');
    const codeEl = $('#cp-code');
    const infoEl = $('#cp-info');
    const foot = $('#cp-foot');
    const filterNote = $('#cp-filter-note');
    const searchInput = $('#type-search');
    const COLORS = {
      adt: { fill: '#2d5be3', soft: 'rgba(45, 91, 227, 0.13)' },
      icf: { fill: '#7c3aed', soft: 'rgba(124, 58, 237, 0.13)' },
      auto: { fill: '#0891b2', soft: 'rgba(8, 145, 178, 0.13)' },
    };
    const CLUSTERS = [
      { id: 'source', tag: 'SOURCE' },
      { id: 'cds', tag: 'CDS / RAP' },
      { id: 'ddic', tag: 'DDIC' },
      { id: 'services', tag: 'SERVICES' },
      { id: 'jobs', tag: 'JOBS / ATC' },
      { id: 'security', tag: 'SECURITY' },
      { id: 'aff', tag: 'AFF BASIS' },
    ];
    const LANDMARKS = new Set(['CLAS', 'INTF', 'TABL', 'DDLS', 'PROG', 'MSAG', 'ENHO', 'SBND']);

    let w = 0;
    let h = 0;
    let nodes = [];
    let clusters = [];
    let visible = false;
    let rafId = 0;
    let hovered = -1;
    let selectedCode = '';
    let matchSet = new Set(rows.map((r) => r.code));
    let pointer = { x: -9999, y: -9999, active: false };

    function layoutNodes() {
      w = canvas.clientWidth || canvas.parentElement.clientWidth || 800;
      h = canvas.clientHeight || 420;
      const mobile = w < 760;
      const rand = mulberry32(42);

      clusters = CLUSTERS.map((cluster, i) => {
        let x;
        let y;
        let labelSide;
        if (!mobile) {
          if (i < 4) {
            x = w * [0.13, 0.38, 0.62, 0.87][i];
            y = 126;
            labelSide = 'above';
          } else {
            x = w * [0.25, 0.5, 0.75][i - 4];
            y = 302;
            labelSide = 'below';
          }
        } else {
          if (i < 6) {
            x = w * (i % 2 === 0 ? 0.26 : 0.74);
            y = [96, 236, 376][Math.floor(i / 2)];
          } else {
            x = w * 0.5;
            y = 514;
          }
          labelSide = 'below';
        }
        return { ...cluster, x, y, labelSide, radius: 44 };
      });

      const homeNodes = [];
      const radii = mobile ? [15, 29, 42] : [24, 45, 65];
      const caps = [4, 8, 12];

      clusters.forEach((cluster, cIdx) => {
        const members = rows.filter((r) => r.category === cluster.id);
        let maxR = 20;
        members.forEach((row, j) => {
          let remaining = j;
          let ringIdx = 0;
          while (ringIdx < caps.length - 1 && remaining >= caps[ringIdx]) {
            remaining -= caps[ringIdx];
            ringIdx += 1;
          }
          const usedBefore = caps.slice(0, ringIdx).reduce((a, b) => a + b, 0);
          const count = Math.max(1, Math.min(caps[ringIdx], members.length - usedBefore));
          const angle = (j * 0.37) + cIdx * 0.6 + ringIdx * 0.42 + (remaining / count) * Math.PI * 2;
          const ringR = (radii[ringIdx] || radii[radii.length - 1]) + (rand() - 0.5) * 3;
          maxR = Math.max(maxR, ringR);
          const hx = cluster.x + Math.cos(angle) * ringR;
          const hy = cluster.y + Math.sin(angle) * ringR;
          homeNodes.push({
            row,
            clusterIdx: cIdx,
            homeX: hx,
            homeY: hy,
            x: hx,
            y: hy,
            vx: 0,
            vy: 0,
            phase: rand() * Math.PI * 2,
          });
        });
        cluster.radius = maxR + 11;
      });

      homeNodes.forEach((n) => { n.x = n.homeX; n.y = n.homeY; });
      nodes = homeNodes;
      fitCanvas(canvas);
    }

    function capSummary(row) {
      const create = row.create === 'direct' ? 'C' : row.create === 'none' ? '' : 'C*';
      const pull = row.pull ? 'R' : '';
      const push = row.push ? 'U' : '';
      const del = row.delete === 'direct' || row.delete === 'tmp' ? 'D' : '';
      return [create, pull, push, del].filter(Boolean).join(' · ') || 'read';
    }

    function draw(time) {
      const { ctx } = fitCanvas(canvas);
      ctx.clearRect(0, 0, w, h);

      const byId = (id) => clusters.find((c) => c.id === id);
      const bridges = [['source', 'ddic'], ['cds', 'ddic'], ['source', 'services'], ['ddic', 'security'], ['source', 'jobs']];
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.lineWidth = 1.2;
      for (const [aId, bId] of bridges) {
        const a = byId(aId);
        const b = byId(bId);
        if (!a || !b) continue;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2 - 34;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(mx, my, b.x, b.y);
        ctx.strokeStyle = 'rgba(124, 58, 237, 0.11)';
        ctx.stroke();
      }
      ctx.restore();

      for (const c of clusters) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(45, 91, 227, 0.035)';
        ctx.fill();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(45, 91, 227, 0.2)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const hoveredCluster = hovered >= 0 && nodes[hovered] ? nodes[hovered].clusterIdx : -1;

      nodes.forEach((n, idx) => {
        const matched = matchSet.has(n.row.code);
        const active = idx === hovered || n.row.code === selectedCode;
        ctx.beginPath();
        ctx.moveTo(clusters[n.clusterIdx].x, clusters[n.clusterIdx].y);
        ctx.lineTo(n.x, n.y);
        ctx.strokeStyle = active
          ? 'rgba(45, 91, 227, 0.55)'
          : n.clusterIdx === hoveredCluster ? 'rgba(45, 91, 227, 0.26)'
            : matched ? 'rgba(45, 91, 227, 0.14)' : 'rgba(100, 116, 139, 0.03)';
        ctx.lineWidth = active ? 1.4 : 1;
        ctx.stroke();
      });

      for (const c of clusters) {
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#2d5be3';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.rect(-3.2, -3.2, 6.4, 6.4);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      nodes.forEach((n, idx) => {
        const matched = matchSet.has(n.row.code);
        const active = idx === hovered || n.row.code === selectedCode;
        const color = (COLORS[n.row.channel] || COLORS.adt).fill;
        const alpha = active ? 1 : matched ? 0.95 : 0.18;
        const r = active ? 6.5 : matched ? 4.2 : 2.8;

        ctx.save();
        ctx.globalAlpha = alpha;
        if (active) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 7 + (still ? 0 : Math.sin(time * 0.005) * 2), 0, Math.PI * 2);
          ctx.fillStyle = (COLORS[n.row.channel] || COLORS.adt).soft;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
      });

      clusters.forEach((c, cIdx) => {
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(c.tag).width + 16;
        const ly = c.labelSide === 'above' ? c.y - c.radius - 12 : c.y + c.radius + 12;
        const lx = clamp(c.x, tw / 2 + 8, w - tw / 2 - 8);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = cIdx === hoveredCluster ? 'rgba(45, 91, 227, 0.5)' : 'rgba(45, 91, 227, 0.2)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx - tw / 2, ly - 9, tw, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = cIdx === hoveredCluster ? '#1d4ed8' : '#3b4b6b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(c.tag, lx, ly + 0.5);
      });

      nodes.forEach((n, idx) => {
        const matched = matchSet.has(n.row.code);
        const active = idx === hovered || n.row.code === selectedCode;
        const showLabel = active || (matched && (matchSet.size <= 14 || (matchSet.size === rows.length && w >= 760 && LANDMARKS.has(n.row.code))));
        if (!showLabel) return;

        const c = clusters[n.clusterIdx];
        const dx = n.x - c.x;
        const dy = n.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        const ux = dx / d;
        const uy = dy / d;
        ctx.save();
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const label = n.row.code;
        const tw = ctx.measureText(label).width;
        const rightSide = ux >= -0.2;
        const ax = clamp(n.x + ux * 10, 6, w - tw - 6);
        const ay = clamp(n.y + uy * 12, 12, h - 12);
        const boxX = rightSide ? ax - 3 : ax - tw - 3;
        ctx.fillStyle = active ? '#ffffff' : 'rgba(255,255,255,0.9)';
        ctx.strokeStyle = active ? 'rgba(45,91,227,0.4)' : 'rgba(15,23,42,0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(boxX, ay - 8, tw + 6, 16, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = active ? '#1d4ed8' : '#475569';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, boxX + 3, ay + 0.5);
        ctx.restore();
      });
    }

    function tick(time) {
      rafId = 0;
      if (still || !visible || document.hidden) return;

      nodes.forEach((n, idx) => {
        const tx = n.homeX + Math.sin(time * 0.0008 + n.phase) * 2.8;
        const ty = n.homeY + Math.cos(time * 0.0007 + n.phase) * 2.8;
        n.vx = (n.vx + (tx - n.x) * 0.045) * 0.85;
        n.vy = (n.vy + (ty - n.y) * 0.045) * 0.85;

        if (pointer.active && idx !== hovered) {
          const dx = n.x - pointer.x;
          const dy = n.y - pointer.y;
          const d = Math.hypot(dx, dy);
          if (d < 70 && d > 0.5) {
            const force = (1 - d / 70) * 0.7;
            n.vx += (dx / d) * force;
            n.vy += (dy / d) * force;
          }
        }
        n.x += n.vx;
        n.y += n.vy;
      });

      draw(time);
      rafId = requestAnimationFrame(tick);
    }

    function ensureTick() {
      if (!still && visible && !document.hidden && !rafId) {
        rafId = requestAnimationFrame(tick);
      }
    }

    function resetReadout() {
      if (codeEl) codeEl.textContent = matchSet.size + ' / ' + rows.length;
      if (infoEl) infoEl.textContent = 'types highlighted';
    }

    function showNodeTooltip(index) {
      const n = nodes[index];
      if (!n || !tooltip) return;
      const row = n.row;
      tooltip.innerHTML = '<strong>' + esc(row.code) + ' · ' + esc(row.channel.toUpperCase()) + '</strong>'
        + '<span class="tt-name">' + esc(row.name) + '</span>'
        + '<span class="tt-caps">' + esc(capSummary(row)) + ' · ' + esc(row.artifacts) + '</span>';
      tooltip.hidden = false;
      const left = clamp(n.x + 14, 8, Math.max(8, w - 230));
      const top = n.y > h - 96 ? n.y - 78 : n.y + 12;
      tooltip.style.left = left.toFixed(1) + 'px';
      tooltip.style.top = top.toFixed(1) + 'px';
      if (codeEl) codeEl.textContent = row.code;
      if (infoEl) infoEl.textContent = row.name;
    }

    function hitTest(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      let best = -1;
      let bestD = 24;
      nodes.forEach((n, idx) => {
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < bestD) { bestD = d; best = idx; }
      });
      return { index: best, x, y };
    }

    canvas.addEventListener('pointermove', (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      pointer.x = x;
      pointer.y = y;
      pointer.active = event.pointerType === 'mouse';

      let nextHover = -1;
      if (hovered >= 0 && nodes[hovered] && Math.hypot(nodes[hovered].x - x, nodes[hovered].y - y) < 34) {
        nextHover = hovered;
      } else {
        let bestD = 24;
        nodes.forEach((n, idx) => {
          const d = Math.hypot(n.x - x, n.y - y);
          if (d < bestD) { bestD = d; nextHover = idx; }
        });
      }
      if (nextHover !== hovered) {
        hovered = nextHover;
        if (hovered >= 0) showNodeTooltip(hovered);
        else {
          if (tooltip) tooltip.hidden = true;
          resetReadout();
        }
      }
      canvas.style.cursor = hovered >= 0 ? 'pointer' : 'default';
      if (still) draw(performance.now());
    }, { passive: true });

    canvas.addEventListener('pointerleave', () => {
      hovered = -1;
      pointer.active = false;
      if (tooltip) tooltip.hidden = true;
      resetReadout();
      if (still) draw(performance.now());
    }, { passive: true });

    canvas.addEventListener('click', (event) => {
      const idx = hovered >= 0 ? hovered : hitTest(event.clientX, event.clientY).index;
      if (idx < 0) return;
      const code = nodes[idx].row.code;
      if (searchInput) {
        searchInput.value = selectedCode === code ? '' : code;
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        selectedCode = searchInput.value.trim();
      }
      draw(performance.now());
    });

    $('#cp-clear')?.addEventListener('click', () => {
      selectedCode = '';
      const reset = $('#matrix-reset');
      if (reset) reset.click();
      else if (searchInput) {
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    const tbody = $('#type-rows');
    function syncFromMatrix() {
      if (!tbody) return;
      const codes = $$('.type-code', tbody).map((el) => el.textContent.trim());
      matchSet = new Set(codes);
      if (selectedCode && searchInput && searchInput.value.trim() !== selectedCode) selectedCode = '';
      if (foot && filterNote) {
        const filtered = matchSet.size < rows.length;
        foot.hidden = !filtered;
        if (filtered) {
          filterNote.textContent = selectedCode
            ? selectedCode + ' — ' + (nodes.find((n) => n.row.code === selectedCode)?.row.name || '')
            : matchSet.size + ' / ' + rows.length + ' types highlighted';
        }
      }
      resetReadout();
      if (still) draw(performance.now());
    }
    if (tbody && 'MutationObserver' in window) {
      new MutationObserver(syncFromMatrix).observe(tbody, { childList: true });
    }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = Boolean(entries[0] && entries[0].isIntersecting);
        if (visible) ensureTick();
      }, { rootMargin: '80px 0px' }).observe(canvas);
    } else {
      visible = true;
    }

    window.addEventListener('resize', () => {
      layoutNodes();
      draw(performance.now());
    }, { passive: true });

    layoutNodes();
    syncFromMatrix();
    draw(performance.now());
    ensureTick();

    document.addEventListener('visibilitychange', ensureTick);
    mqReduce.addEventListener('change', () => {
      still = shotMode || mqReduce.matches;
      if (still) {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        nodes.forEach((n) => { n.x = n.homeX; n.y = n.homeY; });
        draw(performance.now());
      } else {
        ensureTick();
      }
    });
  }

  /* =====================================================================
     4. Command Studio — real schema-driven command composer
     ===================================================================== */
  function initStudio() {
    const schemas = window.ABAP_COMMANDS || {};
    const select = $('#studio-select');
    const flagsHost = $('#studio-flags');
    const cmdCode = $('#studio-cmd');
    const copyBtn = $('#studio-copy');
    const descEl = $('#studio-desc');
    const groupEl = $('#studio-group');
    if (!select || !flagsHost || !cmdCode || !Object.keys(schemas).length) return;

    const names = Object.keys(schemas).filter((n) => n !== 'all' && schemas[n] && Array.isArray(schemas[n].options));
    const state = { name: names.includes('push') ? 'push' : names[0], flags: {}, positionals: [] };

    function tokenize(input) {
      const out = [];
      let cur = '';
      let q = null;
      for (const ch of String(input)) {
        if (q) {
          if (ch === q) q = null;
          else cur += ch;
        } else if (ch === "'" || ch === '"') {
          q = ch;
        } else if (/\s/.test(ch)) {
          if (cur) { out.push(cur); cur = ''; }
        } else {
          cur += ch;
        }
      }
      if (cur) out.push(cur);
      return out;
    }

    function formatToken(token) {
      return /\s/.test(token) ? `"${token}"` : token;
    }

    function loadCommand(name) {
      state.name = name;
      state.flags = {};
      state.positionals = [];
      const schema = schemas[name] || {};
      (schema.options || []).forEach((opt) => {
        state.flags[opt.name] = { on: Boolean(opt.required), value: '' };
      });

      const example = (schema.examples || [])[0];
      if (example && example.command) {
        const tokens = tokenize(example.command).slice(2);
        for (let i = 0; i < tokens.length; i++) {
          const token = tokens[i];
          if (token.startsWith('--')) {
            const eq = token.indexOf('=');
            const flag = eq > 0 ? token.slice(0, eq) : token;
            const opt = (schema.options || []).find((o) => o.name === flag);
            if (!opt) continue;
            if (opt.value) {
              const val = eq > 0 ? token.slice(eq + 1) : (tokens[i + 1] && !tokens[i + 1].startsWith('--') ? tokens[++i] : '');
              state.flags[flag] = { on: true, value: val };
            } else {
              state.flags[flag] = { on: true, value: '' };
            }
          } else {
            state.positionals.push(token);
          }
        }
      }
      if (!state.positionals.length && name === 'push') state.positionals = ['src/zcl_my_class.clas.abap'];

      if (descEl) descEl.textContent = schema.description || '';
      if (groupEl) groupEl.textContent = `${(schema.options || []).length} flags`;
      renderFlags();
      renderOutput();
    }

    function visibleOptions(schema) {
      const options = schema.options || [];
      const scored = options.map((opt, idx) => {
        let score = idx + 100;
        if (opt.required) score = idx - 50;
        if (state.flags[opt.name] && state.flags[opt.name].on) score = idx - 100;
        if (['--tr', '--dry-run', '--atomic', '--yes', '--json', '--check-only', '--all', '--file'].includes(opt.name)) score -= 10;
        return { opt, score };
      });
      scored.sort((a, b) => a.score - b.score);
      const chosen = scored.slice(0, 6).map((s) => s.opt);
      return { chosen, remaining: options.filter((o) => !chosen.includes(o)) };
    }

    function openInBrowser() {
      const search = $('#command-search');
      if (search) {
        search.value = state.name;
        search.dispatchEvent(new Event('input', { bubbles: true }));
      }
      requestAnimationFrame(() => {
        const card = document.querySelector(`.command-card[data-command="${CSS.escape(state.name)}"]`);
        if (!card) return;
        const toggle = card.querySelector('.command-toggle');
        if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
        card.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
      });
    }

    function renderFlags() {
      const schema = schemas[state.name] || {};
      const { chosen, remaining } = visibleOptions(schema);
      flagsHost.innerHTML = chosen.map((opt) => {
        const st = state.flags[opt.name] || { on: false, value: '' };
        if (opt.value) {
          return `<span class="sf-input${st.on || st.value ? ' active' : ''}" data-flag-wrap="${esc(opt.name)}" title="${esc(opt.description || '')}">`
            + `<label for="sf-${esc(opt.name.replace(/[^a-z0-9]/gi, ''))}">${esc(opt.name)}</label>`
            + `<input id="sf-${esc(opt.name.replace(/[^a-z0-9]/gi, ''))}" type="text" data-flag-input="${esc(opt.name)}" value="${esc(st.value)}" placeholder="${esc(String(opt.value).replace(/[<>]/g, ''))}" spellcheck="false" autocomplete="off">`
            + '</span>';
        }
        return `<button type="button" class="sf-toggle${st.on ? ' on' : ''}" data-flag-toggle="${esc(opt.name)}" aria-pressed="${st.on}" title="${esc(opt.description || '')}"><i></i>${esc(opt.name)}</button>`;
      }).join('') + (remaining.length
        ? `<button type="button" class="sf-more" data-studio-more="1">+${remaining.length} flags</button>`
        : '');

      $$('[data-flag-toggle]', flagsHost).forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.flagToggle;
          state.flags[name].on = !state.flags[name].on;
          btn.classList.toggle('on', state.flags[name].on);
          btn.setAttribute('aria-pressed', String(state.flags[name].on));
          renderOutput();
        });
      });
      $$('[data-flag-input]', flagsHost).forEach((input) => {
        input.addEventListener('input', () => {
          const name = input.dataset.flagInput;
          state.flags[name].value = input.value;
          state.flags[name].on = Boolean(input.value.trim());
          const wrap = input.closest('.sf-input');
          if (wrap) wrap.classList.toggle('active', state.flags[name].on);
          renderOutput();
        });
      });
      $('[data-studio-more]', flagsHost)?.addEventListener('click', openInBrowser);
    }

    function currentTokens() {
      const schema = schemas[state.name] || {};
      const tokens = [`abap`, state.name];
      state.positionals.forEach((p) => tokens.push(formatToken(p)));
      (schema.options || []).forEach((opt) => {
        const st = state.flags[opt.name];
        if (!st || !st.on) return;
        if (opt.value) {
          const v = st.value.trim();
          if (v) {
            tokens.push(opt.name);
            tokens.push(formatToken(v));
          }
        } else {
          tokens.push(opt.name);
        }
      });
      return tokens;
    }

    function renderOutput() {
      const tokens = currentTokens();
      const plain = tokens.join(' ');
      if (copyBtn) copyBtn.setAttribute('data-copy', plain);

      const html = tokens.map((token, i) => {
        if (i === 0) return `<span class="sc-cmd">${esc(token)}</span>`;
        if (i === 1) return ` <span class="sc-cmd">${esc(token)}</span>`;
        if (token.startsWith('--')) return ` <span class="sc-flag">${esc(token)}</span>`;
        const prev = tokens[i - 1] || '';
        const schema = schemas[state.name] || {};
        const prevOpt = (schema.options || []).find((o) => o.name === prev);
        const cls = prevOpt && prevOpt.value ? 'sc-val' : 'sc-pos';
        return ` <span class="${cls}">${esc(token)}</span>`;
      }).join('');
      cmdCode.innerHTML = html;
    }

    names.forEach((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      if (name === state.name) option.selected = true;
      select.append(option);
    });
    select.addEventListener('change', () => loadCommand(select.value));
    $('#studio-inspect')?.addEventListener('click', openInBrowser);

    loadCommand(state.name);
  }

  /* =====================================================================
     5. Spotlight cards & magnetic primary buttons
     ===================================================================== */
  function initMicroInteractions() {
    if (still || !finePointer) return;

    function wireSpotlight(containerSel, cardSel) {
      const container = $(containerSel);
      if (!container) return;
      let activeCard = null;
      let scheduled = false;
      let lastEvent = null;

      container.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return;
        lastEvent = event;
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          const card = lastEvent.target.closest(cardSel);
          if (activeCard && activeCard !== card) {
            activeCard.classList.remove('spot-on');
            activeCard = null;
          }
          if (!card || !container.contains(card)) return;
          activeCard = card;
          const rect = card.getBoundingClientRect();
          card.style.setProperty('--mx', `${(lastEvent.clientX - rect.left).toFixed(1)}px`);
          card.style.setProperty('--my', `${(lastEvent.clientY - rect.top).toFixed(1)}px`);
          card.classList.add('spot-on');
        });
      }, { passive: true });

      container.addEventListener('pointerleave', () => {
        if (activeCard) activeCard.classList.remove('spot-on');
        activeCard = null;
      }, { passive: true });
    }

    wireSpotlight('.bento-grid', '.bento-tile');
    wireSpotlight('#command-grid', '.command-card');

    $$('.hero-cta .btn-primary, .cta-actions .btn-primary').forEach((btn) => {
      btn.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return;
        const rect = btn.getBoundingClientRect();
        const dx = (event.clientX - (rect.left + rect.width / 2)) * 0.2;
        const dy = (event.clientY - (rect.top + rect.height / 2)) * 0.28;
        btn.style.transform = `translate3d(${clamp(dx, -9, 9).toFixed(1)}px, ${clamp(dy, -7, 7).toFixed(1)}px, 0)`;
      }, { passive: true });
      btn.addEventListener('pointerleave', () => {
        btn.style.transform = '';
      }, { passive: true });
    });
  }

  function init() {
    initCircuitField();
    initTerminalPhysics();
    initConstellation();
    initStudio();
    initMicroInteractions();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
