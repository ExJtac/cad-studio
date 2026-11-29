import { planSplineEdit, rebuildSplineFit, replaceSplineFrame } from "./spline-edit.ts";
import { createControlSpline } from "./spline.ts";
import { splineForm, splineNumbers, splineParameterization, splineTangent } from "./spline-input.ts";
import { normalizePolylineWidth } from "./polyline-width.ts";
import type { RadialExtensionStyle, RadialSource } from "./radial-source.ts";
import { arcLengthDimensionFromSource, joggedRadiusDimensionFromLocal, ordinateDimensionFromLocal, type AngularSource } from "./dimensions.ts";
import { fullTurn, normalizeEllipseParameter } from "./ellipse.ts";
import { normalizeAngle } from "./angles.ts";
import { resolvePoint, scalar } from "./command-input.ts";
import { direction } from "./geometry.ts";
import type { Entity, InsertShape, Point, Shape } from "./cad.ts";
import { TEXT_LIMIT } from "./typography.ts";

const displayPoint = (point: Point) => `${point.x}, ${point.y}`;

export function createGeometryEditor(item: Entity, locked: boolean, submit: (readGeometry: () => Shape | InsertShape) => void): HTMLFormElement {
  const form = document.createElement("form");
  form.className = "geometry-editor";
  form.dataset.testid = "geometry-editor";
  const fields = document.createElement("fieldset");
  fields.disabled = locked;
  form.append(fields);

  const addField = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    id: string, name: string, control: T, value: string,
  ) => {
    const row = document.createElement("div");
    const label = document.createElement("label");
    label.textContent = name;
    control.id = label.htmlFor = `edit-${id}`;
    control.dataset.testid = control.id;
    control.value = value;
    row.append(label, control);
    fields.append(row);
    return control;
  };

  const input = (id: string, label: string, value: string) => {
    const control = document.createElement("input");
    control.spellcheck = false;
    return addField(id, label, control, value);
  };
  const point = (id: string, label: string, value: Point) => {
    const control = input(id, label, displayPoint(value));
    control.title = "Enter X,Y or distance<angle. Prefix @ to offset this point.";
    return () => resolvePoint(control.value, value);
  };
  const number = (id: string, label: string, value: number) => {
    const control = input(id, label, String(value));
    control.inputMode = "decimal";
    return () => scalar(control.value.trim());
  };

  function radialSourceFields(source: RadialSource): () => RadialSource {
    if (source.kind === "polyline-arc") {
      const start = point("start","Source start",source.start);
      const end = point("end","Source end",source.end);
      const bulge = number("bulge","Source signed bulge",source.bulge);
      return () => ({kind:"polyline-arc",start:start(),end:end(),bulge:bulge()});
    }
    const center = point("center","Source center",source.center);
    const radius = number("radius","Source radius",source.radius);
    if (source.kind === "circle") return () => ({kind:"circle",center:center(),radius:radius()});
    const angle = number("start-angle","Source start angle (°)",source.startAngle);
    const sweep = number("signed-sweep","Source signed sweep (°)",source.signedSweepAngle);
    return () => ({kind:"arc",center:center(),radius:radius(),startAngle:normalizeAngle(angle()),signedSweepAngle:sweep()});
  }

  function radialExtensionFields(source: RadialSource, extension: RadialExtensionStyle): () => RadialExtensionStyle {
    if (source.kind === "circle") return () => extension;
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    addField("extension-enabled","Extend source arc",enabled,"");
    enabled.checked = extension.enabled;
    const gap = number("extension-gap","Arc extension gap",extension.gap);
    return () => ({enabled:enabled.checked,gap:gap()});
  }

  const orientation = (value: 1 | -1, id = "handedness", label = "Orientation") => {
    const select = document.createElement("select");
    select.append(new Option("Normal", "1"), new Option("Reflected", "-1"));
    addField(id,label,select,String(value));
    return (): 1 | -1 => select.value === "-1" ? -1 : 1;
  };

  let readGeometry: () => Shape | InsertShape;
  switch (item.kind) {
    case "insert": {
      const position = point("position", "Insertion point", item.position);
      const rotation = number("rotation", "Rotation", item.rotation);
      const scale = number("scale", "Uniform scale", item.scale);
      const handedness = orientation(item.handedness);
      readGeometry = () => ({ kind: "insert", blockId: item.blockId, position: position(), rotation: normalizeAngle(rotation()), scale: scale(), handedness: handedness() });
      break;
    }
    case "line": {
      const start = point("start", "Start", item.start);
      const end = point("end", "End", item.end);
      readGeometry = () => ({ kind: "line", start: start(), end: end() });
      break;
    }
    case "polyline": {
      const textarea = document.createElement("textarea");
      textarea.rows = 4;
      textarea.spellcheck = false;
      textarea.title = "One vertex per line. Use X,Y | bulge | startWidth endWidth for outgoing widths. Bulge and widths default to zero.";
      const initialVertices = item.vertices.map(({ point, bulge, width }) =>
        displayPoint(point) + (width ? ` | ${bulge} | ${width.start} ${width.end}` : bulge ? ` | ${bulge}` : ""));
      const vertices = addField("vertices", "Vertices, bulges and widths", textarea, initialVertices.join("\n"));
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      const closed = addField("closed", "Closed", checkbox, "");
      closed.checked = item.closed;
      readGeometry = () => {
        let previous = item.vertices[0].point;
        const rows = vertices.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        const edited = rows.map(row => {
          const parts = row.split("|");
          if (parts.length > 3) throw new Error("Enter each vertex as X,Y, X,Y | bulge, or X,Y | bulge | startWidth endWidth.");
          const point = resolvePoint(parts[0], previous);
          const bulge = parts.length >= 2 ? scalar(parts[1].trim()) : 0;
          const widths = parts[2]?.trim().split(/\s+/);
          if (widths && widths.length !== 2) throw new Error("Enter both start and end widths separated by a space.");
          const width = widths ? normalizePolylineWidth(scalar(widths[0]), scalar(widths[1])) : undefined;
          previous = point;
          return { point, bulge, ...(width ? { width } : {}) };
        });
        return { kind: "polyline", vertices: edited, closed: closed.checked };
      };
      break;
    }
    case "spline": {
      const formControl = document.createElement("select");
      formControl.append(new Option("Open", "open"), new Option("Periodic", "periodic"), new Option("Closed, nonperiodic", "closed"));
      const form = addField("spline-form", "Spline form", formControl, item.form);
      const pointsControl = document.createElement("textarea");
      pointsControl.rows = 5;
      pointsControl.title = "One point per line. Enter X,Y or @dx,dy.";
      const originalPoints = item.fit?.points ?? item.controlPoints;
      const points = addField("spline-points", item.fit ? "Fit points" : "Control vertices",
        pointsControl, originalPoints.map(displayPoint).join("\n"));
      const readPoints = () => {
        let previous = originalPoints[0];
        return points.value.trim().split(/\r?\n/).filter(row => row.trim()).map(row => previous = resolvePoint(row, previous));
      };
      if (item.fit) {
        const methodControl = document.createElement("select");
        methodControl.append(new Option("Chord length", "chord"), new Option("Centripetal", "centripetal"), new Option("Uniform", "uniform"));
        const method = addField("spline-parameterization", "Fit parameters", methodControl, item.fit.parameterization);
        const tolerance = number("spline-tolerance", "Fit tolerance", item.fit.tolerance);
        const start = input("spline-start-tangent", "Start tangent vector", item.fit.startTangent ? displayPoint(item.fit.startTangent) : "");
        const end = input("spline-end-tangent", "End tangent vector", item.fit.endTangent ? displayPoint(item.fit.endTangent) : "");
        const seam = input("spline-seam-tangent", "Closure tangent vector", item.fit.seamTangent ? displayPoint(item.fit.seamTangent) : "");
        const syncTangents = () => {
          start.disabled = end.disabled = form.value === "periodic";
          seam.disabled = form.value === "open";
        };
        form.addEventListener("change", syncTangents);
        syncTangents();
        readGeometry = () => {
          const prior = item.fit!;
          const nextForm = splineForm(form.value);
          const nextPoints = readPoints();
          const parameterization = splineParameterization(method.value);
          const nextTolerance = tolerance();
          const vector = (field: HTMLInputElement, old: Point | undefined) =>
            field.value === (old ? displayPoint(old) : "") ? old : splineTangent(field.value);
          const startTangent = vector(start, prior.startTangent);
          const endTangent = vector(end, prior.endTangent);
          const seamTangent = vector(seam, prior.seamTangent);
          const same = JSON.stringify(nextPoints) === JSON.stringify(prior.points) &&
            parameterization === prior.parameterization && nextTolerance === prior.tolerance &&
            startTangent === prior.startTangent && endTangent === prior.endTangent && seamTangent === prior.seamTangent;
          if (nextForm === item.form && same) return item;
          if (nextForm !== item.form) {
            if (!same) throw new Error("Apply the fit point and tangent edits separately from changing the spline form.");
            if (nextForm === "open") return planSplineEdit(item, { kind: "open-fit" }).spline;
            if (item.form === "open") return planSplineEdit(item, { kind: "close-fit", form: nextForm }).spline;
          }
          if (prior.kinks?.length && nextPoints.length !== prior.points.length) {
            throw new Error("Use Edit Spline to add or delete fit points so kink markers stay attached to their sites.");
          }
          return rebuildSplineFit(item, {
            points: nextPoints, parameterization, tolerance: nextTolerance, kinks: prior.kinks,
            ...(nextForm !== "periodic" ? { startTangent, endTangent } : {}),
            ...(nextForm !== "open" ? { seamTangent } : {}),
          }, nextForm).spline;
        };
      } else {
        const degree = number("spline-degree", "Degree", item.degree);
        const knots = input("spline-knots", "Knots", item.knots.join(" "));
        const weights = input("spline-weights", "Weights", item.weights.join(" "));
        const cut = input("spline-open-end", "Retained end parameter (optional)", "");
        const showCut = () => { cut.parentElement!.hidden = form.value !== "open" || item.form === "open"; };
        form.addEventListener("change", showCut);
        showCut();
        readGeometry = () => {
          const nextForm = splineForm(form.value);
          const nextPoints = readPoints();
          const nextDegree = degree();
          const nextKnots = splineNumbers(knots.value);
          const nextWeights = splineNumbers(weights.value);
          const sameFrame = nextDegree === item.degree && JSON.stringify([nextPoints, nextKnots, nextWeights]) ===
            JSON.stringify([item.controlPoints, item.knots, item.weights]);
          if (nextForm !== item.form) {
            if (!sameFrame) throw new Error("Apply control point, degree, knot and weight edits separately from changing the spline form.");
            return planSplineEdit(item, nextForm === "open" ? { kind: "open-control", ...(cut.value.trim() ? { end: scalar(cut.value) } : {}) } : {
              kind: "close-control", form: nextForm,
            }).spline;
          }
          if (sameFrame) return item;
          const next = createControlSpline(nextPoints, nextDegree, {
            form: nextForm, knots: nextKnots, weights: nextWeights,
          });
          return replaceSplineFrame(item, next);
        };
      }
      break;
    }
    case "ellipse": {
      const center = point("center", "Center", item.center);
      const majorAxis = point("major-axis", "Relative major axis", item.majorAxis);
      const ratio = number("ratio", "Minor / major ratio", item.ratio);
      const currentStart = item.startParameter * (180 / Math.PI);
      const currentSweep = item.sweepParameter * (180 / Math.PI);
      const start = number("start-parameter", "Start parameter (°)", currentStart);
      const sweep = number("sweep-parameter", "Parameter sweep (° CCW)", currentSweep);
      readGeometry = () => {
        const startDegrees = start();
        const sweepDegrees = sweep();
        const sweepParameter = sweepDegrees === currentSweep ? item.sweepParameter :
          sweepDegrees === 360 ? fullTurn : sweepDegrees * (Math.PI / 180);
        const startParameter = sweepParameter === fullTurn ? 0 : startDegrees === currentStart ? item.startParameter :
          normalizeEllipseParameter(startDegrees * (Math.PI / 180));
        return { kind: "ellipse", center: center(), majorAxis: majorAxis(), ratio: ratio(), startParameter, sweepParameter };
      };
      break;
    }
    case "circle": {
      const center = point("center", "Center", item.center);
      const radius = number("radius", "Radius", item.radius);
      readGeometry = () => ({ kind: "circle", center: center(), radius: radius() });
      break;
    }
    case "arc": {
      const center = point("center", "Center", item.center);
      const radius = number("radius", "Radius", item.radius);
      const startAngle = number("start-angle", "Start angle (°)", item.startAngle);
      const sweepAngle = number("sweep-angle", "Sweep (° CCW)", item.sweepAngle);
      readGeometry = () => ({ kind: "arc", center: center(), radius: radius(), startAngle: normalizeAngle(startAngle()), sweepAngle: sweepAngle() });
      break;
    }
    case "text": {
      const position = point("position", "Baseline", item.position);
      const height = number("height", "Cap height", item.height);
      const rotation = number("rotation", "Rotation (°)", item.rotation);
      const handedness = orientation(item.handedness);
      const text = input("text-content", "Text content", item.text);
      text.maxLength = TEXT_LIMIT;
      readGeometry = () => ({
        kind: "text", position: position(), height: height(), rotation: normalizeAngle(rotation()),
        text: text.value, fontId: item.fontId, handedness: handedness(),
      });
      break;
    }
    case "dimension": {
      if (item.mode === "ordinate") {
        const origin = point("datum-origin","Datum origin (world X,Y)",item.datum.origin);
        const rotation = number("datum-rotation","Datum X heading (°)",item.datum.rotation);
        const orientation = document.createElement("select");
        orientation.append(new Option("Normal","1"),new Option("Reflected","-1"));
        const handedness = addField("datum-handedness","Datum orientation",orientation,String(item.datum.handedness));
        const axes = document.createElement("select");
        axes.append(new Option("X","x"),new Option("Y","y"),new Option("Auto","auto"));
        const axis = addField("axis","Measured axis",axes,item.axis);
        const feature = point("local-feature","Feature (datum-local X,Y)",item.localFeature);
        const leader = point("local-leader","Leader endpoint (datum-local X,Y)",item.localLeader);
        const textHeight = number("text-height","Label cap height",item.textHeight);
        readGeometry = () => ordinateDimensionFromLocal(
          axis.value === "x" || axis.value === "y" ? axis.value : "auto",
          {origin:origin(),rotation:normalizeAngle(rotation()),handedness:handedness.value === "-1" ? -1 : 1},
          feature(),leader(),textHeight(),
        );
        break;
      }
      if (item.mode === "jogged-radius") {
        const {source} = item;
        const readSource = radialSourceFields(source);
        const aim = number("aim-angle","Dimension direction (°)",item.aimAngle);
        const distance = number("aim-distance","Label distance from true center",item.aimDistance);
        const override = point("local-override","Display origin (radial-local X,Y)",item.localOverride);
        const jogPick = point("local-jog","Jog pick (radial-local X,Y)",item.localJog);
        const jogAngle = number("jog-angle","Jog angle (°)",item.jogAngle);
        const jogSide = orientation(item.jogSide,"jog-side","Collinear jog orientation");
        const textHeight = number("text-height","Label cap height",item.textHeight);
        const readExtension = radialExtensionFields(source,item.extension);
        readGeometry = () => joggedRadiusDimensionFromLocal(readSource(),normalizeAngle(aim()),distance(),override(),jogPick(),
          textHeight(),jogAngle(),readExtension(),jogSide());
        break;
      }
      if ("source" in item) {
        const {source} = item;
        let readSource: () => RadialSource | AngularSource;
        if (source.kind === "points") {
          const vertex = point("vertex","Vertex",source.vertex);
          const first = point("first","First ray point",source.first);
          const second = point("second","Second ray point",source.second);
          readSource = () => ({kind:"points",vertex:vertex(),first:first(),second:second()});
        } else if (source.kind === "circle-angle") {
          const center = point("center","Circle center",source.center);
          const radius = number("radius","Circle radius",source.radius);
          const firstAngle = number("first-angle","First rim angle (°)",source.firstAngle);
          const second = point("second","Second endpoint",source.second);
          readSource = () => ({kind:"circle-angle",center:center(),radius:radius(),firstAngle:normalizeAngle(firstAngle()),second:second()});
        } else if (source.kind === "line-pair") {
          const firstStart = point("first-start","First segment start",source.first.start);
          const firstEnd = point("first-end","First segment end",source.first.end);
          const secondStart = point("second-start","Second segment start",source.second.start);
          const secondEnd = point("second-end","Second segment end",source.second.end);
          readSource = () => ({kind:"line-pair",first:{start:firstStart(),end:firstEnd()},second:{start:secondStart(),end:secondEnd()}});
        } else readSource = radialSourceFields(source);
        const placement = point("placement","Placement",item.placement);
        const textHeight = number("text-height","Label cap height",item.textHeight);
        const facts = () => ({kind:"dimension" as const,placement:placement(),textHeight:textHeight(),fontId:item.fontId});
        if (item.mode === "arc-length") {
          const start = number("span-start","Source span start (0–1)",item.span.start);
          const end = number("span-end","Source span end (0–1)",item.span.end);
          const choices = document.createElement("select");
          choices.append(new Option("Before","before"),new Option("Above","above"),new Option("None","none"));
          const symbol = addField("arc-length-symbol","Arc symbol",choices,item.symbol);
          readGeometry = () => {
            const source = readSource();
            if (source.kind !== "arc" && source.kind !== "polyline-arc") throw new Error("Pick a finite curved source.");
            const position = symbol.value === "above" || symbol.value === "none" ? symbol.value : "before";
            return arcLengthDimensionFromSource(source,placement(),textHeight(),{start:start(),end:end()},position);
          };
          break;
        }
        if (item.mode === "angular") {
          readGeometry = () => {
            const source = readSource();
            if (source.kind === "circle") throw new Error("Angular dimensions require three points or a curved arc.");
            return {...facts(),mode:"angular",source};
          };
          break;
        }
        const readExtension = radialExtensionFields(item.source,item.extension);
        const select = document.createElement("select");
        select.append(new Option("Radius","radius"),new Option("Diameter","diameter"));
        const mode = addField("mode","Mode",select,item.mode);
        readGeometry = () => {
          const source = readSource();
          if (source.kind !== "circle" && source.kind !== "arc" && source.kind !== "polyline-arc") {
            throw new Error("Radial dimensions require a curved source.");
          }
          return {...facts(),mode:mode.value === "diameter" ? "diameter" : "radius",source,extension:readExtension()};
        };
        break;
      }
      const select = document.createElement("select");
      select.append(new Option("Aligned", "aligned"), new Option("Linear", "linear"));
      const mode = addField("mode", "Mode", select, item.mode);
      const start = point("start", "First origin", item.start);
      const end = point("end", "Second origin", item.end);
      const placement = point("placement", "Placement", item.placement);
      const textHeight = number("text-height", "Label cap height", item.textHeight);
      const angleInput = input("angle", "Linear axis (°)", String(item.mode === "linear" ? item.angle : direction(item.start, item.end) % 180));
      const syncAngle = () => {
        const aligned = mode.value === "aligned";
        angleInput.disabled = aligned;
        angleInput.parentElement!.hidden = aligned;
      };
      mode.addEventListener("change", syncAngle);
      syncAngle();
      readGeometry = () => {
        const facts = {
          kind: "dimension" as const, start: start(), end: end(), placement: placement(),
          textHeight: textHeight(), fontId: item.fontId,
        };
        return mode.value === "aligned" ? { ...facts, mode: "aligned" }
          : { ...facts, mode: "linear", angle: normalizeAngle(scalar(angleInput.value.trim())) % 180 };
      };
      break;
    }
  }
  const button = document.createElement("button");
  button.type = "submit";
  button.textContent = "Apply";
  button.dataset.testid = "apply-geometry-edit";
  fields.append(button);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!locked) submit(readGeometry);
  });
  return form;
}
