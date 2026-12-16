/** Line diff (LCS). Inputs are tool edit strings, so they are small; very large inputs fall back to a block replace. */

export type DiffLine = { type: 'same' | 'add' | 'del'; text: string; oldNo?: number; newNo?: number };

const MAX_CELLS = 400_000;

function lcsTable(a: string[], b: string[]): Uint32Array {
  const w = b.length + 1;
  const t = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      t[i * w + j] =
        a[i] === b[j] ? (t[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(t[(i + 1) * w + j] ?? 0, t[i * w + j + 1] ?? 0);
    }
  }
  return t;
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  const out: DiffLine[] = [];

  if (a.length * b.length > MAX_CELLS) {
    a.forEach((text, i) => out.push({ type: 'del', text, oldNo: i + 1 }));
    b.forEach((text, i) => out.push({ type: 'add', text, newNo: i + 1 }));
    return out;
  }

  const t = lcsTable(a, b);
  const w = b.length + 1;
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const left = a[i] ?? '';
    const right = b[j] ?? '';
    if (left === right) {
      out.push({ type: 'same', text: left, oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if ((t[(i + 1) * w + j] ?? 0) >= (t[i * w + j + 1] ?? 0)) {
      out.push({ type: 'del', text: left, oldNo: i + 1 });
      i++;
    } else {
      out.push({ type: 'add', text: right, newNo: j + 1 });
      j++;
    }
  }
  for (; i < a.length; i++) out.push({ type: 'del', text: a[i] ?? '', oldNo: i + 1 });
  for (; j < b.length; j++) out.push({ type: 'add', text: b[j] ?? '', newNo: j + 1 });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type === 'add') added++;
    else if (l.type === 'del') removed++;
  }
  return { added, removed };
}
