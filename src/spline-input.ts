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

export const splineCommandSyntax = "spline cv DEGREE [open|closed|periodic] P… [knots K…] [weights W…] | spline fit chord|centripetal|uniform [open|closed|periodic] P… [tolerance T] [start VECTOR] [end VECTOR] [seam VECTOR]";

export function splineFromCommand(tokens: ReturnType<typeof tokenizeCommand>): Spline {
  if (tokens.length < 4 || tokens.some(token => token.quoted)) throw new Error(`Use ${splineCommandSyntax}.`);
  const [method, setting, ...rest] = tokens.map(token => token.value);
  if (method !== "cv" && method !== "fit") throw new Error(`Use ${splineCommandSyntax}.`);
  const form = ["open", "closed", "periodic"].includes(rest[0]) ? splineForm(rest.shift()!) : "open";
  const available = method === "cv" ? new Set(["knots", "weights"]) : new Set(["tolerance", "start", "end", "seam"]);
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
    startTangent: splineTangent(single("start") ?? ""), endTangent: splineTangent(single("end") ?? ""), seamTangent: splineTangent(single("seam") ?? ""),
  }, form);
}

export const splineEditSyntax = "splinedit ID move N P | add N P [WEIGHT [KNOT]] | delete N [KNOT_INDEX] | weight N W | refine KNOT | elevate DEGREE | reverse | purge | cv-open [END] | cv-close [periodic|closed] | cv-periodic | cv-nonperiodic | fit-add N P | fit-move N P | fit-delete N | fit-kink N | fit-kink-at U | fit-open | fit-close [closed|periodic] | fit-convert [PARAMETERIZATION] | fit-parameterization METHOD | fit-tolerance T | fit-tangent start|end|seam VECTOR|default";

export function splineEditFromCommand(spline: Spline, tokens: ReturnType<typeof tokenizeCommand>): import("./spline-edit.ts").SplineEdit {
  if (!tokens.length || tokens.some(token => token.quoted)) throw new Error(`Use ${splineEditSyntax}.`);
  const [operation, ...args] = tokens.map(token => token.value);
  if ((operation === "fit-add" || operation === "fit-move") && args.length === 2) {
    const index = scalar(args[0]);
    const points = spline.fit?.points;
    const reference = points?.[index - 1] ?? (operation === "fit-add" && index === (points?.length ?? 0) + 1 ? points?.at(-1) : undefined);
    if (!reference) throw new Error("Choose a valid authored fit point number.");
    return { kind: operation === "fit-add" ? "add-fit" : "move-fit", index, point: resolvePoint(args[1], reference) };
  }
  if (operation === "fit-delete" && args.length === 1) return { kind: "delete-fit", index: scalar(args[0]) };
  if (operation === "fit-kink" && args.length === 1) return { kind: "kink-fit", index: scalar(args[0]) };
  if (operation === "fit-kink-at" && args.length === 1) return { kind: "kink-fit", parameter: scalar(args[0]) };
  if (operation === "cv-open" && args.length < 2) return { kind: "open-control", ...(args.length ? { end: scalar(args[0]) } : {}) };
  if (operation === "cv-close" && (!args.length || (args.length === 1 && (args[0] === "closed" || args[0] === "periodic")))) {
    return { kind: "close-control", form: args[0] as "closed" | "periodic" | undefined };
  }
  if (operation === "cv-periodic" && !args.length) return { kind: "periodic-control" };
  if (operation === "cv-nonperiodic" && !args.length) return { kind: "nonperiodic-control" };
  if (operation === "fit-open" && !args.length) return { kind: "open-fit" };
  if (operation === "fit-close" && (!args.length || (args.length === 1 && (args[0] === "closed" || args[0] === "periodic")))) {
    return { kind: "close-fit", form: args[0] as "closed" | "periodic" | undefined };
  }
  if (operation === "fit-convert" && args.length < 2) {
    return { kind: "convert-fit", parameterization: args.length ? splineParameterization(args[0]) : undefined };
  }
  if (operation === "fit-parameterization" && args.length === 1) {
    return { kind: "fit-options", parameterization: splineParameterization(args[0]) };
  }
  if (operation === "fit-tolerance" && args.length === 1) return { kind: "fit-options", tolerance: scalar(args[0]) };
  if (operation === "fit-tangent" && args.length === 2 && ["start", "end", "seam"].includes(args[0])) {
    return { kind: "fit-options", [`${args[0]}Tangent`]: args[1] === "default" ? null : resolvePoint(args[1]) };
  }
  if (!args.length && operation === "reverse") return { kind: "reverse" };
  if (!args.length && operation === "purge") return { kind: "purge-fit" };
  if (args.length === 1 && operation === "refine") return { kind: "insert-knot", parameter: scalar(args[0]) };
  if (args.length === 1 && operation === "elevate") return { kind: "elevate", degree: scalar(args[0]) };
  if (operation === "delete" && (args.length === 1 || args.length === 2)) {
    return { kind: "delete-control", index: scalar(args[0]), ...(args[1] === undefined ? {} : { knotIndex: scalar(args[1]) }) };
  }
  if (args.length === 2 && operation === "weight") return { kind: "weight", index: scalar(args[0]), weight: scalar(args[1]) };
  if ((operation === "move" && args.length === 2) || (operation === "add" && args.length >= 2 && args.length <= 4)) {
    const index = scalar(args[0]);
    const reference = spline.controlPoints[index - 1];
    if (!reference) throw new Error("Specify an existing control vertex number.");
    const point = resolvePoint(args[1], reference);
    return operation === "move" ? { kind: "move-control", index, point } : {
      kind: "add-control", after: index, point,
      ...(args[2] === undefined ? {} : { weight: scalar(args[2]) }),
      ...(args[3] === undefined ? {} : { knot: scalar(args[3]) }),
    };
  }
  throw new Error(`Use ${splineEditSyntax}.`);
}
