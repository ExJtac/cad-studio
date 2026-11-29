import { resolvePoint, resolvePoints, scalar, tokenizeCommand } from "./command-input.ts";
import { createControlSpline, type FitParameterization, type Spline, type SplineForm } from "./spline.ts";
import { createFitSpline } from "./spline-fit.ts";

export function splineForm(value: string): SplineForm {
  if (value === "open" || value === "closed" || value === "periodic") return value;
  throw new Error("Choose open, closed or periodic spline form.");
}

export function splineParameterization(value: string): FitParameterization {
  if (value === "chord" || value === "centripetal" || value === "uniform") return value;
  throw new Error("Choose chord, centripetal or uniform spline parameters.");
}

export function splineNumbers(value: string): readonly number[] | undefined {
  return value.trim() ? value.trim().split(/[\s,]+/).map(scalar) : undefined;
}

export function splineTangent(value: string) {
  return value.trim() ? resolvePoint(value.trim()) : undefined;
}

export const splineCommandSyntax = "spline cv DEGREE [open|closed|periodic] P… [knots K…] [weights W…] | spline fit chord|centripetal|uniform [open|closed|periodic] P… [tolerance T] [start VECTOR] [end VECTOR]";

export function splineFromCommand(tokens: ReturnType<typeof tokenizeCommand>): Spline {
  if (tokens.length < 4 || tokens.some(token => token.quoted)) throw new Error(`Use ${splineCommandSyntax}.`);
  const [method, setting, ...rest] = tokens.map(token => token.value);
  if (method !== "cv" && method !== "fit") throw new Error(`Use ${splineCommandSyntax}.`);
  const form = ["open", "closed", "periodic"].includes(rest[0]) ? splineForm(rest.shift()!) : "open";
  const available = method === "cv" ? new Set(["knots", "weights"]) : new Set(["tolerance", "start", "end"]);
  const positions: string[] = [];
  const options = new Map<string, string[]>();
  let values = positions;
  for (const token of rest) {
    if (available.has(token)) {
      if (options.has(token)) throw new Error(`Spline option "${token}" can be specified once.`);
      values = [];
      options.set(token, values);
    } else values.push(token);
  }
  const single = (key: string) => {
    const found = options.get(key);
    if (found && found.length !== 1) throw new Error(`Spline option "${key}" needs exactly one value.`);
    return found?.[0];
  };
  if ([...options.values()].some(list => !list.length)) throw new Error("Each spline option needs a value.");
  const points = resolvePoints(positions);
  if (method === "cv") {
    const degree = scalar(setting);
    if (degree > 10) throw new Error("Control-vertex spline creation supports degree 1 through 10.");
    return createControlSpline(points, degree, {
      form, knots: options.get("knots")?.map(scalar), weights: options.get("weights")?.map(scalar),
    });
  }
  return createFitSpline({
    points, parameterization: splineParameterization(setting), tolerance: scalar(single("tolerance") ?? "0"),
    startTangent: splineTangent(single("start") ?? ""), endTangent: splineTangent(single("end") ?? ""),
  }, form);
}
