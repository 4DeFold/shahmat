/*! rafflesia, a chess engine: https://github.com/mcanzi/rafflesia, MIT licence, Copyright (c) 2026 Massimiliano Canzi */
(() => {
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, BLACK = 8;
  const VAL = [0, 100, 320, 330, 500, 900, 0], PHASE = [0, 0, 1, 1, 2, 4, 0];
  const MATE = 30000, INF = 32000, NEAR_MATE = MATE - 200, TOP = NEAR_MATE - 1000;
  /** The table of a piece from its text, a character for each square. "}" adds 90 to the next square, "~" takes 90 away. */
  const unpack = (text) => {
    const values = [];
    let more = 0;
    for (const ch of text) {
      const code = ch.charCodeAt(0);
      if (code > 124) more += code > 125 ? -90 : 90; else { values.push(code - 80 + more); more = 0; }
    }
    return values;
  };
  // Started from the piece values and tables of PeSTO (Ronald Friederich), https://www.chessprogramming.org/PeSTO%27s_Evaluation_Function
  const WEIGHTS = {
    worth: [[0, 105, 364, 386, 523, 1051, 0], [0, 133, 264, 275, 492, 946, 0]],
    mobile: [[0, 0, 4.7, 5.6, 4.9, 2.6], [0, 0, 0.4, 3.8, 0.7, -0.9]],
    passed: [[0, -1.2, -7, -7.7, 5.4, 32.9, 89.9], [0, 7, 6.8, 29.9, 56.9, 76.9, 45.8]],
    single: [[-13.8], [-7.3]],
    double: [[-5.7], [-9.4]],
    exposed: [[-17.7], [-1.8]],
    file: [[16, 48.5], [11.4, -18.3]],
    pair: [[34.6], [52.4]],
    threat: [[17.7], [-6.5]],
    tempo: [[15.1], [1.9]],
    held: [[0, 7.1, 4.3, 4.6, 0, 1.3, -58.2], [0, 4.8, 9.2, 7.3, 12.9, 12.6, 31.8]],
    hunted: [[0, 5.7, -52.2, -49.9, -45.3, -29.2, 0], [0, 33.1, -19.3, -30.4, -23.2, -0.2, 0]],
    guide: [[-1.6, 2.3, -2], [-2.5, 4.3, -5.8]],
    place: [[
      "PPPPPPPP}a}g}/}M}#}8BfLHP`qsa>>BBURKH4.4CHNC:.6:9.:>Y8*?/*.W\\.PPPPPPPP",
      "~~Q~@~t~wk~70~,~|'}3zk}C8)I}8v}C}Y}R}:YXdq}(i}CeyQLceug_U<SZ_gboD>5C]`jM+~6?/=EA?-",
      "%&~`~g$~Y-R#>2OUiY*4ddpp}=oTWW^wovRW`UXtsSUUV\\d_XhWP[djT`aoP>OI9AE~^J",
      "uv}#}@{c}+cV_}3}X}U}8ypP\\`stm}@M11;^J[I(0$18?D3#~j'0*0B5~y&3;DCL:~j?ALV\\S'8",
      "2Mg:zf>Y5.GF*h_g:@AXN}'hZBF=A@LAMT=RONTMQK[IVPYbQ8XeeevXWcH^fW719",
      "~mp{8~j9`v|ofKCf;-V}(H0~pQ\\~r?2.~N~x16~x'Y##/#H(/KF(8Ma2JWL~x$?U[~^c_~hI-cH",
    ], [
      "PPPPPPPP}X}e}k}J}c}[}j}Mrna\\NG]cIE7-)0:::B'*''4-48,2*/,&?==5523-PPPPPPPP",
      "=_X_LgB~cKdOk[KRCXegiZ[LKJjnnxbjQBYjjpl_U7[WhcV<C.UYINBS1(~v;>N9~z~_",
      "e__\\fSZQQec`X]RCVN\\TSKMGJ\\UX_ZYNMTeUQWW4ESSX\\RNLJ;@IHC?;>F3N4FG;",
      "OSTMNVJYb`]IHOPV]ZcVUQI]`_k\\aYX]Q^aYWOWVUMTUQEIK@6H>748:FDKG?<N1",
      "V]hu`]YZ]}'}$}0}6u_WU`zzzbfiTo}&}7syvf:`erpdvN7,[@GL9@-~q~z#~t~m~`#~d~o~H~h~f~v~|8",
      "$_d}J}k}(l4RfmjvjtoUTRfxnkiA_\\hkqlZ@Q\\aedWF7KP\\WQMC2FHRWQL@52<@/B92",
    ]].map((end) => [[], ...end.map(unpack)]),
  };
  const STEP = [-16, 16], KN = [-33, -31, -18, -14, 14, 18, 31, 33];
  const KG = [-17, -16, -15, -1, 1, 15, 16, 17], SLIDER = [B, R, B, R, R, B, R, B];
  const WAYS = [null, null, KN, [-17, -15, 15, 17], [-16, -1, 1, 16], KG, KG];
  const CASTLES = [[[0x74, 0x76, 0x77, 0x75, 1], [0x74, 0x72, 0x70, 0x73, 2]], [[0x04, 0x06, 0x07, 0x05, 4], [0x04, 0x02, 0x00, 0x03, 8]]];

  let seed = 0x9e3779b9;
  // Random numbers: mulberry32 (Tommy Ettinger), https://gist.github.com/tommyettinger/46a874533244883189143505d203312c
  const rnd = () => {
    seed = seed + 0x6d2b79f5 | 0;
    let x = Math.imul(seed ^ seed >>> 15, seed | 1);
    x ^= x + Math.imul(x ^ x >>> 7, x | 61);
    return x ^ x >>> 14;
  };
  const keys = (n) => {
    const halves = [new Int32Array(n), new Int32Array(n)];
    for (let i = 0; i < n; i++) for (const half of halves) half[i] = rnd();
    return halves;
  };
  const ZP = keys(16 * 128), ZC = keys(16), ZE = keys(128), [[ZS0], [ZS1]] = keys(1);

  const CMASK = new Int32Array(128).fill(15);
  CMASK[0x74] = 15 & ~3; CMASK[0x77] = 15 & ~1; CMASK[0x70] = 15 & ~2;
  CMASK[0x04] = 15 & ~12; CMASK[0x07] = 15 & ~4; CMASK[0x00] = 15 & ~8;

  const PSQ = [0, 1].map((end) => Int16Array.from({ length: 16 * 128 }, (_, i) => {
    const p = i >> 7, s = i & 127, t = p & 7;
    if (!t || t > K || s & 0x88) return 0;
    const v = WEIGHTS.worth[end][t] + WEIGHTS.place[end][t][((p & BLACK ? 7 - (s >> 4) : s >> 4) << 3) + (s & 7)];
    return p & BLACK ? -v : v;
  }));

  const SQUARES = Array.from({ length: 64 }, (_, i) => (i >> 3 << 4) + (i & 7));
  const board = new Int8Array(128);
  let men0 = 0, men1 = 0, p0 = 0, p1 = 0, side = 0, castle = 0, ep = -1, h0 = 0, h1 = 0, mg = 0, eg = 0, phase = 0;
  const kingSq = [0, 0];
  const PLIES = 1 << 14, KEPT = 14, past = new Int32Array(PLIES * KEPT);
  let top = 0, clock = 0;

  const sqName = (s) => "abcdefgh"[s & 7] + (8 - (s >> 4));
  const parseSq = (n) => (8 - +n[1]) * 16 + (n.charCodeAt(0) - 97);

  function count(s, p, by) {
    const i = p * 128 + s, bit = 1 << 31 - (s >> 1 & 24 | s & 7);
    if (s < 64) men0 ^= bit; else men1 ^= bit;
    h0 ^= ZP[0][i]; h1 ^= ZP[1][i]; mg += by * PSQ[0][i]; eg += by * PSQ[1][i]; phase += by * PHASE[p & 7];
    if ((p & 7) === P) { p0 ^= ZP[0][i]; p1 ^= ZP[1][i]; }
  }
  function rights() {
    h0 ^= ZC[0][castle]; h1 ^= ZC[1][castle];
    if (ep >= 0) { h0 ^= ZE[0][ep]; h1 ^= ZE[1][ep]; }
  }
  const turn = () => { side ^= 1; h0 ^= ZS0; h1 ^= ZS1; };
  const put = (s, p) => { board[s] = p; count(s, p, 1); };
  const take = (s) => { const p = board[s]; board[s] = 0; count(s, p, -1); return p; };

  const pawnOf = (w) => P | w << 3;
  /** Whether a pawn of a side stands next to s, so it can take en passant a pawn that has just moved there. */
  const beside = (s, w) => board[s - 1] === pawnOf(w) || board[s + 1] === pawnOf(w);

  function valid(fen) {
    const [pos = "", stm, cas = "-", eps = "-"] = String(fen).trim().split(/\s+/), rows = pos.split("/");
    const width = (row) => [...row].reduce((n, ch) => n + (+ch || 1), 0), kings = (k) => pos.split(k).length === 2;
    return rows.length === 8 && rows.every((r) => /^[1-8pnbrqkPNBRQK]+$/.test(r) && width(r) === 8) && kings("K") && kings("k")
      && !/p/i.test(rows[0] + rows[7]) && /^[wb]$/.test(stm) && /^(-|[KQkq]{1,4})$/.test(cas) && /^(-|[a-h][36])$/.test(eps);
  }

  function setFen(fen) {
    if (!valid(fen)) throw new Error(`Not a chess position: ${fen}`);
    board.fill(0); used = top = men0 = men1 = p0 = p1 = h0 = h1 = mg = eg = phase = 0;
    const [pos, stm, cas = "-", eps = "-", half = 0] = fen.trim().split(/\s+/);
    let row = 0, col = 0;
    for (const ch of pos) {
      if (ch === "/") { row++; col = 0; continue; }
      if (ch >= "1" && ch <= "8") { col += +ch; continue; }
      const t = "pnbrqk".indexOf(ch.toLowerCase()) + 1;
      const c = ch === ch.toLowerCase() ? BLACK : 0;
      const s = row * 16 + col;
      put(s, t | c);
      if (t === K) kingSq[c >> 3] = s;
      col++;
    }
    side = 0;
    if (stm === "b") turn();
    castle = (cas.includes("K") ? 1 : 0) | (cas.includes("Q") ? 2 : 0) | (cas.includes("k") ? 4 : 0) | (cas.includes("q") ? 8 : 0);
    clock = Math.min(100, Math.max(0, +half || 0));
    ep = eps === "-" ? -1 : parseSq(eps);
    if (ep >= 0 && (board[ep] || board[ep - STEP[side]] !== pawnOf(side ^ 1) || !beside(ep - STEP[side], side))) ep = -1;
    rights();
    if (inCheck(side ^ 1)) throw new Error(`The side that has just moved is in check: ${fen}`);
  }

  /** The square of the least valuable piece of a side that attacks s, or -1. */
  function attacker(s, by, any) {
    const c = by << 3, pd = -STEP[by];
    for (const d of [pd - 1, pd + 1]) { const f = s + d; if (!(f & 0x88) && board[f] === pawnOf(by)) return f; }
    for (const d of KN) { const f = s + d; if (!(f & 0x88) && board[f] === (N | c)) return f; }
    let least = -1, worth = 9;
    for (let i = 0; i < 8; i++) {
      const d = KG[i];
      let f = s + d;
      while (!(f & 0x88) && !board[f]) f += d;
      if (f & 0x88) continue;
      const p = board[f], t = p & 7;
      if ((p & BLACK) === c && t < worth && (t === Q || t === SLIDER[i] || (t === K && f === s + d))) {
        if (any) return f;
        least = f; worth = t;
      }
    }
    return least;
  }
  const attacked = (s, by) => attacker(s, by, true) >= 0;
  const inCheck = (sd) => attacked(kingSq[sd], sd ^ 1);

  const moves = new Int32Array(1 << 16), ranks = new Int32Array(1 << 16);
  let used = 0;
  const move = (f, t, pr, fl) => { moves[used++] = f | (t << 7) | (pr << 14) | (fl << 17); };
  const mFrom = (m) => m & 127, mTo = (m) => (m >> 7) & 127, mPro = (m) => (m >> 14) & 7, mFlag = (m) => m >> 17;

  const spots = new Uint8Array(64);
  /** Puts the squares with a piece into spots, and gives their number. */
  function locate() {
    let n = 0;
    for (let half = 0; half < 128; half += 64) {
      for (let left = half ? men1 : men0; left;) { const i = Math.clz32(left); left ^= 1 << 31 - i; spots[n++] = half + i + (i & 24); }
    }
    return n;
  }

  function gen(capturesOnly) {
    const c = side << 3, opp = c ^ BLACK;
    const fwd = STEP[side], startRow = side ? 1 : 6, promoRow = side ? 7 : 0;
    const pawn = (s, f) => {
      if ((f >> 4) !== promoRow) { move(s, f, 0, 0); return; }
      move(s, f, Q, 0);
      if (!capturesOnly) for (const n of [N, R, B]) move(s, f, n, 0);
    };
    for (let i = 0, men = locate(); i < men; i++) {
      const s = spots[i], p = board[s];
      if ((p & BLACK) !== c) continue;
      const t = p & 7;
      if (t === P) {
        const f = s + fwd;
        if (!(f & 0x88) && !board[f]) {
          if (!capturesOnly || (f >> 4) === promoRow) pawn(s, f);
          if (!capturesOnly && (s >> 4) === startRow && !board[f + fwd]) move(s, f + fwd, 0, 4);
        }
        for (const d of [fwd - 1, fwd + 1]) {
          const x = s + d;
          if (x & 0x88) continue;
          if (board[x] && (board[x] & BLACK) === opp) pawn(s, x);
          else if (x === ep) move(s, x, 0, 1);
        }
        continue;
      }
      for (const d of WAYS[t]) {
        for (let f = s + d; !(f & 0x88); f += d) {
          const q = board[f];
          if (q ? (q & BLACK) === opp : !capturesOnly) move(s, f, 0, 0);
          if (q || t === N || t === K) break;
        }
      }
      if (t !== K || capturesOnly) continue;
      for (const [from, to, rook, over, right] of CASTLES[side]) {
        if ((castle & right) && s === from && board[rook] === (R | c) && !board[over] && !board[to] && (right & 5 || !board[rook + 1])
          && ![from, over, to].some((x) => attacked(x, side ^ 1))) move(s, to, 0, 2);
      }
    }
  }

  function save(cap, m) {
    const i = top++ * KEPT;
    past[i] = cap; past[i + 1] = castle; past[i + 2] = ep; past[i + 3] = h0; past[i + 4] = h1; past[i + 5] = m;
    past[i + 6] = mg; past[i + 7] = eg; past[i + 8] = phase; past[i + 9] = clock; past[i + 10] = men0; past[i + 11] = men1; past[i + 12] = p0; past[i + 13] = p1;
  }
  function restore() {
    const i = --top * KEPT;
    side ^= 1;
    castle = past[i + 1]; ep = past[i + 2]; h0 = past[i + 3]; h1 = past[i + 4];
    mg = past[i + 6]; eg = past[i + 7]; phase = past[i + 8]; clock = past[i + 9]; men0 = past[i + 10]; men1 = past[i + 11]; p0 = past[i + 12]; p1 = past[i + 13];
    return i;
  }

  const castled = (to) => CASTLES[side].find((c) => c[1] === to);

  function make(m) {
    const f = mFrom(m), t = mTo(m), pr = mPro(m), fl = mFlag(m);
    const p = board[f], c = p & BLACK;
    save(board[t], m);
    clock = board[t] || (p & 7) === P ? 0 : clock + 1;
    rights();
    if (board[t]) take(t);
    take(f);
    put(t, pr ? pr | c : p);
    if (fl & 1) take(t - STEP[side]);
    if (fl & 2) { const [, , rook, over] = castled(t); put(over, take(rook)); }
    if ((p & 7) === K) kingSq[side] = t;
    castle &= CMASK[f] & CMASK[t];
    ep = fl & 4 && beside(t, side ^ 1) ? (f + t) >> 1 : -1;
    rights();
    turn();
    if (inCheck(side ^ 1)) { unmake(); return false; }
    return true;
  }

  function unmake() {
    const i = restore(), cap = past[i], m = past[i + 5];
    const f = mFrom(m), t = mTo(m), pr = mPro(m), fl = mFlag(m);
    let p = board[t];
    if (pr) p = P | (p & BLACK);
    board[f] = p; board[t] = cap;
    if (fl & 1) board[t - STEP[side]] = pawnOf(side ^ 1);
    if (fl & 2) { const [, , rook, over] = castled(t); board[rook] = board[over]; board[over] = 0; }
    if ((p & 7) === K) kingSq[side] = f;
  }

  function perft(d) {
    if (d === 0) return 1;
    const start = used;
    let n = 0;
    gen(false);
    for (let i = start, end = used; i < end; i++) if (make(moves[i])) { n += perft(d - 1); unmake(); }
    used = start;
    return n;
  }

  const { mobile, passed, single, double, exposed, file, pair, threat, tempo, held, hunted, guide } = WEIGHTS;
  const APART = new Uint8Array(1 << 14);
  for (const s of SQUARES) for (const k of SQUARES) APART[k << 7 | s] = Math.max(Math.abs((s >> 4) - (k >> 4)), Math.abs((s & 7) - (k & 7)));

  const rankOf = (s, w) => (w ? s >> 4 : 7 - (s >> 4));
  const sum = new Float64Array(2);
  const add = (w, weight, i, times) => { const n = w ? -times : times; sum[0] += n * weight[0][i]; sum[1] += n * weight[1][i]; };

  const FORMS = 1 << 13, form0 = new Int32Array(FORMS), form1 = new Int32Array(FORMS), formMg = new Float64Array(FORMS), formEg = new Float64Array(FORMS);
  const formFiles = new Int32Array(FORMS), guard = new Uint8Array(FORMS * 128);
  const pawns = [new Int8Array(10), new Int8Array(10)], front = [new Int8Array(10), new Int8Array(10)];
  const cover = (at, t, w) => {
    if (guard[at + w * 8] & 1) add(w, held, t, 1);
    if (guard[at + 8 - w * 8] & 1) add(w, hunted, t, 1);
  };
  /** What depends on the pawns alone, kept in place i: their worth, their files, the passed ones, and the squares they attack. */
  function form(i, men) {
    const map = i << 7, found = [];
    let files = 0;
    sum[0] = sum[1] = 0;
    guard.fill(0, map, map + 128);
    for (const w of [0, 1]) { pawns[w].fill(0); front[w].fill(8); }
    for (let j = 0; j < men; j++) {
      const s = spots[j], p = board[s];
      if ((p & 7) !== P) continue;
      const w = p >> 3, f = (s & 7) + 1, to = s + STEP[w], rank = rankOf(s, w);
      found.push(s); pawns[w][f]++; files |= 1 << f + w * 16;
      for (const x of [to - 1, to + 1]) if (!(x & 0x88)) guard[map + x + w * 8] = 1;
      if (rank < front[w][f]) front[w][f] = rank;
    }
    for (const s of found) {
      const w = board[s] >> 3, o = w ^ 1, f = (s & 7) + 1, rank = rankOf(s, w), ahead = 7 - rank;
      cover(map + s, P, w);
      if (front[o][f] >= ahead && front[o][f - 1] >= ahead && front[o][f + 1] >= ahead) { add(w, passed, rank, 1); guard[map + s] |= 2; }
      if (!pawns[w][f - 1] && !pawns[w][f + 1]) add(w, single, 0, 1);
      if (pawns[w][f] > 1) add(w, double, 0, 1);
    }
    form0[i] = p0; form1[i] = p1; formMg[i] = sum[0]; formEg[i] = sum[1]; formFiles[i] = files;
  }

  /** The evaluation from the side to move. anew: whether the pawns are looked at again, as their weights may have changed. */
  function judge(anew) {
    const men = locate(), at = p0 & FORMS - 1, map = at << 7;
    if (anew || form0[at] !== p0 || form1[at] !== p1) form(at, men);
    const files = formFiles[at], bishops = [0, 0], near = [0, 0];
    sum[0] = mg + formMg[at]; sum[1] = eg + formEg[at];
    for (let i = 0; i < men; i++) {
      const s = spots[i], p = board[s], t = p & 7, w = p >> 3, o = w ^ 1;
      if (t === P) {
        if (guard[map + s] < 2) continue;
        const rank = rankOf(s, w), next = s + STEP[w];
        add(w, guide, 0, rank * APART[kingSq[w] << 7 | next]);
        add(w, guide, 1, rank * APART[kingSq[o] << 7 | next]);
        if (board[next]) add(w, guide, 2, rank);
        continue;
      }
      const own = files >> w * 16 + (s & 7), far = map + o * 8;
      cover(map + s, t, w);
      if (t === K) {
        for (let g = 0; g < 3; g++) if ((s & 7) + g > 0 && (s & 7) + g < 9 && !(own >> g & 1)) add(w, exposed, 0, 1);
        continue;
      }
      if (t === B && ++bishops[w] === 2) add(w, pair, 0, 1);
      if (t === R && !(own & 2)) add(w, file, files >> o * 16 + (s & 7) & 2 ? 0 : 1, 1);
      const king = kingSq[o] << 7, ways = WAYS[t];
      let free = 0, close = 0;
      for (let j = 0; j < ways.length; j++) {
        const d = ways[j];
        for (let x = s + d; !(x & 0x88); x += d) {
          if (APART[king | x] < 3) close++;
          const q = board[x];
          if (!(guard[far + x] & 1) && (!q || q >> 3 !== w)) free++;
          if (q || t === N) break;
        }
      }
      add(w, mobile, t, free);
      near[w] += close * (t === Q ? 3 : 2);
    }
    add(0, threat, 0, (near[0] * near[0] - near[1] * near[1]) / 100);
    add(side, tempo, 0, 1);
    const middle = Math.min(24, phase), score = (sum[0] * middle + sum[1] * (24 - middle)) / 24 | 0;
    return Math.max(-TOP, Math.min(TOP, side ? -score : score));
  }

  const seen0 = new Int32Array(1 << 16), seen1 = new Int32Array(1 << 16), seenScore = new Int16Array(1 << 16);
  function evaluate() {
    const i = h0 & 0xffff;
    if (seen0[i] !== h0 || seen1[i] !== h1) { seenScore[i] = judge(); seen0[i] = h0; seen1[i] = h1; }
    return seenScore[i];
  }

  const TT_SIZE = 1 << 20, TT_MASK = TT_SIZE - 1;
  const ttKey = new Int32Array(TT_SIZE), ttMove = new Int32Array(TT_SIZE), ttScore = new Int16Array(TT_SIZE);
  const ttDepth = new Int8Array(TT_SIZE), ttFlag = new Int8Array(TT_SIZE);
  const worked = new Int32Array(1 << 10), replies = new Int16Array(1 << 20), stands = new Int32Array(256);
  let nodes = 0, stopAt = 0, stopped = false, choice = 0, effort = 0, begun = 0;

  const taken = new Int32Array(64);
  /** Whether a capture loses material once every exchange on its square is played. It stops as soon as the winner is clear. */
  function losing(m) {
    const t = mTo(m), won = VAL[board[t] & 7];
    let x = mFrom(m), by = side, n = 0, lost = 0, short = (VAL[board[x] & 7] || MATE) - won;
    if (short <= 0 || mPro(m) || mFlag(m)) return false;
    for (;;) {
      taken[n++] = x << 4 | board[x];
      board[x] = 0; by ^= 1;
      x = attacker(t, by);
      if (x < 0) break;
      lost ^= 1;
      short = (VAL[board[x] & 7] || MATE) - short;
      if (short < 1 - lost) break;
    }
    while (n--) board[taken[n] >> 4] = taken[n] & 15;
    return lost === 1;
  }

  const victimScore = (m) => {
    const t = mTo(m), cap = mFlag(m) & 1 ? P : board[t] & 7;
    return cap ? 10 * VAL[cap] - VAL[board[mFrom(m)] & 7] / 10 + 1000 : 0;
  };

  const late = () => { if ((++nodes & 2047) === 0 && choice && !(Date.now() <= stopAt)) stopped = true; return stopped; };
  function repeated() {
    for (let i = top - 2, last = Math.max(0, top - clock); i >= last; i -= 2) if (past[i * KEPT + 3] === h0 && past[i * KEPT + 4] === h1) return true;
    return false;
  }
  const tried = (m, s = mFrom(m), t = mTo(m)) => board[s] << 6 | t + (t & 7) >> 1;
  const answer = () => { const m = top ? past[top * KEPT - KEPT + 5] : 0; return tried(m, mTo(m)) << 10; };

  /** Adds the moves of the position to the list, each with a rank. */
  function list(capturesOnly, ttm) {
    const from = used, last = answer();
    gen(capturesOnly);
    for (let i = from; i < used; i++) {
      const m = moves[i], won = victimScore(m), index = tried(m);
      ranks[i] = m === ttm ? 1e9 : won ? 1e7 + won : mPro(m) === Q ? 1e7 : worked[index] + replies[last | index];
    }
  }
  /** The best move from place i of the list on, put there, or 0 when none is left. A capture is checked when its turn comes. */
  function pick(i) {
    for (;;) {
      let b = i;
      for (let j = i + 1; j < used; j++) if (ranks[j] > ranks[b]) b = j;
      if (b >= used) return 0;
      const m = moves[b], r = ranks[b];
      if (r > 1e7 && r < 1e9 && losing(m)) { ranks[b] = r - 2e7; continue; }
      moves[b] = moves[i]; ranks[b] = ranks[i]; moves[i] = m; ranks[i] = r;
      return m;
    }
  }

  const loses = (i) => ranks[i] < -5e6;

  const nearer = (table, i, by) => { table[i] += by - table[i] * Math.abs(by) / 16384; };
  const learn = (index, last, by) => { nearer(worked, index, by); nearer(replies, last | index, by); };

  const EXACT = 1, LEAST = 2, MOST = 3;
  const keptMove = (slot) => (ttKey[slot] === h1 ? ttMove[slot] : 0);
  /** The score kept for this position, or null when it is not deep enough or does not settle the window. */
  function known(slot, depth, alpha, beta, ply) {
    if (beta - alpha > 1 || ttKey[slot] !== h1 || ttDepth[slot] < depth) return null;
    const raw = ttScore[slot], s = raw > NEAR_MATE ? raw - ply : raw < -NEAR_MATE ? raw + ply : raw, f = ttFlag[slot];
    return f === EXACT || (f === LEAST ? s >= beta : s <= alpha) ? s : null;
  }
  function keep(slot, depth, m, s, ply, flag) {
    ttKey[slot] = h1; ttMove[slot] = m; ttDepth[slot] = depth; ttFlag[slot] = flag;
    ttScore[slot] = s > NEAR_MATE ? s + ply : s < -NEAR_MATE ? s - ply : s;
  }

  function quiesce(alpha, beta, ply) {
    if (late()) return 0;
    const slot = h0 & TT_MASK, found = known(slot, 0, alpha, beta, ply);
    if (found !== null) return found;
    const stand = evaluate(), from = alpha;
    let best = stand, bestMove = 0;
    if (stand >= beta || ply > 60) return stand;
    if (stand > alpha) alpha = stand;
    const start = used;
    list(true, keptMove(slot));
    for (let i = start, m; (m = pick(i)) && !loses(i); i++) {
      if (!mPro(m) && stand + VAL[board[mTo(m)] & 7 || P] + 154 < alpha) continue;
      if (!make(m)) continue;
      const s = -quiesce(-beta, -alpha, ply + 1);
      unmake();
      if (stopped) return 0;
      if (s > best) { best = s; bestMove = m; }
      if (s > alpha) alpha = s;
      if (alpha >= beta) break;
    }
    used = start;
    if (ttKey[slot] !== h1 || ttDepth[slot] <= 0) keep(slot, 0, bestMove, best, ply, best >= beta ? LEAST : best > from ? EXACT : MOST);
    return best;
  }

  /** Whether neither side has enough left to mate: no pawns, and at most one knight or bishop on the board. */
  const bare = () => phase < 2 && !p0 && !p1;

  function pass() {
    save(0, 0);
    rights(); ep = -1; rights();
    clock = 0;
    turn();
  }

  function search(depth, alpha, beta, ply, mayPass, without) {
    const check = inCheck(side);
    if (ply && (repeated() || (clock > 99 && !check) || bare())) return 0;
    if (check && ply < 40) depth++;
    if (depth <= 0) return quiesce(alpha, beta, ply);
    if (late()) return 0;

    const slot = h0 & TT_MASK, ttm = keptMove(slot), narrow = beta - alpha === 1, found = ply && !without ? known(slot, depth, alpha, beta, ply) : null;
    if (found !== null) return found;
    const stand = check ? -INF : evaluate(), better = !check && ply > 1 && stand > stands[ply - 2];
    stands[ply] = stand;
    if (ply && !ttm && depth > 3) depth--;
    if (!check && narrow && !without && Math.abs(beta) < NEAR_MATE) {
      if (depth <= 6 && stand - 71 * (depth - +better) >= beta) return stand;
      if (depth < 4 && stand + 250 * depth < alpha) {
        const s = quiesce(alpha, beta, ply);
        if (s <= alpha) return s;
      }
      if (mayPass && depth >= 3 && stand >= beta && phase > 4) {
        pass();
        const s = -search((depth - 2.41 - depth * .243 - Math.min(3, (stand - beta) / 219)) | 0, -beta, 1 - beta, ply + 1, false);
        restore();
        if (stopped) return 0;
        if (s >= beta) return s > NEAR_MATE ? beta : s;
      }
    }

    const from = alpha, quiets = [], start = used, last = answer();
    let best = -INF, bestMove = 0, legal = 0;
    list(false, ttm);
    for (let i = start, m; (m = pick(i)); i++) {
      if (m === without) continue;
      const before = nodes, quiet = !victimScore(m) && !mPro(m), index = tried(m);
      if (quiet && !check && narrow && best > -NEAR_MATE && ((depth <= 5 && quiets.length > (better ? 3 + depth * depth : 1 + depth * depth * .56))
        || (depth <= 3 && stand + 83 + 113 * depth <= alpha))) { if (depth < 5) break; continue; }
      if (!quiet && !check && narrow && depth <= 4 && best > -NEAR_MATE && loses(i)) continue;
      let next = depth - 1;
      if (m === ttm && ply && ply < 40 && depth > 6 && !without && ttKey[slot] === h1 && ttFlag[slot] !== MOST && ttDepth[slot] > depth - 4 && Math.abs(ttScore[slot]) < NEAR_MATE) {
        const goal = ttScore[slot] - 2 * depth | 0, s = search(depth >> 1, goal - 1, goal, ply, false, m);
        if (stopped) return 0;
        if (s < goal) next++;
        else if (goal >= beta) return used = start, goal;
      }
      if (!make(m)) continue;
      legal++;
      if (!ply) choice ||= m;
      let s = 0;
      const less = quiet && !check && depth >= 3 && legal > 3 && !inCheck(side)
        ? Math.max(0, Math.min(depth - 2, Math.round(Math.log(depth) * Math.log(legal) / 2.09 + (narrow ? .89 : 0) - (worked[index] + replies[last | index]) / 10200))) : 0;
      if (legal > 1) s = -search(next - less, -alpha - 1, -alpha, ply + 1, true);
      if (legal > 1 && less && s > alpha && !stopped) s = -search(next, -alpha - 1, -alpha, ply + 1, true);
      if (legal === 1 || (s > alpha && s < beta && !stopped)) s = -search(next, -beta, -alpha, ply + 1, true);
      unmake();
      if (stopped) return 0;
      if (s > best) { best = s; bestMove = m; }
      if (!ply && (legal === 1 || s > alpha)) { choice = m; effort = nodes - before; }
      if (s > alpha) alpha = s;
      if (alpha >= beta) {
        if (quiet) {
          const by = Math.min(1600, 20 * depth * depth);
          learn(index, last, by);
          for (const other of quiets) learn(other, last, -by);
        }
        break;
      }
      if (quiet) quiets.push(index);
    }
    used = start;
    if (!legal) return without ? alpha : check ? -MATE + ply : 0;
    if (!without) keep(slot, depth, best <= from && ttm || bestMove, best, ply, best <= from ? MOST : best >= beta ? LEAST : EXACT);
    return best;
  }

  /** A search from the root in a narrow window around the score expected, made wider as long as the score is outside. */
  function around(depth, score) {
    const wide = depth < 5 || Math.abs(score) > NEAR_MATE;
    for (let low = 5, high = 5; ; ) {
      const alpha = wide || low > 500 ? -INF : score - low | 0, beta = wide || high > 500 ? INF : score + high | 0;
      begun = nodes;
      const s = search(depth, alpha, beta, 0, false);
      if (stopped || (s > alpha && s < beta)) return s;
      if (s <= alpha) low *= 3; else high *= 3;
    }
  }

  const all = () => { used = 0; gen(false); return moves.slice(0, used); };
  const written = (m) => sqName(mFrom(m)) + sqName(mTo(m)) + (mPro(m) ? " nbrq"[mPro(m) - 1] : "");
  function lineFrom(m, most) {
    const line = [];
    while (m && line.length < most && all().includes(m) && make(m)) {
      line.push(written(m));
      m = repeated() ? 0 : keptMove(h0 & TT_MASK);
    }
    for (const _ of line) unmake();
    return line;
  }

  function play(moves) {
    if (moves.length > PLIES - 256) throw new Error(`Too many moves: ${moves.length}`);
    for (const u of moves) {
      const m = all().find((x) => written(x) === u);
      if (!m || !make(m)) throw new Error(`Not a legal move: ${u}`);
    }
  }

  function clear() { worked.fill(0); replies.fill(0); ttKey.fill(0); ttMove.fill(0); ttFlag.fill(0); ttDepth.fill(0); ttScore.fill(0); }

  /** The best move of a position, or null when there is none.
   *  fen: the position. ms: the most time to think, less when the best move is clear. depth: the most moves to look ahead,
   *  in half moves. moves: the moves played since fen, as "e2e4", so repetitions are seen. tell: called with the result of
   *  each depth.
   *  The result has line (the best moves for both sides, the first one to play), cp (hundredths of a pawn) or mate (moves to
   *  mate), both from White's side, depth and nodes (the positions looked at). */
  function think(fen, { ms = 1000, depth: most = 60, moves = [], tell } = {}) {
    setFen(fen); play(moves);
    for (let i = 0; i < worked.length; i++) worked[i] >>= 1;
    nodes = 0; stopped = false; choice = 0;
    const from = Date.now();
    stopAt = from + +ms;
    let best = 0, score = 0, depth = 0;
    const found = () => {
      const white = side ? -score : score, plies = MATE - Math.abs(score);
      return { ...(plies < 200 ? { mate: Math.sign(white) * Math.ceil(plies / 2) } : { cp: Math.round(white * .7) || 0 }), line: lineFrom(best, 8), depth, nodes };
    };
    for (let d = 1; !(d > Math.max(1, most)); d++) {
      const s = around(d, score);
      if (stopped) { best = choice; break; }
      if (!choice) return null;
      best = choice; score = s; depth = d;
      tell?.(found());
      if (Math.abs(s) > NEAR_MATE && MATE - Math.abs(s) <= d) break;
      if (d > 4 && Date.now() - from > ms * (1.5 - 1.2 * effort / (nodes - begun))) break;
    }
    return found();
  }

  globalThis.rafflesia = {
    version: "0.3.0", think, clear, weights: WEIGHTS, phases: PHASE,
    evaluate: (fen) => { setFen(fen); return judge(true); },
    perft: (fen, depth) => { setFen(fen); return perft(depth); },
  };
  if (typeof WorkerGlobalScope !== "undefined") self.onmessage = ({ data }) => self.postMessage(think(data.fen, data));
})();
