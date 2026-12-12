// ASH//FLOW set builder: orders tracks into an energy shape (e.g. slow → peak → dip → peak → down),
// keeping every step a compatible Camelot move and a small tempo change. Pure logic, no page access.
(function (root) {
  // Energy shapes: points (position 0..1 → energy 0..1), joined by straight lines.
  const SHAPES = [
    { id: "wave", name: "Two peaks", hint: "Slow start → peak → dip → bigger peak → wind down", pts: [[0, .12], [.33, .8], [.5, .5], [.78, 1], [1, .3]] },
    { id: "build", name: "Slow build", hint: "Starts low and climbs all the way", pts: [[0, .08], [1, 1]] },
    { id: "warm", name: "Warm-up", hint: "Gentle, never gets to peak", pts: [[0, .05], [.7, .5], [1, .55]] },
    { id: "peak", name: "Peak time", hint: "Starts high, stays up", pts: [[0, .65], [.35, .9], [.6, .8], [.85, 1], [1, .85]] },
    { id: "arc", name: "One peak", hint: "Up to one big peak, then down", pts: [[0, .1], [.6, 1], [1, .2]] },
    { id: "flat", name: "Steady", hint: "Holds one level all the way", pts: [[0, .5], [1, .5]] }
  ];
  const shapeAt = (shape, x) => {
    const p = shape.pts;
    for (let i = 1; i < p.length; i++) if (x <= p[i][0]) { const [x0, y0] = p[i - 1], [x1, y1] = p[i]; return y0 + (y1 - y0) * ((x - x0) / ((x1 - x0) || 1)); }
    return p[p.length - 1][1];
  };
  // Your crates are numbered by set stage; their number says roughly how much energy a track has (1–5).
  const STAGE_LEVEL = { 0: 1, 1: 1, 2: 2, 3: 4, 4: 2, 5: 3, 6: 5, 7: 3, 8: 4, 9: 4 };
  const levelOf = t => {
    const m = /^\s*(\d)\b/.exec(t.crate || "");
    if (m && STAGE_LEVEL[m[1]] != null) return STAGE_LEVEL[m[1]];
    if (/^moments/i.test(t.crate || "")) return 3;
    return null;
  };
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  // Same song in another version ("Another Day" and "Another Day - Mixed") counts as one.
  const songKey = t => String(t.title || "").toLowerCase().split(/ - |\(|\[/)[0].replace(/[^a-z0-9]+/g, "") + "|" + String(t.artist || "").toLowerCase().split(",")[0].replace(/[^a-z0-9]+/g, "");
  const pct = (arr, p) => { const a = arr.slice().sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))] : 0; };

  // Suggested slow and peak tempo for a pool: the 10th and 90th percentile of its BPMs.
  function tempoRange(pool) { const b = pool.map(t => t.tempo).filter(Boolean); return { lo: Math.round(pct(b, .1)), hi: Math.round(pct(b, .9)) }; }

  // opts: { pool: [{id,title,artist,tempo,key,crate}], n, shape (id), lo, hi, seed, relations(key) → {key: moveId} }
  function build(opts) {
    const shape = SHAPES.find(s => s.id === opts.shape) || SHAPES[0];
    const lo = opts.lo, hi = Math.max(opts.hi, opts.lo + 1), span = hi - lo;
    const rand = rng(opts.seed || 1);
    const pool = opts.pool.filter(t => t.key && t.tempo && t.tempo >= lo - 4 && t.tempo <= hi + 4);
    const n = Math.min(opts.n, pool.length);
    if (n < 2) return { tracks: pool.slice(0, n), steps: [], targets: [], short: opts.n - n, poolSize: pool.length };
    const relCache = new Map(), rel = k => { if (!relCache.has(k)) relCache.set(k, opts.relations(k) || {}); return relCache.get(k); };
    const energy = t => { const b = Math.max(0, Math.min(1, (t.tempo - lo) / span)), l = levelOf(t); return l == null ? b : .55 * b + .45 * (l - 1) / 4; };
    const E = new Map(pool.map(t => [t.id, energy(t)])), SK = new Map(pool.map(t => [t.id, songKey(t)]));
    const jit = new Map(pool.map(t => [t.id, rand()]));          // per-run randomness, so Regenerate gives a new set
    const targets = Array.from({ length: n }, (_, i) => shapeAt(shape, n === 1 ? 0 : i / (n - 1)));
    const MOVE_COST = { same: .7, adj: 0, rel: .45, boost: .9, diag: .8 };

    // Cost of putting track c in slot i after prev (and the track before that, prev2). Infinity = not allowed.
    function cost(c, i, seq, relaxed) {
      const tgt = targets[i], prev = seq[seq.length - 1];
      let k = Math.abs(E.get(c.id) - tgt) * 10 + Math.abs(c.tempo - (lo + tgt * span)) / span * 5 + jit.get(c.id) * 1.4;
      if (prev) {
        const mv = rel(prev.key)[c.key];
        if (!mv) { if (!relaxed) return Infinity; k += 9; }
        else {
          k += MOVE_COST[mv];
          if (mv === "boost") k += tgt > (targets[i - 1] || 0) + .02 ? -.6 : .9;             // energy boosts belong on the way up
          const prev2 = seq[seq.length - 2];
          if (mv === "same" && prev2 && prev2.key === c.key) k += 1.2;                         // three in the same key gets flat
        }
        const jump = Math.abs(c.tempo - prev.tempo), lim = Math.max(5, prev.tempo * .045);
        if (jump > lim) { if (!relaxed) return Infinity; k += 3 + (jump - lim) * .5; } else k += jump * .12;
        for (let j = seq.length - 1; j >= Math.max(0, seq.length - 5); j--) if (seq[j].artist && seq[j].artist === c.artist) { k += 4; break; }
      }
      return k;
    }
    // Beam search: keep the best few partial sets at each step, so one early pick can't paint us into a corner.
    const W = 24, EXP = 10;
    let beam = [{ seq: [], used: new Set(), score: 0, relaxedSteps: 0 }];
    for (let i = 0; i < n; i++) {
      const next = [];
      for (const b of beam) {
        let opts2 = [];
        for (const relaxed of [false, true]) {
          for (const c of pool) { if (b.used.has(c.id) || b.used.has(SK.get(c.id))) continue; const k = cost(c, i, b.seq, relaxed); if (k < Infinity) opts2.push([k, c]); }
          if (opts2.length) { if (relaxed) b._relaxed = true; break; }
        }
        opts2.sort((a, z) => a[0] - z[0]);
        for (const [k, c] of opts2.slice(0, EXP)) {
          const used = new Set(b.used); used.add(c.id); used.add(SK.get(c.id));
          next.push({ seq: [...b.seq, c], used, score: b.score + k, relaxedSteps: b.relaxedSteps + (b._relaxed ? 1 : 0) });
        }
      }
      if (!next.length) break;
      next.sort((a, z) => a.score - z.score);
      const seen = new Set(); beam = [];
      for (const s of next) { const sig = s.seq.slice(-2).map(t => t.id).join(); if (seen.has(sig)) continue; seen.add(sig); beam.push(s); if (beam.length >= W) break; }
    }
    const best = beam[0].seq;
    return { tracks: best, steps: describe(best, rel), targets, short: opts.n - best.length, poolSize: pool.length, lo, hi, energy: best.map(t => E.get(t.id)) };
  }
  // What each transition is: the Camelot move and the tempo change.
  function describe(seq, rel) {
    return seq.map((t, i) => { if (!i) return null; const p = seq[i - 1]; return { move: rel(p.key)[t.key] || "any", dBpm: t.tempo - p.tempo }; });
  }
  // Swap one track for another that fits between its neighbours and the shape at that point.
  function swap(opts, result, i) {
    const shape = SHAPES.find(s => s.id === opts.shape) || SHAPES[0], lo = opts.lo, hi = Math.max(opts.hi, opts.lo + 1), span = hi - lo;
    const seq = result.tracks, prev = seq[i - 1], nxt = seq[i + 1], used = new Set(seq.map(t => t.id).concat(seq.filter((_, j) => j !== i).map(songKey), opts.tried || []));
    const tgt = shapeAt(shape, seq.length === 1 ? 0 : i / (seq.length - 1));
    const ok = (a, b) => !a || !b || (!!opts.relations(a.key)[b.key] && Math.abs(a.tempo - b.tempo) <= Math.max(5, a.tempo * .045));
    const energy = t => { const b = Math.max(0, Math.min(1, (t.tempo - lo) / span)), l = levelOf(t); return l == null ? b : .55 * b + .45 * (l - 1) / 4; };
    const c = opts.pool.filter(t => t.key && t.tempo && !used.has(t.id) && !used.has(songKey(t)) && ok(prev, t) && ok(t, nxt))
      .map(t => [Math.abs(energy(t) - tgt) * 10 + Math.abs(t.tempo - (lo + tgt * span)) / span * 5, t]).sort((a, z) => a[0] - z[0]);
    if (!c.length) return null;
    const pick = c[Math.floor(Math.random() * Math.min(3, c.length))][1];
    const tracks = seq.slice(); tracks[i] = pick;
    const rcache = k => opts.relations(k) || {};
    return Object.assign({}, result, { tracks, steps: describe(tracks, rcache) });
  }
  root.SetBuilder = { SHAPES, shapeAt, build, swap, tempoRange, levelOf };
})(typeof window !== "undefined" ? window : globalThis);
