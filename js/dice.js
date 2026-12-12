/* dice.js — dice formula parser (2D10+14D2*1D100 …) + 3D cube throw animation */
"use strict";

const Dice = (() => {

  const ALLOWED_SIDES = [2, 4, 6, 8, 10, 12, 20, 100];
  const MAX_COUNT_PER_DIE = 1000;
  const MAX_DICE_TOTAL = 100;   // safety cap for a single expression
  const MAX_ANIMATED = 24;      // how many cubes physically tumble

  function invalid(code) {
    const e = new Error('invalid dice expression');
    e.isDiceError = true;
    e.code = code || 'syntax';
    return e;
  }

  /* ---------- tokenizer ---------- */
  function tokenize(str) {
    const s = String(str || '').replace(/\s+/g, '').toLowerCase();
    if (!s) throw invalid('empty');
    const tokens = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c >= '0' && c <= '9') {
        let j = i;
        while (j < s.length && s[j] >= '0' && s[j] <= '9') j++;
        if (j - i > 7) throw invalid('count');
        tokens.push({ t: 'num', v: parseInt(s.slice(i, j), 10) });
        i = j;
      } else if ('+-*/()d'.indexOf(c) >= 0) {
        tokens.push({ t: c });
        i++;
      } else {
        throw invalid('char');
      }
    }
    return tokens;
  }

  /* ---------- recursive-descent parser ----------
     expr   := term (('+'|'-') term)*
     term   := factor (('*'|'/') factor)*
     factor := NUM 'd' NUM | 'd' NUM | NUM | '(' expr ')'
  ---------- */
  function parse(tokens) {
    let pos = 0;
    const peek = () => tokens[pos];
    function expect(t) {
      if (tokens[pos] && tokens[pos].t === t) return tokens[pos++];
      throw invalid('syntax');
    }
    function expr() {
      let node = term();
      while (peek() && (peek().t === '+' || peek().t === '-')) {
        const op = tokens[pos++].t;
        node = { op, a: node, b: term() };
      }
      return node;
    }
    function term() {
      let node = factor();
      while (peek() && (peek().t === '*' || peek().t === '/')) {
        const op = tokens[pos++].t;
        node = { op, a: node, b: factor() };
      }
      return node;
    }
    function factor() {
      const p = peek();
      if (p && p.t === '(') { pos++; const n = expr(); expect(')'); return n; }
      if (p && p.t === 'num') {
        const num = tokens[pos++].v;
        if (peek() && peek().t === 'd') {
          pos++;
          const sides = expect('num').v;
          if (ALLOWED_SIDES.indexOf(sides) < 0) throw invalid('sides');
          if (num < 1 || num > MAX_COUNT_PER_DIE) throw invalid('count');
          return { op: 'dice', count: num, sides };
        }
        return { op: 'const', v: num };
      }
      if (p && p.t === 'd') {
        pos++;
        const sides = expect('num').v;
        if (ALLOWED_SIDES.indexOf(sides) < 0) throw invalid('sides');
        return { op: 'dice', count: 1, sides };
      }
      throw invalid('syntax');
    }
    const ast = expr();
    if (pos !== tokens.length) throw invalid('syntax');
    return ast;
  }

  function countDice(node) {
    if (!node) return 0;
    if (node.op === 'dice') return node.count;
    return countDice(node.a) + countDice(node.b);
  }

  function validate(exprStr) {
    try {
      const ast = parse(tokenize(exprStr));
      const total = countDice(ast);
      if (total > MAX_DICE_TOTAL) throw invalid('total');
      return { ok: true, ast, totalDice: total };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  /* ---------- evaluation ---------- */
  function evalNode(node, groups) {
    switch (node.op) {
      case 'const': return node.v;
      case 'dice': {
        const values = [];
        for (let i = 0; i < node.count; i++) values.push(Util.randInt(1, node.sides));
        const sum = values.reduce((a, b) => a + b, 0);
        groups.push({ count: node.count, sides: node.sides, values, sum });
        return sum;
      }
      case '+': return evalNode(node.a, groups) + evalNode(node.b, groups);
      case '-': return evalNode(node.a, groups) - evalNode(node.b, groups);
      case '*': return evalNode(node.a, groups) * evalNode(node.b, groups);
      case '/': {
        const a = evalNode(node.a, groups);
        const b = evalNode(node.b, groups);
        if (b === 0) throw invalid('div0');
        return a / b;
      }
      default: throw invalid('op');
    }
  }

  function fmtNumber(n) {
    if (Number.isInteger(n)) return String(n);
    return String(Math.round(n * 100) / 100);
  }

  function roll(exprStr) {
    const v = validate(exprStr);
    if (!v.ok) throw v.error;
    const groups = [];
    const total = evalNode(v.ast, groups);
    return { expr: String(exprStr).trim(), total, groups, ast: v.ast };
  }

  /* ---------- readable breakdown, e.g. 2D10(7+3) + 14D2(1+0+…) × 1D100(44) ---------- */
  function breakdown(res) {
    let gi = 0;
    const takeGroup = () => res.groups[gi++];
    const MAX_LIST = 12;
    function render(node) {
      switch (node.op) {
        case 'const': return fmtNumber(node.v);
        case 'dice': {
          const g = takeGroup();
          let vs = g.values.slice(0, MAX_LIST).join('+');
          if (g.values.length > MAX_LIST) vs += '+…';
          return g.count + 'D' + g.sides + '(' + vs + ')';
        }
        case '+': return render(node.a) + ' + ' + render(node.b);
        case '-': return render(node.a) + ' − ' + render(node.b);
        case '*': return render(node.a) + ' × ' + render(node.b);
        case '/': return render(node.a) + ' ÷ ' + render(node.b);
        default: return '?';
      }
    }
    return render(res.ast) + ' = <b>' + fmtNumber(res.total) + '</b>';
  }

  return {
    ALLOWED_SIDES, MAX_DICE_TOTAL, MAX_ANIMATED,
    validate, roll, breakdown, fmtNumber
  };
})();

/* ============================================================
   DiceUI — overlay with 3D tumbling cubes
   ============================================================ */
const DiceUI = (() => {

  const el = {
    overlay: null, stage: null, result: null, total: null, breakdown: null,
    error: null, input: null, history: null, quick: null
  };
  let history = [];
  let audioCtx = null;
  let rolling = false;

  /* ---------- tiny synth sounds ---------- */
  function ac() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function soundClick(delaySec) {
    const ctx = ac(); if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1600 + Math.random() * 700, t0);
    g.gain.setValueAtTime(0.06, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + 0.06);
  }

  function soundThud(delaySec) {
    const ctx = ac(); if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, t0);
    osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.12);
    g.gain.setValueAtTime(0.22, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + 0.2);
  }

  /* ---------- overlay ---------- */
  function init() {
    el.overlay = document.getElementById('dice-overlay');
    el.stage = document.getElementById('dice-stage');
    el.result = document.getElementById('dice-result');
    el.total = document.getElementById('dice-total');
    el.breakdown = document.getElementById('dice-breakdown');
    el.error = document.getElementById('dice-error');
    el.input = document.getElementById('dice-expr');
    el.history = document.getElementById('dice-history');
    el.quick = document.getElementById('dice-quick');

    document.getElementById('dice-close').addEventListener('click', close);
    document.getElementById('dice-roll-btn').addEventListener('click', () => rollNow());
    document.getElementById('dice-clear-history').addEventListener('click', async () => {
      history = [];
      await DB.setMeta('diceHistory', []);
      renderHistory();
    });
    document.getElementById('dice-fab').addEventListener('click', () => open());

    el.input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); rollNow(); } });
    el.overlay.addEventListener('click', e => { if (e.target === el.overlay) close(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !el.overlay.classList.contains('hidden')) close();
    });

    // quick dice buttons
    Dice.ALLOWED_SIDES.forEach(s => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'D' + s;
      b.addEventListener('click', () => {
        let v = el.input.value.replace(/\s+$/, '');
        if (v && !/[+\-*/(]$/i.test(v)) v += '+';
        el.input.value = v + 'D' + s;
        el.input.focus();
      });
      el.quick.appendChild(b);
    });

    DB.meta('diceHistory').then(h => { history = Array.isArray(h) ? h : []; renderHistory(); });
  }

  function open(prefill) {
    if (prefill != null && prefill !== '') el.input.value = prefill;
    el.overlay.classList.remove('hidden');
    hideError();
    el.result.classList.add('hidden');
    setTimeout(() => { try { el.input.focus(); } catch (e) {} }, 60);
  }

  function close() { el.overlay.classList.add('hidden'); }

  function showError(msg) {
    el.error.textContent = msg;
    el.error.classList.remove('hidden');
  }
  function hideError() { el.error.classList.add('hidden'); }

  /* ---------- roll ---------- */
  function rollNow() {
    const v = el.input.value.trim();
    if (!v) { showError(t('diceInvalid')); return; }
    rollExpr(v);
  }

  function rollExpr(exprStr) {
    if (rolling) return null;
    let res;
    try { res = Dice.roll(exprStr); }
    catch (e) { showError(t('diceInvalid')); return null; }
    hideError();
    el.result.classList.add('hidden');
    if (el.overlay.classList.contains('hidden')) el.overlay.classList.remove('hidden');
    animate(res, () => {
      el.total.textContent = Dice.fmtNumber(res.total);
      el.breakdown.innerHTML = Dice.breakdown(res);
      el.result.classList.remove('hidden');
    });
    pushHistory(exprStr.trim(), res.total);
    return res;
  }

  /* ---------- 3D cube animation ---------- */
  function buildDie(value, sides, delaySec) {
    const wrap = document.createElement('div');
    wrap.className = 'die-wrap';
    wrap.style.setProperty('--d', delaySec + 's');

    const shadow = document.createElement('div');
    shadow.className = 'die-shadow';
    shadow.style.setProperty('--d', delaySec + 's');

    const die = document.createElement('div');
    die.className = 'die d' + sides;

    const faceOrder = ['f-front', 'f-back', 'f-right', 'f-left', 'f-top', 'f-bottom'];
    faceOrder.forEach((cls, idx) => {
      const f = document.createElement('div');
      f.className = 'die-face ' + cls;
      const span = document.createElement('span');
      // front face carries the true result; the rest are decoys
      span.textContent = idx === 0 ? value : Util.randInt(1, sides);
      f.appendChild(span);
      die.appendChild(f);
    });

    // random tumble: spin angle & axis, then settle to identity (front face up)
    die.classList.add('rolling');
    die.style.setProperty('--rx', (Math.random() * 2 - 1).toFixed(3));
    die.style.setProperty('--ry', (Math.random() * 2 - 1).toFixed(3));
    die.style.setProperty('--spin', (540 + Math.floor(Math.random() * 900)) + 'deg');
    die.style.transitionDelay = delaySec + 's';

    wrap.appendChild(shadow);
    wrap.appendChild(die);
    return wrap;
  }

  function animate(res, done) {
    rolling = true;
    el.stage.innerHTML = '';

    // decide how many cubes to animate (proportionally across dice groups)
    const totalDice = res.groups.reduce((a, g) => a + g.count, 0);
    let budget = Dice.MAX_ANIMATED;
    const specs = [];
    res.groups.forEach(g => {
      let n;
      if (totalDice <= Dice.MAX_ANIMATED) n = g.count;
      else n = Math.max(1, Math.min(g.count, Math.round(g.count / totalDice * Dice.MAX_ANIMATED)));
      n = Math.min(n, budget);
      budget -= n;
      specs.push({ group: g, n });
    });

    let maxDelay = 0;
    let idx = 0;
    specs.forEach(spec => {
      for (let i = 0; i < spec.n; i++) {
        const value = spec.group.values[i];
        const delay = Math.min(idx * 0.06, 1.2);
        maxDelay = Math.max(maxDelay, delay);
        el.stage.appendChild(buildDie(value, spec.group.sides, delay));
        idx++;
      }
    });

    if (idx === 0) { // nothing to animate (pure constants) — show a single d20 flourish
      el.stage.appendChild(buildDie(Util.randInt(1, 20), 20, 0));
      maxDelay = 0;
    }

    // start the tumble: remove .rolling so each cube transitions to rest
    requestAnimationFrame(() => requestAnimationFrame(() => {
      Array.from(el.stage.querySelectorAll('.die')).forEach(d => d.classList.remove('rolling'));
    }));

    // sounds: clatter at the start, thud when dice land
    if (getSettingsCached().sound) {
      soundClick(0.05); soundClick(0.18); soundClick(0.3);
      soundThud(maxDelay + 1.15);
    }

    const settle = (maxDelay + 1.35) * 1000 + 80;
    setTimeout(() => {
      rolling = false;
      try { if (navigator.vibrate) navigator.vibrate(20); } catch (e) { /* */ }
      done && done();
    }, settle);
  }

  /* ---------- history ---------- */
  async function pushHistory(expr, total) {
    history.unshift({ expr, total, ts: Date.now() });
    history = history.slice(0, 20);
    await DB.setMeta('diceHistory', history);
    renderHistory();
  }

  function renderHistory() {
    el.history.innerHTML = '';
    history.forEach(h => {
      const li = document.createElement('li');
      const s = document.createElement('span');
      s.className = 'h-expr';
      s.textContent = h.expr;
      const v = document.createElement('span');
      v.className = 'h-val';
      v.textContent = Dice.fmtNumber(h.total);
      li.appendChild(s); li.appendChild(v);
      el.history.appendChild(li);
    });
  }

  /* settings cached to avoid async lookups during rolls */
  let settingsCache = { sound: true };
  async function refreshSettings() { settingsCache = await getSettings(); }
  function getSettingsCached() { return settingsCache; }

  return { init, open, close, rollExpr, refreshSettings };
})();
