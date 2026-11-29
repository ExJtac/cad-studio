const rows: bigint[][] = [[1n]];

export function bernsteinRow(degree: number): readonly bigint[] {
  while (rows.length <= degree) {
    const n = rows.length;
    const prior = rows[n - 1];
    rows.push(Array.from({ length: n + 1 }, (_, i) => (prior[i - 1] ?? 0n) + (prior[i] ?? 0n)));
  }
  return rows[degree];
}

export function integerGcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

const productScales: bigint[] = [];

/** Bernstein multiplication with a common positive integer scale for the output degree. */
export function bernsteinProduct(a: readonly bigint[], b: readonly bigint[]): readonly bigint[] {
  const p = a.length - 1;
  const q = b.length - 1;
  const left = bernsteinRow(p);
  const right = bernsteinRow(q);
  const row = bernsteinRow(p + q);
  const scale = productScales[p + q] ??= row.reduce((lcm, value) => lcm / integerGcd(lcm, value) * value, 1n);
  return row.map((coefficient, k) => {
    let value = 0n;
    for (let i = Math.max(0, k - q); i <= Math.min(p, k); i++) value += left[i] * right[k - i] * a[i] * b[k - i];
    return value * (scale / coefficient);
  });
}

/** Exact midpoint Bernstein subdivision; both outputs share a scale of 2^degree. */
export function splitBernstein<T>(controls: readonly T[], add: (a: T, b: T) => T,
    shift: (value: T, bits: bigint) => T): readonly [readonly T[], readonly T[]] {
  const left: T[] = [];
  const right: T[] = [];
  let row = controls;
  for (let i = controls.length - 1; i >= 0; i--) {
    left.push(shift(row[0], BigInt(i)));
    right.push(shift(row.at(-1)!, BigInt(i)));
    if (i) row = row.slice(1).map((value, j) => add(row[j], value));
  }
  return [left, right.reverse()];
}
