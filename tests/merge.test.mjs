import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, merge3, mapCursor, splitLines, joinLines, normalizeEol } from '../js/merge.js';

const ok = (r) => {
  assert.equal(r.ok, true, 'ok のはず');
  return r.text;
};
const lines = (...a) => a.join('\n');

// ---------- diffLines ----------
test('diffLines: 同じなら差分なし', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nb\nc'), []);
  assert.deepEqual(diffLines('', ''), []);
});

test('diffLines: 挿入・削除・置換', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nX\nb\nc'), [{ aStart: 1, aEnd: 1, bStart: 1, bEnd: 2 }]);
  assert.deepEqual(diffLines('a\nb\nc', 'a\nc'), [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 1 }]);
  assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc'), [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 }]);
});

test('diffLines: 離れた2か所は別のハンク、隣り合う変更は1つ', () => {
  assert.equal(diffLines('a\nb\nc\nd\ne', 'A\nb\nc\nd\nE').length, 2);
  assert.equal(diffLines('a\nb\nc\nd\ne', 'a\nB\nC\nd\ne').length, 1);
});

test('diffLines: 配列も受け付ける', () => {
  assert.deepEqual(diffLines(['a', 'b'], ['a', 'c']), [{ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 }]);
});

test('diffLines: 日本語の行と重複する行', () => {
  const h = diffLines('あ\nい\nあ\nう', 'あ\nい\nあ\nえ\nう');
  assert.equal(h.length, 1);
  assert.equal(h[0].bEnd - h[0].bStart, 1);
});

test('diffLines: 数千行でも実用速度（先頭と末尾に変更）', () => {
  const base = Array.from({ length: 5000 }, (_, i) => `行 ${i}`);
  const next = [...base];
  next[10] = 'changed';
  next.splice(4000, 0, 'inserted');
  next.splice(2500, 3);
  const t0 = Date.now();
  const h = diffLines(base, next);
  assert.equal(h.length, 3);
  assert.ok(Date.now() - t0 < 2000);
});

test('diffLines: 全面的に違っても止まらず、結果は正しい（粗い差分になりうる）', () => {
  const a = Array.from({ length: 3500 }, (_, i) => `a${i}`);
  const b = Array.from({ length: 3500 }, (_, i) => `b${i}`);
  const t0 = Date.now();
  const h = diffLines(a, b);
  assert.ok(Date.now() - t0 < 5000);
  // 適用すると b に戻る
  const out = [];
  let pos = 0;
  for (const x of h) {
    out.push(...a.slice(pos, x.aStart), ...b.slice(x.bStart, x.bEnd));
    pos = x.aEnd;
  }
  out.push(...a.slice(pos));
  assert.deepEqual(out, b);
});

test('splitLines / joinLines / normalizeEol', () => {
  assert.deepEqual(splitLines('a\r\nb\n'), ['a', 'b', '']);
  assert.equal(joinLines(splitLines('a\r\nb\n')), 'a\nb\n');
  assert.equal(normalizeEol('a\r\nb\rc'), 'a\nb\rc');
});

// ---------- merge3 ----------
test('merge3: 離れた場所の変更（前後）をまとめる', () => {
  const base = lines('1', '2', '3', '4', '5', '6');
  const local = lines('1', '2 local', '3', '4', '5', '6');
  const remote = lines('1', '2', '3', '4', '5', '6 remote');
  assert.equal(ok(merge3(base, local, remote)), lines('1', '2 local', '3', '4', '5', '6 remote'));
  // 左右を入れ替えても同じ
  assert.equal(ok(merge3(base, remote, local)), lines('1', '2 local', '3', '4', '5', '6 remote'));
});

test('merge3: 間に1行あれば隣接ではない', () => {
  const base = lines('a', 'b', 'c', 'd');
  const local = lines('A', 'b', 'c', 'd');
  const remote = lines('a', 'b', 'C', 'd');
  assert.equal(ok(merge3(base, local, remote)), lines('A', 'b', 'C', 'd'));
});

test('merge3: 隣接（間に変更されない行が0行）は衝突', () => {
  const base = lines('a', 'b', 'c', 'd');
  assert.equal(merge3(base, lines('A', 'b', 'c', 'd'), lines('a', 'B', 'c', 'd')).ok, false);
  // 挿入と置換が隣接
  assert.equal(merge3(base, lines('a', 'X', 'b', 'c', 'd'), lines('a', 'B', 'c', 'd')).ok, false);
  // 挿入と挿入が同じ位置
  assert.equal(merge3(base, lines('a', 'X', 'b', 'c', 'd'), lines('a', 'Y', 'b', 'c', 'd')).ok, false);
});

test('merge3: 重なる変更は衝突', () => {
  const base = lines('a', 'b', 'c', 'd', 'e');
  assert.equal(merge3(base, lines('a', 'X', 'Y', 'd', 'e'), lines('a', 'b', 'Z', 'W', 'e')).ok, false);
  assert.equal(merge3(base, lines('a', 'X', 'c', 'd', 'e'), lines('a', 'Y', 'c', 'd', 'e')).ok, false);
  // 一方が削除、もう一方が同じ行を編集
  assert.equal(merge3(base, lines('a', 'c', 'd', 'e'), lines('a', 'B', 'c', 'd', 'e')).ok, false);
});

test('merge3: 同じ変更は衝突ではなく1回だけ適用する', () => {
  const base = lines('a', 'b', 'c', 'd', 'e');
  const same = lines('a', 'B', 'c', 'd', 'e');
  assert.equal(ok(merge3(base, same, same)), same);
  // 同じ変更 + 別の場所の変更
  const local = lines('a', 'B', 'c', 'd', 'E');
  assert.equal(ok(merge3(base, local, same)), local);
  // 同じ挿入を両方が行っても二重にならない（他の変更と一緒でも）
  const l2 = lines('a', 'NEW', 'b', 'c', 'd', 'e!');
  const r2 = lines('a', 'NEW', 'b', 'c', 'd', 'e');
  assert.equal(ok(merge3(base, l2, r2)), l2);
  // 同じ削除
  const del = lines('a', 'c', 'd', 'e');
  assert.equal(ok(merge3(base, del, del)), del);
});

test('merge3: 同じ範囲で内容が違えば衝突', () => {
  const base = lines('a', 'b', 'c');
  assert.equal(merge3(base, lines('a', 'X', 'c'), lines('a', 'Y', 'c')).ok, false);
});

test('merge3: 片方だけ変更', () => {
  const base = lines('a', 'b', 'c');
  const changed = lines('a', 'b', 'c', 'd');
  assert.equal(ok(merge3(base, base, changed)), changed);
  assert.equal(ok(merge3(base, changed, base)), changed);
});

test('merge3: 追加のみ / 削除のみ', () => {
  const base = lines('1', '2', '3', '4', '5');
  const added = lines('0', '1', '2', '3', '4', '5');
  const removed = lines('1', '2', '3', '4');
  assert.equal(ok(merge3(base, added, removed)), lines('0', '1', '2', '3', '4'));
  const removedMid = lines('1', '2', '4', '5');
  const addedEnd = lines('1', '2', '3', '4', '5', '6');
  assert.equal(ok(merge3(base, removedMid, addedEnd)), lines('1', '2', '4', '5', '6'));
});

test('merge3: 空ファイル', () => {
  assert.equal(ok(merge3('', '', 'x')), 'x');
  assert.equal(ok(merge3('', 'x', '')), 'x');
  assert.equal(ok(merge3('', '', '')), '');
  assert.equal(merge3('', 'x', 'y').ok, false);
  assert.equal(ok(merge3('', 'x', 'x')), 'x');
  // 全部消した側と、別の場所を編集した側（重なるので衝突）
  assert.equal(merge3('a\nb\nc', '', 'a\nb\nC').ok, false);
});

test('merge3: 末尾の改行の有無', () => {
  // 片側だけ末尾改行を付けた + 別の場所の変更
  assert.equal(ok(merge3('a\nb\nc\nd', 'a\nb\nc\nd\n', 'A\nb\nc\nd')), 'A\nb\nc\nd\n');
  assert.equal(ok(merge3('a\nb\nc\nd\n', 'a\nb\nc\nd', 'A\nb\nc\nd\n')), 'A\nb\nc\nd');
  // 末尾改行ありのファイルで、先頭と末尾の近くを別々に編集
  assert.equal(ok(merge3('a\nb\nc\nd\n', 'A\nb\nc\nd\n', 'a\nb\nc\nD\n')), 'A\nb\nc\nD\n');
  // 末尾に行を追加（改行あり）と、先頭の編集
  assert.equal(ok(merge3('a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nc\nd\n')), 'A\nb\nc\nd\n');
  // 末尾改行なしの最終行の編集 + 先頭の編集
  assert.equal(ok(merge3('a\nb\nc', 'A\nb\nc', 'a\nb\nC')), 'A\nb\nC');
});

test('merge3: CRLF は LF に揃えてから比較する', () => {
  const base = 'a\r\nb\r\nc\r\nd\r\n';
  const local = 'A\nb\nc\nd\n'; // textarea は LF
  const remote = 'a\r\nb\r\nc\r\nD\r\n';
  assert.equal(ok(merge3(base, local, remote)), 'A\nb\nc\nD\n');
  // 改行コードだけが違うのは変更ではない
  assert.equal(ok(merge3(base, 'a\nb\nc\nd\n', remote)), 'a\nb\nc\nD\n');
});

test('merge3: 日本語', () => {
  const base = lines('# 今日', '', '## 予定', '- 会議', '', '## メモ', '- はじめ');
  const local = lines('# 今日', '', '## 予定', '- 会議', '', '## メモ', '- はじめ', '- 追記した');
  const remote = lines('# 今日', '', '## 予定', '- 会議', '- 打ち合わせ 10:00', '', '## メモ', '- はじめ');
  assert.equal(
    ok(merge3(base, local, remote)),
    lines('# 今日', '', '## 予定', '- 会議', '- 打ち合わせ 10:00', '', '## メモ', '- はじめ', '- 追記した'),
  );
});

test('merge3: カレンダー区間だけが外部で書き換わり、local は別のセクションを編集', () => {
  const cal = (...ev) => lines('<!-- calendar-auto:start -->', ...ev, '<!-- calendar-auto:end -->');
  const doc = (calendar, tasks, memo) => lines('# 2026-12-07', '', '## 予定', calendar, '', '## タスク', ...tasks, '', '## メモ', ...memo);
  const base = doc(cal('- 09:00 朝会'), ['- [ ] 買い物', '- [ ] メール返信'], ['- ']);
  const local = doc(cal('- 09:00 朝会'), ['- [x] 買い物', '- [ ] メール返信', '- [ ] 追加のタスク'], ['- 午前は集中できた']);
  const remote = doc(cal('- 09:00 朝会', '- 13:00 打ち合わせ', '- 16:30 面談'), ['- [ ] 買い物', '- [ ] メール返信'], ['- ']);
  const m = ok(merge3(base, local, remote));
  assert.equal(m, doc(cal('- 09:00 朝会', '- 13:00 打ち合わせ', '- 16:30 面談'), ['- [x] 買い物', '- [ ] メール返信', '- [ ] 追加のタスク'], ['- 午前は集中できた']));
  // local がカレンダー区間の中（外部の挿入位置に隣接する行）を触ると衝突する（安全側）
  const local2 = base.replace('- 09:00 朝会', '- 09:00 朝会（編集）');
  assert.equal(merge3(base, local2, remote).ok, false);
  // 見出し行（カレンダー区間の外、離れている）の編集はまとめられる
  assert.equal(merge3(base, base.replace('## 予定', '## 予定（編集）'), remote).ok, true);
});

test('merge3: 結果は対称（local と remote を入れ替えても同じ）', () => {
  const base = lines('a', 'b', 'c', 'd', 'e', 'f');
  const local = lines('a', 'B', 'c', 'd', 'e', 'f');
  const remote = lines('a', 'b', 'c', 'd', 'E', 'f', 'g');
  assert.equal(ok(merge3(base, local, remote)), ok(merge3(base, remote, local)));
});

// ---------- mapCursor ----------
test('mapCursor: 変更がなければそのまま', () => {
  assert.equal(mapCursor('abc\ndef', 'abc\ndef', 5), 5);
});

test('mapCursor: 上に行が増えたら、同じ行の同じ列へ', () => {
  const local = lines('first', 'second', 'third');
  const merged = lines('NEW1', 'NEW2', 'first', 'second', 'third');
  const off = local.indexOf('second') + 3; // second の 3 文字目
  const out = mapCursor(local, merged, off);
  assert.equal(merged.slice(out - 3, out + 3), 'second');
  assert.equal(out, merged.indexOf('second') + 3);
});

test('mapCursor: 下に行が増えても動かない', () => {
  const local = lines('first', 'second', 'third');
  const merged = lines('first', 'second', 'third', 'tail');
  assert.equal(mapCursor(local, merged, 8), 8);
});

test('mapCursor: 上の行が消えたら前にずれる', () => {
  const local = lines('x', 'y', 'target line');
  const merged = lines('target line');
  assert.equal(mapCursor(local, merged, local.indexOf('target') + 4), 4);
});

test('mapCursor: カーソルの行が消えたら近い位置へ', () => {
  const local = lines('a', 'b', 'c', 'd');
  const merged = lines('a', 'c', 'd');
  const out = mapCursor(local, merged, local.indexOf('b')); // b の行頭
  assert.ok(out >= 0 && out <= merged.length);
  assert.equal(merged.slice(out, out + 1), 'c'); // 消えた位置の次の行
});

test('mapCursor: 先頭・末尾・範囲外', () => {
  assert.equal(mapCursor('abc', 'xx\nabc', 0), 3);
  assert.equal(mapCursor('abc', 'abc\nxx', 3), 3);
  assert.equal(mapCursor('abc', 'xx\nabc\nyy', 99), 6);
  assert.equal(mapCursor('abc', 'xx\nabc', -5), 3);
  assert.equal(mapCursor('', 'abc', 0), 0);
  assert.equal(mapCursor('abc', '', 2), 0);
});

test('mapCursor: 列は行の長さを超えない', () => {
  const local = lines('short', 'a very long line here');
  const merged = lines('short', 'tiny');
  const out = mapCursor(local, merged, local.length);
  assert.ok(out <= merged.length);
});

test('mapCursor: マージ結果との組み合わせ（日本語）', () => {
  const base = lines('# タイトル', '', '- 一', '- 二', '', '## 末尾', '- 終わり');
  const local = lines('# タイトル', '', '- 一', '- 二 編集中', '', '## 末尾', '- 終わり');
  const remote = lines('# タイトル', '外部の1行', '', '- 一', '- 二', '', '## 末尾', '- 終わり');
  const merged = ok(merge3(base, local, remote));
  const cursor = local.indexOf('編集中') + 2;
  const out = mapCursor(local, merged, cursor);
  assert.equal(merged.slice(out - 2, out), '編集');
});

// ---------- ランダムテスト（決定的な PRNG） ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 行がすべて異なる base を作る（差分が一意に決まるように） */
function genBase(rnd, n) {
  return Array.from({ length: n }, (_, i) => `B${i}-${Math.floor(rnd() * 1e6)}`);
}

let freshSeq = 0;
const fresh = () => `X${++freshSeq}`;

/**
 * base 上に、互いに（同じ側同士も）変更されない行を1行以上挟んだ変更領域を作る。
 * 各領域 {start, end, side, lines}。side は 'L' | 'R'。
 */
function genSeparatedRegions(rnd, n) {
  const regions = [];
  let pos = Math.floor(rnd() * 3);
  while (pos <= n) {
    const len = Math.floor(rnd() * 4); // 0 = 挿入
    const end = Math.min(n, pos + len);
    if (pos === n && end === n && len > 0) break;
    const kind = rnd();
    const count = len === 0 ? 1 + Math.floor(rnd() * 2) : kind < 0.3 ? 0 : 1 + Math.floor(rnd() * 3);
    regions.push({
      start: pos,
      end,
      side: rnd() < 0.5 ? 'L' : 'R',
      lines: Array.from({ length: count }, fresh),
    });
    pos = end + 1 + Math.floor(rnd() * 3); // 1 行以上空ける
  }
  return regions;
}

function applyRegions(base, regions) {
  const out = [];
  let pos = 0;
  for (const r of regions) {
    out.push(...base.slice(pos, r.start), ...r.lines);
    pos = r.end;
  }
  out.push(...base.slice(pos));
  return out;
}

test('ランダム: 重ならない変更はどちらも含めて ok になる', () => {
  const rnd = mulberry32(12345);
  let withBoth = 0;
  for (let iter = 0; iter < 400; iter++) {
    const base = genBase(rnd, 4 + Math.floor(rnd() * 40));
    const regions = genSeparatedRegions(rnd, base.length);
    const L = regions.filter((r) => r.side === 'L');
    const R = regions.filter((r) => r.side === 'R');
    if (L.length && R.length) withBoth++;
    const local = joinLines(applyRegions(base, L));
    const remote = joinLines(applyRegions(base, R));
    const expected = joinLines(applyRegions(base, regions));
    const baseText = joinLines(base);
    const r = merge3(baseText, local, remote);
    assert.equal(r.ok, true, `iter ${iter}`);
    assert.equal(r.text, expected, `iter ${iter}`);
    // 両方の変更が含まれている
    for (const reg of regions) for (const l of reg.lines) assert.ok(r.text.split('\n').includes(l));
    // 対称
    assert.equal(ok(merge3(baseText, remote, local)), expected);
  }
  assert.ok(withBoth > 100, 'テストが偏っていない');
});

test('ランダム: 重なる・隣接する変更は衝突し、同一の変更は1回だけ適用される', () => {
  const rnd = mulberry32(777);
  let conflicts = 0;
  let identical = 0;
  for (let iter = 0; iter < 500; iter++) {
    const base = genBase(rnd, 3 + Math.floor(rnd() * 30));
    const n = base.length;
    // 領域 P（local）。Q（remote）は P に重なる／隣接する
    const ps = Math.floor(rnd() * (n + 1));
    const pe = Math.min(n, ps + Math.floor(rnd() * 4));
    let qs;
    let qe;
    const mode = rnd();
    if (mode < 0.25) {
      qs = ps;
      qe = pe; // 同じ範囲
    } else {
      // 重なる or 隣接（touches を満たす）
      qs = Math.max(0, ps - Math.floor(rnd() * 3));
      qe = Math.min(n, Math.max(qs, pe + Math.floor(rnd() * 3)));
      if (!(qs <= pe && ps <= qe)) {
        qs = ps;
        qe = pe;
      }
    }
    const pLines = Array.from({ length: pe > ps ? Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 2) }, fresh);
    const sameLines = qs === ps && qe === pe && rnd() < 0.4;
    const qLines = sameLines
      ? [...pLines]
      : Array.from({ length: qe > qs ? Math.floor(rnd() * 3) : 1 + Math.floor(rnd() * 2) }, fresh);
    const baseText = joinLines(base);
    const local = joinLines(applyRegions(base, [{ start: ps, end: pe, lines: pLines }]));
    const remote = joinLines(applyRegions(base, [{ start: qs, end: qe, lines: qLines }]));
    const r = merge3(baseText, local, remote);
    const identicalChange = sameLines || (local === remote);
    if (identicalChange) {
      identical++;
      assert.equal(r.ok, true, `iter ${iter} 同一の変更`);
      assert.equal(r.text, local, `iter ${iter} 1回だけ適用`);
    } else if (local === baseText || remote === baseText) {
      // 片方が実質変更なし（削除する行が無く挿入も無い等）→ ok で他方になる
      assert.equal(r.ok, true);
      assert.equal(r.text, local === baseText ? remote : local);
    } else {
      conflicts++;
      assert.equal(r.ok, false, `iter ${iter} 衝突のはず: [${ps},${pe}) vs [${qs},${qe})`);
    }
  }
  assert.ok(conflicts > 150 && identical > 20, `conflicts=${conflicts} identical=${identical}`);
});

test('ランダム: 任意の編集でも、ok なら対称で、片側が変更なしなら他方になる', () => {
  const rnd = mulberry32(4242);
  const edit = (lines0) => {
    const out = [...lines0];
    const k = Math.floor(rnd() * 4);
    for (let i = 0; i < k; i++) {
      const at = Math.floor(rnd() * (out.length + 1));
      const r = rnd();
      if (r < 0.4) out.splice(at, 0, fresh());
      else if (r < 0.7) out.splice(at, 1);
      else if (at < out.length) out[at] = fresh();
    }
    return out;
  };
  for (let iter = 0; iter < 400; iter++) {
    const base = genBase(rnd, Math.floor(rnd() * 25));
    const local = edit(base);
    const remote = edit(base);
    const [b, l, r] = [joinLines(base), joinLines(local), joinLines(remote)];
    const m1 = merge3(b, l, r);
    const m2 = merge3(b, r, l);
    assert.equal(m1.ok, m2.ok, `iter ${iter} 対称性`);
    if (m1.ok) assert.equal(m1.text, m2.text);
    assert.equal(ok(merge3(b, b, r)), r);
    assert.equal(ok(merge3(b, l, b)), l);
    assert.equal(ok(merge3(b, l, l)), l);
    if (m1.ok) {
      // local の追加行・remote の追加行は、base に無かった行のうち結果に残るべきもの（削除されていない限り）を含む
      const resLines = new Set(m1.text.split('\n'));
      for (const x of local) if (x.startsWith('X') && !base.includes(x)) assert.ok(resLines.has(x), `local の行 ${x} が消えた`);
      for (const x of remote) if (x.startsWith('X') && !base.includes(x)) assert.ok(resLines.has(x), `remote の行 ${x} が消えた`);
    }
  }
});

test('ランダム: diffLines を適用すると b に戻る', () => {
  const rnd = mulberry32(99);
  for (let iter = 0; iter < 300; iter++) {
    const pool = ['a', 'b', 'c', 'd', 'e', '', 'あ'];
    const gen = () => Array.from({ length: Math.floor(rnd() * 30) }, () => pool[Math.floor(rnd() * pool.length)]);
    const a = gen();
    const b = gen();
    const out = [];
    let pos = 0;
    for (const h of diffLines(a, b)) {
      assert.ok(h.aStart >= pos);
      out.push(...a.slice(pos, h.aStart), ...b.slice(h.bStart, h.bEnd));
      pos = h.aEnd;
    }
    out.push(...a.slice(pos));
    assert.deepEqual(out, b);
  }
});

test('ランダム: mapCursor は常に範囲内で、変わらない行の同じ列に移る', () => {
  const rnd = mulberry32(2024);
  for (let iter = 0; iter < 300; iter++) {
    const base = genBase(rnd, 5 + Math.floor(rnd() * 20));
    const regions = genSeparatedRegions(rnd, base.length);
    const L = regions.filter((r) => r.side === 'L');
    const R = regions.filter((r) => r.side === 'R');
    const local = joinLines(applyRegions(base, L));
    const remote = joinLines(applyRegions(base, R));
    const merged = ok(merge3(joinLines(base), local, remote));
    const off = Math.floor(rnd() * (local.length + 1));
    const out = mapCursor(local, merged, off);
    assert.ok(out >= 0 && out <= merged.length);
    // local の行がそのまま merged にあるなら、同じ列の文字を指す
    const lineStart = local.lastIndexOf('\n', off - 1) + 1;
    let lineEnd = local.indexOf('\n', off);
    if (lineEnd < 0) lineEnd = local.length;
    const line = local.slice(lineStart, lineEnd);
    if (line && line.startsWith('B') && merged.split('\n').includes(line)) {
      const col = off - lineStart;
      const outStart = merged.lastIndexOf('\n', out - 1) + 1;
      assert.equal(out - outStart, col);
      assert.equal(merged.slice(outStart, outStart + line.length), line);
    }
  }
});
