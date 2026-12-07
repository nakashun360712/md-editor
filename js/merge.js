// 行単位の差分と三方向マージ（純粋関数。DOM にも Drive にも依存しない）。仕様は docs/SPEC.md §14.1。
//
// テキストは `\n` 区切りの行配列として扱う（`text.split('\n')`）。末尾の改行は「最後の空行」として現れるので、
// `lines.join('\n')` で元の文字列に厳密に戻る。`\r\n` は事前に `\n` に揃える。

/** `\r\n` を `\n` に揃える */
export const normalizeEol = (s) => String(s).replace(/\r\n/g, '\n');

/** 行配列に分ける（`\r\n` は `\n` に揃える）。`joinLines(splitLines(t)) === normalizeEol(t)` */
export const splitLines = (s) => normalizeEol(s).split('\n');
export const joinLines = (lines) => lines.join('\n');

// Myers 法の編集距離の上限。これを超える（ほぼ全面的に違う）ときは、共通の先頭・末尾を除いた範囲を
// まるごと1つの変更として扱う（正しいが粗い差分になる。マージでは衝突しやすくなるだけで、安全側）
const MAX_EDIT_DISTANCE = 2500;

const toLines = (x) => (Array.isArray(x) ? x : splitLines(x));

/**
 * 行単位の差分。変更のあった範囲（ハンク）の配列を返す。
 * 各ハンクは `{aStart, aEnd, bStart, bEnd}`（行番号、end は含まない）で、a の [aStart, aEnd) が b の [bStart, bEnd) に変わったことを表す。
 * 挿入は aStart === aEnd、削除は bStart === bEnd。隣り合う変更は1つにまとめる（ハンクの間には必ず変わらない行が1行以上ある）。
 * @param {string | string[]} a
 * @param {string | string[]} b
 * @returns {{aStart: number, aEnd: number, bStart: number, bEnd: number}[]}
 */
export function diffLines(a, b) {
  const A = toLines(a);
  const B = toLines(b);
  const matches = lcsMatches(A, B); // [[i, j], ...] 昇順
  const hunks = [];
  let pi = 0;
  let pj = 0;
  for (const [i, j] of matches) {
    if (i > pi || j > pj) hunks.push({ aStart: pi, aEnd: i, bStart: pj, bEnd: j });
    pi = i + 1;
    pj = j + 1;
  }
  if (A.length > pi || B.length > pj) hunks.push({ aStart: pi, aEnd: A.length, bStart: pj, bEnd: B.length });
  return hunks;
}

/** 一致する行の組 [i, j] を昇順で返す（先頭・末尾の共通部分を除いてから Myers 法） */
function lcsMatches(A, B) {
  const n = A.length;
  const m = B.length;
  let pre = 0;
  while (pre < n && pre < m && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && A[n - 1 - suf] === B[m - 1 - suf]) suf++;

  const out = [];
  for (let i = 0; i < pre; i++) out.push([i, i]);
  const midA = A.slice(pre, n - suf);
  const midB = B.slice(pre, m - suf);
  if (midA.length && midB.length) {
    // 行を整数に直して比較を速くする
    const ids = new Map();
    const id = (s) => {
      let v = ids.get(s);
      if (v === undefined) {
        v = ids.size;
        ids.set(s, v);
      }
      return v;
    };
    const ia = Int32Array.from(midA, id);
    const ib = Int32Array.from(midB, id);
    const mid = myers(ia, ib);
    if (mid) for (const [i, j] of mid) out.push([i + pre, j + pre]);
  }
  for (let k = suf; k > 0; k--) out.push([n - k, m - k]);
  return out;
}

/** Myers の O(ND) 法。一致する組を返す。編集距離が上限を超えたら null（一致なし扱い） */
function myers(a, b) {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDIT_DISTANCE);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = []; // trace[d] = d 回目の探索後の v の [-d, d] 部分
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) found = d;
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  if (found < 0) return null;

  const matches = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1]; // 添字 = k + (d - 1)
    const at = (k) => prev[k + (d - 1)];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      matches.push([x - 1, y - 1]);
      x--;
      y--;
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    matches.push([x - 1, y - 1]);
    x--;
    y--;
  }
  return matches.reverse();
}

const touches = (p, q) => p.start <= q.end && q.start <= p.end;
const sameChange = (p, q) =>
  p.start === q.start && p.end === q.end && p.lines.length === q.lines.length && p.lines.every((l, i) => l === q.lines[i]);

/** base→x のハンクを {start, end, lines}（base 上の範囲と置き換える行）で返す */
function changeSet(baseLines, xLines) {
  return diffLines(baseLines, xLines).map((h) => ({ start: h.aStart, end: h.aEnd, lines: xLines.slice(h.bStart, h.bEnd) }));
}

/**
 * 三方向マージ。base→local と base→remote の変更が、base 上で重ならず隣接もしなければ、両方を適用した結果を返す。
 * 重なる・隣接する（間に変更されない行が0行）変更があれば衝突（ok: false）。ただし両方が同じ変更をしている箇所は1回だけ適用する。
 * 結果の改行は `\n`（`\r\n` は事前に揃える）。
 * @returns {{ok: true, text: string} | {ok: false}}
 */
export function merge3(base, local, remote) {
  const B = normalizeEol(base);
  const L = normalizeEol(local);
  const R = normalizeEol(remote);
  if (L === R) return { ok: true, text: L };
  if (B === L) return { ok: true, text: R };
  if (B === R) return { ok: true, text: L };

  const baseLines = B.split('\n');
  const ls = changeSet(baseLines, L.split('\n'));
  const rs = changeSet(baseLines, R.split('\n'));

  const applied = [];
  let i = 0;
  let j = 0;
  while (i < ls.length || j < rs.length) {
    const p = ls[i];
    const q = rs[j];
    if (p && q && touches(p, q)) {
      if (!sameChange(p, q)) return { ok: false };
      applied.push(p);
      i++;
      j++;
    } else if (p && (!q || p.start < q.start)) {
      applied.push(p);
      i++;
    } else {
      applied.push(q);
      j++;
    }
  }

  const out = [];
  let pos = 0;
  for (const h of applied) {
    for (let k = pos; k < h.start; k++) out.push(baseLines[k]);
    for (const l of h.lines) out.push(l);
    pos = h.end;
  }
  for (let k = pos; k < baseLines.length; k++) out.push(baseLines[k]);
  return { ok: true, text: out.join('\n') };
}

/**
 * local でのカーソル位置（文字オフセット）を merged での位置に移す。
 * カーソルのある行が merged にも残っていれば、その行の同じ列へ。無ければ（変更された範囲の中なら）その範囲の近くへ。
 * local / merged は `\n` 区切り（`\r\n` は揃えてから渡す）。
 */
export function mapCursor(local, merged, offset) {
  const L = String(local);
  const M = String(merged);
  const off = Math.max(0, Math.min(Number.isFinite(offset) ? offset : 0, L.length));
  if (L === M) return off;

  const lLines = L.split('\n');
  const mLines = M.split('\n');
  // カーソルの行と列
  let line = 0;
  let lineStart = 0;
  for (let p = 0; p < lLines.length; p++) {
    const end = lineStart + lLines[p].length;
    if (off <= end) {
      line = p;
      break;
    }
    lineStart = end + 1;
    line = p + 1;
  }
  if (line >= lLines.length) line = lLines.length - 1;
  const col = off - lineStart;

  let target = -1;
  let delta = 0; // これまでのハンクで行数がどれだけ増減したか
  let inHunk = null;
  for (const h of diffLines(lLines, mLines)) {
    if (line < h.aStart) break;
    if (line < h.aEnd) {
      inHunk = h;
      break;
    }
    delta = h.bEnd - h.aEnd;
  }
  if (!inHunk) target = line + delta;
  else if (inHunk.bEnd > inHunk.bStart) target = Math.min(inHunk.bStart + (line - inHunk.aStart), inHunk.bEnd - 1);
  else target = Math.min(inHunk.bStart, mLines.length - 1); // 行ごと消えた → 消えた位置の次の行
  target = Math.max(0, Math.min(target, mLines.length - 1));

  let start = 0;
  for (let p = 0; p < target; p++) start += mLines[p].length + 1;
  const keepCol = !inHunk || inHunk.bEnd > inHunk.bStart ? col : 0;
  return start + Math.min(keepCol, mLines[target].length);
}
