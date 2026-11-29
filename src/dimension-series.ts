import { History, visibleEntities, type Point } from "./cad.ts";
import { linearDimensionFrame, linearSeriesDimension } from "./dimensions.ts";

export type DimensionSeriesMode = "baseline" | "continued";
export type DimensionSeriesEndpoint = "first" | "second";
export type DimensionSeriesSide = "auto" | "positive" | "negative";
export type DimensionSeriesProperties = "inherit" | "current";
type SeriesSettings = Readonly<{
  properties: DimensionSeriesProperties;
  textHeight?: number;
  spacing?: number;
  side?: DimensionSeriesSide;
}>;
type SeriesPosition = Readonly<{anchor:Point;linePoint:Point;revision:number}>;

export class LinearDimensionSeries {
  readonly sourceId: string;
  readonly mode: DimensionSeriesMode;
  readonly endpoint: DimensionSeriesEndpoint;
  readonly #history: History;
  readonly #frame: ReturnType<typeof linearDimensionFrame>;
  readonly #sourceLayer: string;
  readonly #capHeight: number;
  readonly #side: 1 | -1;
  readonly #baseLinePoint: Point;
  #position: SeriesPosition;
  #rows: SeriesPosition[] = [];
  #changeSerial: number;

  constructor(history: History, mode: DimensionSeriesMode, sourceId: string, endpoint: DimensionSeriesEndpoint) {
    const source = visibleEntities(history.document).find(item => item.id === sourceId);
    if (source?.kind !== "dimension" || (source.mode !== "linear" && source.mode !== "aligned")) {
      throw new Error("Choose a visible aligned or fixed-axis linear dimension as the source.");
    }
    if (endpoint !== "first" && endpoint !== "second") throw new Error("Choose the first or second source extension origin.");
    const anchor = endpoint === "first" ? source.start : source.end;
    this.sourceId = sourceId;
    this.mode = mode;
    this.endpoint = endpoint;
    this.#history = history;
    this.#changeSerial = history.changeSerial;
    this.#frame = linearDimensionFrame(source);
    this.#sourceLayer = source.layerId;
    this.#capHeight = source.textHeight;
    this.#baseLinePoint = endpoint === "first" ? this.#frame.line.start : this.#frame.line.end;
    this.#side = this.#frame.sourceOffsets[endpoint] < 0 ? -1 : 1;
    this.#position = {anchor,linePoint:this.#baseLinePoint,revision:history.revision};
  }

  get active() { return this.#changeSerial === this.#history.changeSerial; }
  get anchor() { return this.#position.anchor; }
  get canUndo() { return this.active && this.#rows.length > 0 && this.#history.canUndo; }

  add(target: Point, id: string, settings: SeriesSettings) {
    if (!this.active) throw new Error("The drawing changed. Pick the source dimension again.");
    const prior = this.#position;
    const inherit = settings.properties === "inherit";
    let step = 0;
    if (this.mode === "baseline") {
      const spacing = settings.spacing;
      if (spacing === undefined || !Number.isFinite(spacing) || spacing <= 0) {
        throw new Error("Baseline spacing must be positive and finite.");
      }
      const side = settings.side === "positive" ? 1 : settings.side === "negative" ? -1 : this.#side;
      step = side*spacing;
    }
    const capHeight = inherit ? this.#capHeight : settings.textHeight;
    if (capHeight === undefined) throw new Error("Enter a label cap height for current properties.");
    const linePoint = this.mode === "baseline" ? prior.linePoint : this.#baseLinePoint;
    const {shape,linePoint:placed} = linearSeriesDimension(this.#frame,prior.anchor,target,linePoint,capHeight,step);
    const entity = {...shape,id,layerId:inherit ? this.#sourceLayer : this.#history.document.activeLayerId};
    this.#history.execute({type:"add",entity});
    this.#changeSerial = this.#history.changeSerial;
    this.#rows.push(prior);
    const discarded = this.#rows.length-this.#history.undoDepth;
    if (discarded > 0) this.#rows.splice(0,discarded);
    this.#position = {
      anchor:this.mode === "continued" ? Object.freeze({...target}) : prior.anchor,
      linePoint:placed,
      revision:this.#history.revision,
    };
    return entity;
  }

  undo(): boolean {
    const prior = this.#rows.at(-1);
    if (!this.active || !prior || !this.#history.undo(this.#position.revision)) return false;
    this.#rows.pop();
    this.#position = prior;
    this.#changeSerial = this.#history.changeSerial;
    return true;
  }
}
