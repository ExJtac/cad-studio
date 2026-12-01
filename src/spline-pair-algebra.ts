import { GeometryDomainError } from "./analytic.ts";
import { compareFraction, integerGcd, integerPolynomialGcd, powerToBernstein, primitiveIntegerPolynomial,
  type Fraction } from "./bernstein.ts";
import { refineConicContact, type ConicContactCell } from "./ellipse-contacts.ts";

/** Integer power coefficients in ascending order. Outer fiber coefficients are powers of v. */
export type IntegerPolynomial = readonly bigint[];
export type FiberPolynomial = readonly IntegerPolynomial[];

export class SplinePairBudget {
  #remaining = 12_000_000;
  #deadline = performance.now() + 6000;
  readonly polynomialWork = (a: IntegerPolynomial, b: IntegerPolynomial) => {
    this.charge(a.length * b.length);
    this.coefficients(a);
    this.coefficients(b);
  };

  charge(amount: number) {
    this.#remaining -= amount;
    if (this.#remaining < 0 || performance.now() > this.#deadline) this.exhausted();
  }

  coefficients(polynomial: IntegerPolynomial) {
    for (const value of polynomial) {
      // Bound actual retained coefficient storage as well as arithmetic work.
      if (magnitude(value).toString(16).length > 65536) this.exhausted();
    }
  }

  exhausted(): never {
    throw new GeometryDomainError(
      "The spline-pair intersections exceeded the exact computation budget. Use fewer boundaries or shorter spline intervals.",
    );
  }
}

const magnitude = (value: bigint) => value < 0n ? -value : value;
const sign = (value: bigint) => value < 0n ? -1 : value > 0n ? 1 : 0;

export function trimPower(values: bigint[]): bigint[] {
  while (values.at(-1) === 0n) values.pop();
  return values;
}

export function addPower(a: IntegerPolynomial, b: IntegerPolynomial, factor = 1n): IntegerPolynomial {
  return trimPower(Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
    (a[i] ?? 0n) + factor * (b[i] ?? 0n)));
}

function multiply(a: IntegerPolynomial, b: IntegerPolynomial, budget: SplinePairBudget): IntegerPolynomial {
  if (!a.length || !b.length) return [];
  budget.charge(a.length * b.length);
  const result = Array<bigint>(a.length + b.length - 1).fill(0n);
  for (const [i, x] of a.entries()) if (x) {
    for (const [j, y] of b.entries()) if (y) result[i + j] += x * y;
  }
  budget.coefficients(result);
  return result;
}

function quotient(a: IntegerPolynomial, b: IntegerPolynomial, budget: SplinePairBudget): IntegerPolynomial {
  if (b.length === 1) return a.map(value => value / b[0]);
  const remainder = [...a];
  const result = Array<bigint>(Math.max(0, a.length - b.length + 1)).fill(0n);
  for (let shift = result.length - 1; shift >= 0; shift--) {
    budget.charge(b.length);
    const head = remainder[shift + b.length - 1];
    const leading = b.at(-1)!;
    if (head % leading !== 0n) throw new Error("The spline intersection polynomial division was not exact.");
    const factor = head / leading;
    result[shift] = factor;
    for (const [index, value] of b.entries()) remainder[index + shift] -= factor * value;
  }
  if (remainder.some(value => value !== 0n)) throw new Error("The spline intersection polynomial division left a remainder.");
  return trimPower(result);
}

function trimFiber(values: IntegerPolynomial[]): IntegerPolynomial[] {
  while (values.at(-1)?.length === 0) values.pop();
  return values;
}

function primitiveFiber(values: readonly IntegerPolynomial[]): FiberPolynomial {
  const divisor = values.flat().reduce((gcd, value) => gcd === 1n ? gcd : integerGcd(gcd, value), 0n);
  return divisor > 1n ? values.map(row => row.map(value => value / divisor)) : values;
}

function fiberDerivative(fiber: FiberPolynomial): FiberPolynomial {
  return fiber.slice(1).map((row, i) => row.map(value => value * BigInt(i + 1)));
}

function fiberValue(fiber: FiberPolynomial, station: Fraction, budget: SplinePairBudget): IntegerPolynomial {
  let result: IntegerPolynomial = [];
  let d = 1n;
  for (let i = fiber.length - 1; i >= 0; i--) {
    budget.charge(Math.max(result.length, fiber[i].length));
    result = addPower(result.map(value => value * station.n), fiber[i], d);
    d *= station.d;
  }
  return result;
}

function powerValue(polynomial: IntegerPolynomial, station: Fraction): bigint {
  let result = 0n;
  let d = 1n;
  for (let i = polynomial.length - 1; i >= 0; i--) {
    result = result * station.n + polynomial[i] * d;
    d *= station.d;
  }
  return result;
}

function record(events: IntegerPolynomial[], polynomial: IntegerPolynomial) {
  if (polynomial.length > 1) events.push(primitiveIntegerPolynomial(polynomial));
}

function normalizeGeneric(values: FiberPolynomial, events: IntegerPolynomial[], budget: SplinePairBudget): FiberPolynomial {
  const plain = primitiveFiber(values);
  let content: IntegerPolynomial = [];
  for (const coefficient of plain) if (coefficient.length) {
    budget.charge(Math.max(content.length, coefficient.length));
    content = integerPolynomialGcd(content, coefficient, budget.polynomialWork);
    if (content.length === 1) return plain;
  }
  if (content.length <= 1) return plain;
  // Cancelling a common u-factor changes specialization at its zeros.
  // Retain those parameters as explicit exceptional fibers.
  record(events, content);
  return primitiveFiber(plain.map(coefficient => quotient(coefficient, content, budget)));
}

function subtractMultiple(
  first: FiberPolynomial, second: FiberPolynomial, direction: bigint, budget: SplinePairBudget,
): FiberPolynomial {
  const shift = first.length - second.length;
  const leading = second.at(-1)!;
  const last = first.at(-1)!;
  return trimFiber(first.map((row, index) => addPower(multiply(row, leading, budget),
    multiply(second[index - shift] ?? [], last, budget), -1n).map(value => direction * value)));
}

function genericRemainder(
  first: FiberPolynomial, second: FiberPolynomial, events: IntegerPolynomial[], budget: SplinePairBudget,
): FiberPolynomial {
  let remainder = first;
  while (remainder.length >= second.length) {
    remainder = normalizeGeneric(subtractMultiple(remainder, second, 1n, budget), events, budget);
  }
  return remainder;
}

function genericGcd(
  first: FiberPolynomial, second: FiberPolynomial, events: IntegerPolynomial[], budget: SplinePairBudget,
): FiberPolynomial {
  let a = normalizeGeneric(first, events, budget);
  let b = normalizeGeneric(second, events, budget);
  while (b.length) {
    record(events, b.at(-1)!);
    [a, b] = [b, genericRemainder(a, b, events, budget)];
  }
  if (a.length) record(events, a.at(-1)!);
  return a;
}

/** Projection polynomial contains every exceptional fiber and every event
 * where the finite real-root count of a generic common component can change.
 * Extraneous roots are expected and are checked against both original equations.
 */
export function projectPair(
  first: FiberPolynomial, second: FiberPolynomial, budget: SplinePairBudget, positiveWeight?: IntegerPolynomial,
): { events: readonly IntegerPolynomial[]; common: boolean } {
  const events: IntegerPolynomial[] = [];
  if (first.length) record(events, first.at(-1)!);
  if (second.length) record(events, second.at(-1)!);
  const common = genericGcd(first, second, events, budget);
  if (common.length > 1) {
    let a = common;
    let b = fiberDerivative(common);
    while (a.length) {
      record(events, a.at(-1)!);
      record(events, a[0]);
      record(events, fiberValue(a, { n: 1n, d: 1n }, budget));
      if (!b.length) break;
      [a, b] = [b, genericRemainder(a, b, events, budget)];
    }
  }
  const distinct: IntegerPolynomial[] = [];
  const accounted: IntegerPolynomial[] = positiveWeight && positiveWeight.length > 1 ? [positiveWeight] : [];
  events.sort((a, b) => a.length - b.length);
  for (const event of events) {
    let remaining = event.at(-1)! < 0n ? event.map(value => -value) : event;
    for (const known of accounted) {
      while (remaining.length > 1) {
        budget.charge(known.length * remaining.length);
        const gcd = integerPolynomialGcd(remaining, known, budget.polynomialWork);
        if (gcd.length <= 1) break;
        remaining = primitiveIntegerPolynomial(quotient(remaining, gcd, budget));
      }
    }
    if (remaining.length <= 1) continue;
    distinct.push(remaining);
    accounted.push(remaining);
  }
  return { events: distinct, common: common.length > 1 };
}

function intervalMultiply(a: readonly [Fraction, Fraction], b: readonly [Fraction, Fraction]): readonly [Fraction, Fraction] {
  const products = a.flatMap(x => b.map(y => ({ n: x.n * y.n, d: x.d * y.d })));
  return [
    products.reduce((x, y) => compareFraction(x, y) <= 0n ? x : y),
    products.reduce((x, y) => compareFraction(x, y) >= 0n ? x : y),
  ];
}

function enclosePower(polynomial: IntegerPolynomial, bounds: readonly [Fraction, Fraction]): readonly [Fraction, Fraction] {
  const zero = { n: 0n, d: 1n };
  let result: readonly [Fraction, Fraction] = [zero, zero];
  for (let i = polynomial.length - 1; i >= 0; i--) {
    const [lo, hi] = intervalMultiply(result, bounds);
    result = [{ n: lo.n + polynomial[i] * lo.d, d: lo.d }, { n: hi.n + polynomial[i] * hi.d, d: hi.d }];
  }
  return result;
}

function powerSignAtSide(polynomial: IntegerPolynomial, station: Fraction, side: -1 | 1): number {
  let derivative = polynomial;
  let orientation = 1;
  while (derivative.length) {
    const value = sign(powerValue(derivative, station));
    if (value) return orientation * value;
    derivative = derivative.slice(1).map((value, i) => value * BigInt(i + 1));
    orientation *= side;
  }
  return 0;
}

function vanishesAtRoot(
  polynomial: IntegerPolynomial, cell: ConicContactCell, annihilator: IntegerPolynomial, budget: SplinePairBudget,
): boolean {
  budget.charge(polynomial.length * annihilator.length);
  const gcd = integerPolynomialGcd(polynomial, annihilator, budget.polynomialWork);
  if (gcd.length < 2) return false;
  const [a, b] = cell.bounds;
  // An isolated open root of the squarefree annihilator is the only
  // possible root of its divisor in this bracket.
  return powerSignAtSide(gcd, a, 1) * powerSignAtSide(gcd, b, -1) < 0;
}

class FiberAtRoot {
  readonly annihilator: IntegerPolynomial;
  readonly budget: SplinePairBudget;
  cell: ConicContactCell;

  constructor(cell: ConicContactCell, annihilator: IntegerPolynomial, budget: SplinePairBudget) {
    this.cell = cell;
    this.annihilator = annihilator;
    this.budget = budget;
  }

  sign(polynomial: IntegerPolynomial): number {
    if (!polynomial.length) return 0;
    if (polynomial.length === 1) return sign(polynomial[0]);
    let tested = false;
    for (;;) {
      const [a, b] = this.cell.bounds;
      if (compareFraction(a, b) === 0n) return sign(powerValue(polynomial, a));
      const [lo, hi] = enclosePower(polynomial, [a, b]);
      if (lo.n > 0n) return 1;
      if (hi.n < 0n) return -1;
      if (!tested && vanishesAtRoot(polynomial, this.cell, this.annihilator, this.budget)) return 0;
      tested = true;
      this.budget.charge(polynomial.length);
      this.cell = refineConicContact(this.cell);
    }
  }

  // Simultaneously reduce every coefficient modulo an annihilator of the
  // selected root. Each step multiplies the entire fiber by the same
  // positive integer, so its real signs survive even for reducible moduli.
  reduce(values: FiberPolynomial): FiberPolynomial {
    let reduced = primitiveFiber(values);
    const divisor = this.annihilator;
    while (Math.max(0, ...reduced.map(row => row.length)) >= divisor.length) {
      const length = Math.max(...reduced.map(row => row.length));
      const head = length - 1;
      const shift = length - divisor.length;
      const leading = divisor.at(-1)!;
      this.budget.charge(length * reduced.length);
      reduced = primitiveFiber(reduced.map(row => trimPower(Array.from({ length }, (_, i) =>
        (row[i] ?? 0n) * magnitude(leading) - (row[head] ?? 0n) * BigInt(sign(leading)) * (divisor[i - shift] ?? 0n)))));
    }
    const result = [...reduced];
    while (result.length && this.sign(result.at(-1)!) === 0) result.pop();
    return result;
  }

  remainder(first: FiberPolynomial, second: FiberPolynomial): FiberPolynomial {
    let remainder = first;
    const orientation = BigInt(this.sign(second.at(-1)!));
    while (remainder.length >= second.length) {
      remainder = this.reduce(subtractMultiple(remainder, second, orientation, this.budget));
    }
    return remainder;
  }
}

function signAtSide(
  field: FiberAtRoot, equation: FiberPolynomial, station: Fraction, side: -1 | 1,
): number {
  let derivative = equation;
  let orientation = 1;
  while (derivative.length) {
    const value = field.sign(fiberValue(derivative, station, field.budget));
    if (value) return orientation * value;
    derivative = fiberDerivative(derivative);
    orientation *= side;
  }
  return 0;
}

function variations(signs: readonly number[]): number {
  let changes = 0;
  let prior = 0;
  for (const next of signs) if (next) {
    if (prior && prior !== next) changes++;
    prior = next;
  }
  return changes;
}

export type PairedFiber = Readonly<{
  target: ConicContactCell;
  boundary: readonly Readonly<{ kind: "root" | "constant"; bounds: readonly [Fraction, Fraction] }>[];
}>;

/** Return every finite real root of the specialized original equations. */
export function pairFiber(
  first: FiberPolynomial, second: FiberPolynomial, isolated: ConicContactCell,
  annihilator: IntegerPolynomial, budget: SplinePairBudget,
): PairedFiber {
  const field = new FiberAtRoot(isolated, annihilator, budget);
  let a = field.reduce(first);
  let b = field.reduce(second);
  while (b.length) [a, b] = [b, field.remainder(a, b)];
  const zero = { n: 0n, d: 1n };
  const one = { n: 1n, d: 1n };
  if (!a.length) return { target: field.cell, boundary: [{ kind: "constant", bounds: [zero, one] }] };
  if (a.length === 1) return { target: field.cell, boundary: [] };
  const sequence = [a];
  let current = field.reduce(fiberDerivative(a));
  while (current.length) {
    const previous = sequence.at(-1)!;
    sequence.push(current);
    current = field.remainder(previous, current).map(row => row.map(value => -value));
  }
  const count = (left: Fraction, right: Fraction) =>
    variations(sequence.map(row => signAtSide(field, row, left, 1))) -
    variations(sequence.map(row => signAtSide(field, row, right, -1)));
  const roots: (readonly [Fraction, Fraction])[] = [];
  if (field.sign(fiberValue(a, zero, budget)) === 0) roots.push([zero, zero]);
  const visit = (left: Fraction, right: Fraction, depth: number, known: number) => {
    if (!known) return;
    if (known === 1) {
      roots.push([left, right]);
      return;
    }
    if (depth >= 1152) budget.exhausted();
    budget.charge(sequence.length);
    const middle = { n: left.n * right.d + right.n * left.d, d: 2n * left.d * right.d };
    const divisor = integerGcd(middle.n, middle.d);
    middle.n /= divisor; middle.d /= divisor;
    const exact = field.sign(fiberValue(a, middle, budget)) === 0;
    const low = count(left, middle);
    visit(left, middle, depth + 1, low);
    if (exact) roots.push([middle, middle]);
    visit(middle, right, depth + 1, known - low - (exact ? 1 : 0));
  };
  visit(zero, one, 0, count(zero, one));
  if (field.sign(fiberValue(a, one, budget)) === 0) roots.push([one, one]);
  return { target: field.cell, boundary: roots.map(bounds => ({ kind: "root", bounds })) };
}

export function algebraicPatchEquation(power: IntegerPolynomial): readonly bigint[] {
  return powerToBernstein(power);
}
