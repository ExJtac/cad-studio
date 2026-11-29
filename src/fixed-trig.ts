/** Outward fixed-point enclosures for analytic curve predicates.
 * No floating trigonometric result participates in a boundary decision.
 */
export type Fixed = readonly [bigint, bigint];
// Cover binary64 subnormal angles and leave guard bits for series truncation.
export const trigScale = 1n << 1152n;

export function floorRatio(n: bigint, d: bigint): bigint {
  return n / d - (n < 0n && n % d !== 0n ? 1n : 0n);
}
const ceiling = (n: bigint, d: bigint) => -floorRatio(-n, d);

export function scaledRatioBounds(n: bigint, d: bigint): Fixed {
  return [floorRatio(n * trigScale, d), ceiling(n * trigScale, d)];
}
export const negateFixed = ([lo, hi]: Fixed): Fixed => [-hi, -lo];
export const addFixed = ([a, b]: Fixed, [c, d]: Fixed): Fixed => [a + c, b + d];

function multiply([a, b]: Fixed, [c, d]: Fixed): Fixed {
  const products = [a * c, a * d, b * c, b * d];
  const lo = products.reduce((x, y) => x < y ? x : y);
  const hi = products.reduce((x, y) => x > y ? x : y);
  return [floorRatio(lo, trigScale), ceiling(hi, trigScale)];
}

function factorialSeries(x: Fixed, cosine: boolean): Fixed {
  const squared = multiply(x, x);
  let term: Fixed = cosine ? [trigScale, trigScale] : x;
  let result = term;
  for (let n = 1; ; n++) {
    const upper = 2 * n + (cosine ? 0 : 1);
    const divisor = BigInt(upper * (upper - 1));
    const [lo, hi] = multiply(term, squared);
    term = [floorRatio(lo, divisor), ceiling(hi, divisor)];
    // Input is a nonnegative angle below one turn. By this point
    // subsequent terms decrease and the alternating tail is enclosed.
    if (n > 8 && term[1] <= 1n) return [result[0] - 1n, result[1] + 1n];
    result = addFixed(result, n % 2 ? negateFixed(term) : term);
  }
}

export function enclosedSinCos(n: bigint, d: bigint): Readonly<{ cos: Fixed; sin: Fixed }> {
  const input = scaledRatioBounds(n, d);
  return { cos: factorialSeries(input, true), sin: factorialSeries(input, false) };
}

function atanSmall(n: bigint, d: bigint): Fixed {
  if (!n) return [0n, 0n];
  if (n < 0n) return negateFixed(atanSmall(-n, d));
  const x = scaledRatioBounds(n, d);
  const squared = multiply(x, x);
  let power = x;
  let result = power;
  for (let k = 1; ; k++) {
    power = multiply(power, squared);
    const divisor = BigInt(2 * k + 1);
    const term: Fixed = [floorRatio(power[0], divisor), ceiling(power[1], divisor)];
    if (term[1] <= 1n) return [result[0] - 1n, result[1] + 1n];
    result = addFixed(result, k % 2 ? negateFixed(term) : term);
  }
}

// Machin's formula gives a certified pi enclosure from two short series.
const at5 = atanSmall(1n, 5n);
const at239 = atanSmall(1n, 239n);
export const quarterPi: Fixed = [4n * at5[0] - at239[1], 4n * at5[1] - at239[0]];

export function enclosedQuarterAngle(n: bigint, d: bigint, quarter: number): Fixed {
  const small = n * 2n <= d ? atanSmall(n, d) : addFixed(quarterPi, atanSmall(n - d, n + d));
  return [2n * (small[0] + BigInt(quarter) * quarterPi[0]), 2n * (small[1] + BigInt(quarter) * quarterPi[1])];
}

export function enclosedDegreeDirections(n: bigint, d: bigint): Readonly<{ cos: Fixed; sin: Fixed }> {
  const eighth = 45n * d;
  if (n % eighth === 0n) {
    // Only the direction matters. The same positive scale for each
    // nonzero component gives the cardinal and diagonal rays exactly.
    const values = [1n, 1n, 0n, -1n, -1n, -1n, 0n, 1n];
    const k = Number(n / eighth);
    const c = values[k];
    const s = values[(k + 6) % 8];
    return { cos: [c, c], sin: [s, s] };
  }
  const input: Fixed = [floorRatio(n * quarterPi[0], eighth), ceiling(n * quarterPi[1], eighth)];
  return { cos: factorialSeries(input, true), sin: factorialSeries(input, false) };
}
