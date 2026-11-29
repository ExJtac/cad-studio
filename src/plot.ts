import { svgSplinePath } from "./spline.ts";
import { ellipseLocalCubics, isFullEllipse } from "./ellipse.ts";
import { PDFDocument, rgb } from "pdf-lib";
import { bounds, unitMillimetres, type CadDocument, type Point } from "./cad.ts";
import { visibleProjectedEntities } from "./blocks.ts";
import { shapeOutline, svgArcPath, svgCurvePath, svgEllipsePath, svgWidthInkPath } from "./geometry.ts";
import { projectTextPaths } from "./typography.ts";

const splinePlotErrorMillimetres = 0.02;

function plot(document: CadDocument, denominator: number) {
  if (!Number.isFinite(denominator) || denominator <= 0) throw new Error("Scale denominator must be positive.");
  const entities = visibleProjectedEntities(document).flatMap(group => group.members.map(member => member.entity));
  const extent = bounds(entities);
  if (!extent) throw new Error("The drawing has no visible geometry to plot.");
  const scale = unitMillimetres[document.units] / denominator;
  const width = (extent.maxX - extent.minX) * scale + 20;
  const height = (extent.maxY - extent.minY) * scale + 20;
  if (!Number.isFinite(width) || !Number.isFinite(height) || scale <= 0) throw new Error("The plot exceeds the numeric range. Choose a smaller plot scale.");
  return {
    entities, width, height, scale,
    x: (x: number) => (x - extent.minX) * scale + 10,
    y: (y: number) => (y - extent.minY) * scale + 10,
  };
}

export function plotSvg(document: CadDocument, denominator: number): string {
  const { entities, width, height, scale, x, y } = plot(document, denominator);
  const position = (p: Point) => ({ x: x(p.x), y: height - y(p.y) });
  const shapes = entities.flatMap(shapeOutline).map(outline => {
    if (outline.kind === "spline") {
      const path = svgSplinePath(outline, position, splinePlotErrorMillimetres);
      if (!path) throw new Error("Spline projection exceeds the numeric range.");
      return `<path d="${path}"/>`;
    }
    if (outline.kind === "ellipse") {
      const path = svgEllipsePath(outline, position, scale);
      if (!path) throw new Error("Ellipse projection exceeds the numeric range.");
      return `<path d="${path}"/>`;
    }
    if (outline.kind === "circle") {
      const center = position(outline.center);
      return `<circle cx="${center.x}" cy="${center.y}" r="${outline.radius * scale}"/>`;
    }
    if (outline.kind === "arc") return `<path d="${svgArcPath(position(outline.start), position(outline.end), outline.radius * scale, outline.sweepAngle)}"/>`;
    if (outline.kind === "curve-path") {
      const path = svgCurvePath(outline, position, scale);
      if (!path) throw new Error("Polyline projection exceeds the numeric range.");
      return `<path d="${path}"/>`;
    }
    if (outline.kind === "width-ink") {
      const path = svgWidthInkPath(outline.patches, position);
      if (!path) throw new Error("Polyline width projection exceeds the numeric range.");
      return `<path d="${path}" fill="#000" fill-rule="nonzero" stroke="none"/>`;
    }
    if (outline.kind === "glyphs") {
      const path = projectTextPaths(outline.paths, position);
      if (!path) throw new Error("Text projection exceeds the numeric range.");
      return `<path d="${path}" fill="#000" stroke="none"/>`;
    }
    const points = outline.points.map(position).map(p => `${p.x},${p.y}`).join(" ");
    if (outline.filled) return `<polygon points="${points}" fill="#000" stroke="none"/>`;
    return outline.closed ? `<polygon points="${points}"/>` : `<polyline points="${points}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">
<g fill="none" stroke="#000" stroke-width="0.25" stroke-linejoin="round" stroke-linecap="round">
${shapes.join("\n")}
</g>
</svg>\n`;
}

export async function plotPdf(document: CadDocument, denominator: number): Promise<Uint8Array> {
  const { entities, width, height, scale, x, y } = plot(document, denominator);
  const pointsPerMm = 72 / 25.4;
  const pageWidth = width * pointsPerMm;
  const pageHeight = height * pointsPerMm;
  if (pageWidth > 14400 || pageHeight > 14400) throw new Error("The PDF page exceeds 200 inches. Choose a smaller plot scale.");
  const pdf = await PDFDocument.create();
  pdf.setTitle(document.name);
  const page = pdf.addPage([pageWidth, pageHeight]);
  const position = (p: Point) => ({ x: x(p.x) * pointsPerMm, y: y(p.y) * pointsPerMm });
  const svgPosition = (p: Point) => ({ x: x(p.x) * pointsPerMm, y: -y(p.y) * pointsPerMm });
  const color = rgb(0, 0, 0);
  const thickness = 0.25 * pointsPerMm;
  for (const outline of entities.flatMap(shapeOutline)) {
    if (outline.kind === "spline") {
      const path = svgSplinePath(outline, svgPosition, splinePlotErrorMillimetres * pointsPerMm);
      if (!path) throw new Error("Spline projection exceeds the numeric range.");
      page.drawSvgPath(path, { x: 0, y: 0, borderWidth: thickness, borderColor: color });
    } else if (outline.kind === "ellipse") {
      // PDF has no ellipse path operator. Use tangent cubics from the exact
      // parameterization, avoiding SVG's endpoint-to-center reconstruction.
      const segments = ellipseLocalCubics(outline);
      const center = svgPosition(outline.center);
      const outputScale = scale * pointsPerMm;
      const mapPoint = (point: Point) => {
        const p = { x: center.x + point.x * outputScale, y: center.y - point.y * outputScale };
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error("Ellipse projection exceeds the numeric range.");
        return `${p.x} ${p.y}`;
      };
      const path = [`M ${mapPoint(segments[0].start)}`, ...segments.map(segment =>
        `C ${mapPoint(segment.first)} ${mapPoint(segment.second)} ${mapPoint(segment.end)}`)];
      if (isFullEllipse(outline)) path.push("Z");
      page.drawSvgPath(path.join(" "), { x: 0, y: 0, borderWidth: thickness, borderColor: color });
    } else if (outline.kind === "circle") {
      page.drawCircle({ ...position(outline.center), size: outline.radius * scale * pointsPerMm, borderWidth: thickness, borderColor: color });
    } else if (outline.kind === "arc") {
      const path = svgArcPath(svgPosition(outline.start), svgPosition(outline.end), outline.radius * scale * pointsPerMm, outline.sweepAngle);
      page.drawSvgPath(path, { x: 0, y: 0, borderWidth: thickness, borderColor: color });
    } else if (outline.kind === "curve-path") {
      const path = svgCurvePath(outline, svgPosition, scale * pointsPerMm);
      if (!path) throw new Error("Polyline projection exceeds the numeric range.");
      page.drawSvgPath(path, { x: 0, y: 0, borderWidth: thickness, borderColor: color });
    } else if (outline.kind === "width-ink") {
      const path = svgWidthInkPath(outline.patches, svgPosition);
      if (!path) throw new Error("Polyline width projection exceeds the numeric range.");
      page.drawSvgPath(path, { x: 0, y: 0, color });
    } else if (outline.kind === "glyphs") {
      const path = projectTextPaths(outline.paths, svgPosition);
      if (!path) throw new Error("Text projection exceeds the numeric range.");
      page.drawSvgPath(path, { x: 0, y: 0, color });
    } else if (outline.filled) {
      const [first, ...remaining] = outline.points.map(svgPosition);
      const rest = remaining.map(point => `L ${point.x} ${point.y}`).join(" ");
      page.drawSvgPath(`M ${first.x} ${first.y} ${rest} Z`, { x: 0, y: 0, color });
    } else {
      const { points } = outline;
      const segments = outline.closed ? points.length : points.length - 1;
      for (let i = 0; i < segments; i++) {
        page.drawLine({ start: position(points[i]), end: position(points[(i + 1) % points.length]), thickness, color });
      }
    }
  }
  return pdf.save();
}
