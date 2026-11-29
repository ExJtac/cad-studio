# CAD Studio

An open source CAD application for browser and desktop. **Early alpha: this is not yet an AutoCAD replacement or a production-ready drafting system.** CAD Studio is a provisional project name.

The current checkpoint supports precision lines, straight and curved polylines, circles, counterclockwise arcs, rectangles, editable single-line text and basic dimensions; copy, move, rotate and positive uniform scale, planar Trim/Extend, fixed-distance Offset, and line-pair Fillet/Chamfer; layers; basic snapping; undo/redo; native files; bounded planar DXF exchange; and vector SVG/PDF output at a chosen physical scale. Rectangles are stored as closed polylines so they remain correct when rotated.

The browser and desktop application share the same document and geometry implementation. Targeted workflows are independently tested in Chrome and Firefox on macOS, WebKit on Debian 12 arm64, the packaged macOS arm64 app, and the Linux arm64 app on Debian 12 under Xvfb. Linux container tests use a test-only `--no-sandbox` flag; normal Linux desktop integration and OS sandbox behavior remain unverified. Windows and native Safari remain unverified. The pinned WebKit build still fails to launch on the macOS 14.2 test host; its Linux engine passes the recorded targeted workflows. DWG writing, advanced 2D workflows, 3D modeling, specialist toolsets and broad automation compatibility remain future work.

## Run locally

Development uses Node.js 22.22.2 and npm 10.9.7. Install the locked dependencies, then start the browser application:

```sh
npm ci
npm run dev
```

For desktop:

```sh
npm run build
npm run desktop
```

`npm run build:desktop` packages for the current host into `release/`. Packaging on one operating system does not verify another operating system.

## Draw and save

Use the tools and coordinate input, or enter commands such as:

```text
line 0,0 @100,0 @60<90
rectangle 0,0 100,60
circle 20,20 5
arc 0,0 10 350 30
text 10,15 2.5 0 "Mounting plate Ω"
dimension horizontal 0,0 100,0 0,-12 2.5
```

Points accept `X,Y` or `distance<angle`. Prefix either form with `@` to measure from the previous point in the active tool or command. A relative first point requires an active reference point. Polar distances can be signed. Move and Copy command arguments are Cartesian displacement vectors.

The Line tool commits each segment as its own entity. Press Enter or enter `finish` to end the sequence, `close` to add a return segment after two segments, or `undo` to step back while the current change belongs to the active line. Escape ends the tool and keeps committed segments. A multi-point `line` command commits its validated segments together. Continuation from the latest entity, tangent continuation and dynamic input remain future work.

Object Snap can combine Endpoint, Midpoint, Center, Quadrant, Insertion and Node. Use the Snap modes panel to enable the modes you need. Midpoint follows the arc sweep or the selected straight segment, including a closed polyline’s return segment. The marker indicates the selected snap mode.

Click geometry to select it. Drag right to select visible entities contained by the Window, or drag left to select visible entities that intersect the Crossing rectangle. Hold Shift to toggle the matching entities in the current selection. Crossing tests model geometry, including the actual ink and holes of outlined text. Zooming, fitting, resizing, switching tools or losing window focus cancels the drag.

Select geometry before entering `copy 10,0`, `move 10,0`, `rotate 0,0 90` or `scale 0,0 2`. `help` lists the implemented command syntax. Angles are degrees counterclockwise. An arc's end angle determines its counterclockwise sweep; use a circle for a full turn.

Text starts at the left end of its baseline. Height is the uppercase cap height in model units. Select a text entity and edit it in Properties or use `textedit "New label"`. The bundled Noto Sans Regular covers supported Latin, Greek and Cyrillic glyphs. The editor rejects unmapped characters and multiline input. SVG/PDF text is stored as vector outlines.

The Dimension tool creates aligned, horizontal and vertical annotations from two extension origins and a dimension-line placement point. The origins are independent of other drawing geometry. Labels show up to 10 significant digits in drawing units, and Properties also shows the unrounded model measurement. Move, copy, rotate and positive uniform scale apply to dimensions as a whole. Properties can edit origins, placement, label height, and the mode and axis of a linear dimension.

For a **Radius** or **Diameter** dimension, pick a visible standalone circle, arc or curved polyline segment and choose a label placement away from its center. The annotation stores an independent snapshot of the source geometry. The commands are `dimradius SOURCE_ID P HEIGHT [SEGMENT]` and `dimdiameter SOURCE_ID P HEIGHT [SEGMENT]`. Specify the final 1-based segment number for a polyline, including its closing segment when closed. The pointer highlights the chosen curved segment. Shared vertices and other ambiguous picks require a more specific pick.

Properties can edit the snapshot, placement, cap height, radial mode and arc extension settings. A curved polyline snapshot uses its original endpoints and signed bulge. Its derived center and radius appear read-only. Some shallow segments that can be drawn in their chord frame cannot preserve the center, endpoints and curvature required for radial annotation. Those placements are refused with a recovery message.

Radius labels use `R` and diameter labels use the technical sign `⌀`. The sign is a dimension-owned vector combined with Noto Sans digits. Arrow tips sit on the selected radial rim or both ends of the diameter. Arrow bases point inward for inside placement and outward for outside placement. For an arc source, an off-span tip draws the shorter continuation from a source endpoint. An angular tie within representable precision uses the first traversal endpoint. Each diameter tip is considered independently. Extensions are enabled with a gap of zero by default. The gap starts at the source endpoint, is measured along the arc in drawing units and suppresses the continuation when it reaches the tip.

For an **Angular** dimension, supply a vertex and two ray points, or pick a visible arc or curved polyline segment. Placement sets the radius and selects the interior sector, including the reflex sector or either semicircle for opposite rays. A placement on a boundary ray or indistinguishable from it at available precision needs a different point. The annotation stores an independent source snapshot and displays degrees. Numeric commands are `dimangular V P1 P2 P HEIGHT` and `dimangular SOURCE_ID P HEIGHT [SEGMENT]`, with the same 1-based segment indexing as radial dimensions. Relative points in the three-point form use the preceding point. Relative placement in the arc form uses the source center. The layout uses an arc with tangent arrows and readable text.

Use **Angular · Circle** to pick a rim direction, enter a second endpoint, and place the dimension. The second endpoint can be off the circle. The command is `dimangular circle ID FIRST_PICK SECOND P HEIGHT`. All three relative point tokens use the circle center.

Use **Angular · Two lines** to pick two lines or actual straight polyline segments and then place the dimension. The dimension uses the intersection of their supporting lines, even when the finite segments do not meet. Placement selects one of four sectors under 180°. An extension connects to the nearest segment endpoint only when the dimension arc misses that finite segment. The command is `dimangular lines ID1 ID2 P HEIGHT [SEGMENTS...]`. Supply one 1-based segment index per polyline operand in operand order. Relative placement uses the supporting-line intersection. Both constructions retain independent source snapshots. Quadrant locking, associative dimensions, and dimension exchange remain outside this implementation.

For an **Ordinate** dimension, pick the datum origin and a point along its positive X direction, then pick the feature and the leader endpoint. Choose **X**, **Y**, or **Auto**. Auto measures X when the absolute datum-local Y leader displacement is larger than X, and Y otherwise. The choice is stored with the annotation. The command is `dimordinate auto|x|y ORIGIN ROTATION FEATURE LEADER HEIGHT`. Enter the datum heading in degrees. Point arguments are world coordinates. Relative feature coordinates use the datum origin, and relative leader coordinates use the feature.

Each ordinate stores its signed feature and leader coordinates in its own datum frame. Properties edits those datum-local coordinates and displays the signed ordinate. The label displays the absolute value, including zero. The leader is straight when the endpoints align along the perpendicular axis. Otherwise it uses two perpendicular end legs and a diagonal jog. A leader with no perpendicular displacement approaches its endpoint along the positive perpendicular direction of the datum. The label follows that final direction with readable orientation. This layout has no arrow. UCS management, associative features, dimension style overrides, and automatic leader fit remain outside this implementation.

For an **Arc Length** dimension, choose a visible arc or curved polyline segment and place a concentric dimension arc. Placement sets the display radius. The label measures the original source length, including for a dimension arc placed inside the source. Turn on **Partial arc** before picking two points on the chosen curved segment. CAD Studio projects each point onto that finite segment, orders the two points along source traversal, and measures the resulting interval. Ambiguous or coincident points require a new pick. The symbol can appear before the label, above it, or be suppressed. For a display arc inside the source, the label sits inside the display arc when the full text and symbol fit. Otherwise it sits outside.

Use `dimarc SOURCE_ID P HEIGHT [SEGMENT] [partial T1 T2] [symbol before|above|none]`. Use the 1-based segment index for a polyline and increasing source fractions from 0 to 1 for the optional explicit interval. Relative placement uses the source center. Properties can edit the saved source, interval, and symbol. Extensions are radial in this implementation. Orthogonal extensions, the center-directed leader, DIMSTYLE controls, associativity, and dimension exchange remain outside this implementation.

Labels stay readable under transforms. Associative dimensions, alternate styles, text overrides, doglegs, jogged dimensions, and dimension exchange in DWG or DXF remain outside this slice.

The dimension layout rejects placements that would distort arrows or label outlines at available coordinate precision. For an angle-defined linear axis, a normal offset is treated as zero only when it falls within the floating-point cancellation bound and that bound is at most about 1.49 × 10⁻⁸ of the label cap height. This keeps drawing-scale offsets and measurements separate from tiny errors in the computed axis direction.

Select one entity to edit its numeric geometry in Properties, then click Apply. Polyline vertices use one point per line. Enter `X,Y | bulge` to set the circular segment from a vertex to the next one. A positive bulge sweeps counterclockwise and a negative bulge sweeps clockwise. For a horizontal segment from left to right, `1` produces the lower semicircle and `-1` the upper one. An open polyline retains the final vertex's bulge until you close the path. Point fields accept Cartesian or polar input and use the field's current point as its relative reference. The first vertex of a polyline uses its current value as the reference, and later vertices follow the preceding entered point. Apply preserves the entity's identity and layer. It commits the change in one undo step. A selection or drawing change refreshes Properties and discards unapplied input. Locked layers display read-only geometry.

Select visible boundary entities, then choose Trim or Extend. Trim removes the interval you pick on a line, arc or circle. A middle cut can split a line or arc into two entities. A trimmed circle becomes an arc. Extend uses the endpoint nearest your pick and stops at the first forward intersection on a line or arc. Both tools use finite boundary geometry from lines, arcs, circles and straight or curved polyline segments. They report when a curved boundary lacks adequate precision for a reliable intersection. A locked, visible entity can serve as a boundary.

For precise picks, enter `trim targetId X,Y boundaryId …` or `extend targetId start|end boundaryId …`. The Properties panel shows the entity ID. Quote any ID that contains spaces. Pick away from cutting boundaries. Ambiguous overlaps, missing intersections and unsupported shapes produce a message and preserve the drawing. Trim and Extend each commit one undoable change.

Select a line, circle, arc or simple straight polyline, then choose Offset. Enter a positive distance in drawing units and click the side for the new geometry. The tool keeps your source selected for another attempt. Use `offset targetId distance X,Y` for a numeric side point. Each offset creates a separate entity on the source layer and can be undone in one step.

Open straight polylines use the nearest unambiguous segment side. Closed polylines use the inside or outside of the outline. Each successful polyline offset has mitered joins and retains its open or closed form. The resulting distance is checked in model coordinates with a relative floating-point allowance of about 1.5 × 10⁻⁸. Ambiguous sides, precision failures, collapsing or reversing edges, and self-intersections or other topology changes leave the drawing unchanged. Through-point and chained offsets, alternate destination layers, source erasure and multi-contour topology changes remain future work.

Fillet and Chamfer operate on two straight lines. Enter a radius or the two chamfer distances, then pick the part of each line to retain. The two chamfer distances follow pick order. With Trim enabled, the lines move to the tangent or chamfer points. Disable Trim to keep the source lines as drawn and add the join on their supporting lines. A zero radius or two zero distances produce a sharp corner in Trim mode.

The numeric forms are `fillet id1 start|end id2 start|end radius [trim|no-trim]` and `chamfer id1 start|end id2 start|end d1 d2 [trim|no-trim]`. Start and end identify the endpoints you keep. The join uses the source layer when both lines share it and the active layer when they differ. Trim requires editable sources. No Trim can use visible locked sources when the join layer is writable. General curve pairs, parallel-line fillets and other chamfer methods remain future scope.

For an open or closed polyline, choose **Polyline vertex** and click near one vertex, or choose **All polyline corners** and click the path. Two straight segments meeting at a vertex form a sharp corner. Chamfer distances follow path order, incoming then outgoing. Trim inserts the join into the polyline and keeps its ID. No Trim adds separate arcs or lines on the source layer. At a sharp corner, both modes require the join to fit on the finite adjoining edges. All skips ineligible corners. In Trim mode, when two setbacks touch or overlap along their shared edge, both corners are skipped. No Trim evaluates each standalone join independently. Unedited curved segments and open-path endpoints are preserved. Zero sizes leave an existing sharp corner unchanged.

Fillet also accepts an existing arc between two straight segments. In vertex mode, click the arc or either endpoint. Trim replaces the arc with the requested radius, and radius zero removes it and joins the straight sides at their intersection. No Trim adds a standalone fillet and retains the source arc. Trim may extend the straight sides toward their intersection. The requested radius must leave positive length on both sides, including any edge shared with another corner in the same Trim edit. Chamfer still requires a straight corner.

The numeric forms are `pfillet id vertex|all radius [trim|no-trim]` and `pchamfer id vertex|all d1 d2 [trim|no-trim]`. Vertex numbers start at 1 in path order, as listed in Properties. For an existing fillet, either endpoint number identifies the arc. The result reports the arc’s starting vertex.

To join objects, select the objects to consume, choose **Join**, and click the source object to keep. The source keeps its ID and layer. A line source joins exactly collinear lines, filling gaps. An arc source joins arcs with the same center and radius and extends counterclockwise from its original start. **Close source arc** converts the source to a circle. A candidate that would require a full turn from the source start is skipped.

An open polyline source joins lines, arcs and other open polylines into one continuous path. Join reverses pieces as needed, preserves the source traversal direction, and closes the output when the pieces form a cycle. Line and polyline endpoints must match exactly. An arc’s calculated endpoint may account for rounding only when the resulting curve retains its geometry. A branch at a connecting endpoint or a locked participating layer blocks the edit. Disconnected or incompatible objects are reported and left in the drawing. When an open piece’s dormant bulge loses its terminal position, Join reports its value. The numeric forms are `join sourceId candidateId …` and `join sourceId close`. To join without picking a source, select the objects and choose **Join selected groups** in Join settings, or enter `join multiple`. Each connected path or loop is considered separately. Remaining groups of collinear lines or arcs on the same circle may join across gaps. This keeps disjoint loops separate even when some edges share a support. The first member in drawing order provides the ID and layer. Same-circle arcs that cover a full turn become a circle. Otherwise, the result leaves the largest uncovered gap open, using the smallest resulting start angle to break a tie. A branched or ambiguous connected group is reported and retained while eligible groups join in one undoable operation.

Use **Ellipse** to specify a center, the major-axis endpoint and the minor radius. **Elliptical Arc** adds counterclockwise start and end parameters in degrees. Parameters follow the ellipse equation and differ from geometric bearings. Numeric forms are `ellipse C majorEndpoint minorRadius` and `ellipticalarc C majorEndpoint minorRadius startParamDeg endParamDeg`. Properties shows the center, relative major-axis vector, minor-to-major ratio and parameter interval.

Ellipse quadrants lie at the four axis ends. An elliptical arc also snaps to its endpoints and its half-arclength midpoint. The midpoint uses bounded numerical integration of the analytic curve and solves to a relative arclength tolerance of about 10⁻¹². SVG uses elliptical arc paths. PDF uses vector cubics with at most 22.5° of parameter sweep per segment. In exact arithmetic the curve approximation differs by less than 6.64 × 10⁻⁸ of the major radius, before coordinate rounding. Trim, Extend, Offset and Break remain outside the ellipse editing subset.

**Blocks** stores named definitions shared by independent instances. Select geometry or existing block instances, enter a name and base point, and choose **Define**. The default replaces the selection with a first instance on the active layer. Use **Keep source geometry** to define a block without replacing the selection. Then choose the definition, insertion point, rotation and positive uniform scale and select **Insert**. Choose **Redefine** with new geometry or block instances selected to update every direct and nested use of the chosen definition while keeping the new source objects. The names are matched without regard to case. Each instance keeps its own position, rotation, scale, orientation and layer. Redefine requires each affected instance layer to be visible and unlocked.

A member on layer 0 inherits its enclosing instance layer. Named members keep their own layers. Hiding any enclosing instance layer hides its subtree. Nested instances participate in snapping, bounds and plotting through a composed transform. Picking or selecting their geometry selects the outer drawing instance. Properties edits placement, rotation, uniform scale and orientation. Nested insertion snaps may be omitted when their coordinates cannot be represented, with details in Properties. Independent axis scales remain outside this slice. The numeric forms are `block "name" P [keep|convert]`, `redefine "name" P` and `insert "name" P [degrees [scale]]`.

Select polylines or block instances and choose **Explode** in Properties, or enter `explode`. A polyline produces individual lines and arcs on its source layer. A block instance produces fresh entities for its immediate members on their effective layers. Nested instances and polylines remain intact until exploded separately. Definitions stay available for reuse. The new pieces and skipped entities remain selected. An unwritable source or output layer, or an unrepresentable piece, blocks the whole edit. Undo restores the source objects.

To **Mirror**, select the objects, then pick or type two points on the axis. Mirror normally keeps the originals and gives the reflected copies new IDs on the source layers. **Erase source** replaces the geometry in place, keeping the source IDs and order. A locked participating layer or insufficient coordinate precision blocks the edit. The numeric form is `mirror P1 P2 [keep|erase]`.

The mirror preserves arc radii and reflects polyline curves, including their signed bulges. Dimensions reflect their origins and placement and recalculate their readable labels. Single-line text keeps its characters, font and height. By default Mirror retains standalone text direction and reflects its baseline span. Enable **Reflect standalone text** or enter `mirrtext 1` to reflect the actual outlines. The setting is saved in the drawing. Mirrored block instances keep their definition reference and apply reflection to every contained text outline regardless of that setting. Two reflections compose to an orientation-preserving transform. Properties can edit text and instance orientation. Dimensions regenerate readable labels at either orientation, including inside blocks.

Use **Break** to remove a span from a line, arc, circle or polyline. The click that picks the object supplies the first point. Choose **Use new first point** to replace it, then pick the second point. Points project to the nearest location on the finite path, including its endpoints. On an open path, two points that project to the same interior location split it without a gap. **Break at Point** picks an open line, arc or polyline first and then a single cut point. It leaves the drawing alone when the cut lands on an existing endpoint.

On a circle, Break removes the counterclockwise interval from the first point to the second. On a closed polyline, it removes the interval in the stored traversal direction and leaves an open polyline. Both require two distinct locations. The command reports projected coordinates. If multiple locations on the path are equally near, pick closer to the intended segment. The first surviving piece keeps the source ID and layer, and a second piece gets a fresh ID on that layer. Undo restores the source. Numeric forms are `break targetId P1 P2` and `breakatpoint targetId P`.

Native `.cadstudio` files preserve the application's document model. Versions 1 through 14 migrate to version 15 and retain entity identities, units, coordinates and any DWG import report. Version 15 adds arc length dimensions. Version 14 adds independent ordinate datum frames. Version 13 adds circle and two-line angular sources. Version 12 adds angular dimensions. Version 11 preserves the source span of radial dimensions. Version 10 radial dimensions migrate to circle sources. Version 8 adds orientation to text and block instances and stores the drawing’s MIRRTEXT setting. Text and instances from versions before 8 migrate to normal orientation. Each polyline vertex keeps its original point and signed bulge. Older straight vertices receive a bulge of zero. Browser saving is confirmed only after a file handle write completes; fallback downloads remain marked unsaved because download completion cannot be observed. Desktop saving uses a native dialog and atomic file replacement.

Changing drawing units currently **reinterprets the existing coordinate values**. It does not convert them. SVG/PDF plotting uses physical units and a scale denominator: 1 is full size, 2 is half size. PDF/SVG are monochrome vector outputs with a page fitted to visible geometry and margins.

DXF exchange covers planar model-space LINE, CIRCLE, ARC, ELLIPSE, straight and bulged LWPOLYLINE and baseline-left Standard TEXT, with supported units and basic layers. ASCII and UTF-8 files are accepted. Non-ASCII TEXT requires DXF 2007 or later. DXF text appearance can vary with the receiving font. Formatting controls, overlength export text, unsupported polyline widths or nonplanar records, and dimensions are reported as DXF omissions. Native files and SVG/PDF retain dimension annotations. Inspect the import or export report before relying on the result.

DXF exchange supports named planar block definitions, including nested forward references, and inserts with equal-magnitude signed XY scales and a default or positive matching Z scale. TEXT supports baseline-left generation flags for backward and upside-down outlines. The drawing’s MIRRTEXT setting also travels in DXF. When a definition has an unsupported member, exchange omits the entire definition and its dependent inserts and reports the omission. External references, attached attributes, array inserts and independent axis scales are outside the exchange subset. Insertions use drawing units without separate block-unit conversion. A block name with leading or trailing whitespace stays available in the native drawing and is reported as a DXF omission.

**DWG import** opens an editable planar subset of drawings with signatures AC1015 through AC1032. Review the decoder status, omitted objects and presentation changes before replacing the current drawing. Download the full per-object JSON report during review or reopen it from a native drawing. It records the original filename, SHA-256, decoder identity and coverage at the time of import. Save edited drawings as CAD Studio files. The selected DWG is left intact.

The import reads model space, supported layers and block definitions with supported planar LINE, CIRCLE, ARC, ELLIPSE, LWPOLYLINE, baseline ASCII TEXT and uniform signed INSERT geometry. Fonts and some styling can change. Paper space, incompatible OCS, dimensions, attached attributes, dynamic and external references, and unsupported object types are reported. An unsupported block member omits the affected block and dependent inserts. Status 4 is reviewed as a partial decode. Failed decode and canceled review preserve the current drawing.

The DWG worker uses the capped experimental source build with a 256 MiB WebAssembly linear-memory ceiling. The adapter has a separate 64 MiB weighted planning budget for inventory, rows, drawing records, vertices and authored strings. The two limits account for decoder linear memory and adapter planning separately from process memory. Imported drawings and their reports also fit the 32 MiB native reopen limit.

Block reference cycles and missing references fail validation, including in unused definitions. Before expansion, CAD Studio counts the weighted work of all placed block occurrences, including hidden ones. The limit is 64 MiB of estimated expansion cost. It uses 8,192 units per projected leaf, 2,048 per insert occurrence, 768 per polyline vertex, 128 per glyph path command and 48 per coordinate argument. Dimensions reserve the cost of the longest generated label. The weights come from small retained-layout measurements and estimate expansion cost. If the drawing exceeds the limit, remove instances or simplify definitions. Undo retains source snapshots. The foreground projection and the weighted text and dimension layout caches are managed independently. Text layouts have an 8 MiB weighted cache and dimensions a 2 MiB weighted cache. [Resource measurements](progress/m19-resource-study.json)

## Build and verify

```sh
npm run build
npm test
node --experimental-strip-types --test tests/*.test.ts acceptance/*.test.ts
```

[Independent acceptance instructions](acceptance/README.md) describe browser, packaged desktop, external DXF and physical plotting checks. [Verification status](verification/status.json) separates passed cases from unverified behavior. File chooser dialogs are simulated in automated workflows; desktop IPC and filesystem writes are real.

### DWG build inputs

The production build checks the decoder, runtime notices and corresponding-source assets. From an absolute scratch path accessible to Docker, first run `DWG_BINDING_PATCH=1 sh verification/research/libredwg-rebuild.sh /absolute/new/scratch`. The recipe pins the Linux arm64 image, source, SDK and other inputs. Obtain the exact wrapper tarball from `verification/research/libredwg-runtime.json`, then run `node scripts/stage-dwg.mjs /absolute/new/scratch /absolute/pinned-wrapper.tgz`. The staged browser assets are generated locally in `public/dwg-decoder/`.

## Development scope

[Feature requirements](requirements/feature-matrix.json), [behavior cases](requirements/behavior-cases.json) and [progress](progress/current.json) record the implementation backlog and tested checkpoints. The reference baseline is public [AutoCAD 2027 documentation](https://help.autodesk.com/view/ACD/2027/ENU/), supplemented by platform, toolset and developer references. Indexed topics are discovery evidence, not distinct feature counts or compatibility claims.

The development sequence is usable 2D drafting, annotations and editing, dependable file/plot workflows, richer automation and platforms, then exact 3D and specialist workflows. A proven open source geometry kernel is planned for 3D; no kernel is integrated yet. Each slice needs independent numeric, persistence and user-workflow evidence before its bounded requirements are marked verified.

Licensed under [GPL-3.0-or-later](LICENSE). Dependency licenses are listed in [third-party notices](THIRD_PARTY_NOTICES.md) and included in built distributions. This independent project is not affiliated with Autodesk.
