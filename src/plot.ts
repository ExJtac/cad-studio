import { PDFDocument, rgb } from "pdf-lib";
import { bounds, rectangleVertices, unitMillimetres, visibleEntities, type CadDocument, type Entity, type Point } from "./cad.ts";

function plot(document: CadDocument, denominator: number) {
  if (!Number.isFinite(denominator) || denominator <= 0) throw new Error("Scale denominator must be positive.");
  const entities = visibleEntities(document);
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

function vertices(item: Exclude<Entity, { kind: "circle" }>): readonly Point[] {
  if (item.kind === "rectangle") return rectangleVertices(item.start, item.end);
  return item.kind === "line" ? [item.start, item.end] : item.points;
}

function closed(item: Entity) {
  return item.kind === "rectangle" || (item.kind === "polyline" && item.closed);
}

export function plotSvg(document: CadDocument, denominator: number): string {
  const { entities, width, height, scale, x, y } = plot(document, denominator);
  const shapes = entities.map(item => {
    if (item.kind === "circle") return `<circle cx="${x(item.center.x)}" cy="${height - y(item.center.y)}" r="${item.radius * scale}"/>`;
    const points = vertices(item).map(p => `${x(p.x)},${height - y(p.y)}`).join(" ");
    return closed(item) ? `<polygon points="${points}"/>` : `<polyline points="${points}"/>`;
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
  const color = rgb(0, 0, 0);
  const thickness = 0.25 * pointsPerMm;
  for (const item of entities) {
    if (item.kind === "circle") {
      page.drawCircle({ ...position(item.center), size: item.radius * scale * pointsPerMm, borderWidth: thickness, borderColor: color });
    } else {
      const points = vertices(item);
      const segments = closed(item) ? points.length : points.length - 1;
      for (let i = 0; i < segments; i++) {
        page.drawLine({ start: position(points[i]), end: position(points[(i + 1) % points.length]), thickness, color });
      }
    }
  }
  return pdf.save();
}
