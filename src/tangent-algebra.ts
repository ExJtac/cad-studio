import { add, exact, multiply, scaled, scaledRoot, sign, type Interval } from "./tangent-support.ts";

export type RadicalValue = readonly bigint[];

// Coefficients index products of the authored line lengths by a bit mask.
// Sign tests eliminate one radical at a time by comparing squared magnitudes.
// This also handles dependent roots without assuming a linearly independent basis.
export function tangentAlgebra(lengthSquares: readonly bigint[]) {
  const size = 1 << lengthSquares.length;
  const factors = Array.from({ length: size }, (_, mask) => lengthSquares.reduce((product, item, index) =>
    mask & (1 << index) ? product * item : product, 1n));
  const lengths = factors.map(scaledRoot);
  const integer = (n: bigint): RadicalValue => Array.from({ length: size }, (_, i) => i ? 0n : n);
  const length = (index: number): RadicalValue => Array.from({ length: size }, (_, i) => i === (1 << index) ? 1n : 0n);
  const plus = (a: RadicalValue, b: RadicalValue): RadicalValue => a.map((item, i) => item + b[i]);
  const minus = (a: RadicalValue, b: RadicalValue): RadicalValue => a.map((item, i) => item - b[i]);
  const scale = (a: RadicalValue, n: bigint): RadicalValue => a.map(item => item * n);

  function product(a: RadicalValue, b: RadicalValue): RadicalValue {
    const result = Array<bigint>(a.length).fill(0n);
    for (let i = 0; i < a.length; i++) {
      if (!a[i]) continue;
      for (let j = 0; j < b.length; j++) {
        if (b[j]) result[i ^ j] += a[i] * b[j] * factors[i & j];
      }
    }
    return result;
  }

  function signOf(value: RadicalValue): number {
    if (value.length === 1) return sign(value[0]);
    const half = value.length / 2;
    const a = value.slice(0, half);
    const b = value.slice(half);
    const sa = signOf(a);
    const sb = signOf(b);
    if (!sa || !sb || sa === sb) return sa || sb;
    const difference = minus(product(a, a), scale(product(b, b), factors[half]));
    return sa * signOf(difference);
  }

  function signWithRoot(a: RadicalValue, b: RadicalValue, radicand: RadicalValue): number {
    const sa = signOf(a);
    const sb = signOf(b);
    if (!sa || !sb || sa === sb) return sa || sb;
    return sa * signOf(minus(product(a, a), product(product(b, b), radicand)));
  }

  function bounds(value: RadicalValue): Interval {
    if (!signOf(value)) return exact(0n);
    return value.reduce((total, coefficient, i) =>
      coefficient ? add(total, multiply(lengths[i], coefficient)) : total, scaled(0n));
  }

  return { integer, length, plus, minus, scale, product, signOf, signWithRoot, bounds };
}
