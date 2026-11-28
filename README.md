# CAD Studio

An open source CAD application for browser and desktop. **Early alpha: this is not yet an AutoCAD replacement or a production-ready drafting system.** CAD Studio is a provisional project name.

The current checkpoint supports precision lines, straight polylines, circles, counterclockwise arcs and rectangles; copy, move, rotate and positive uniform scale; layers; basic snapping; undo/redo; native files; bounded planar DXF exchange; and vector SVG/PDF output at a chosen physical scale. Rectangles are stored as closed polylines so they remain correct when rotated.

The browser and desktop application share the same document and geometry implementation. Independent tests currently cover selected Chrome and macOS arm64 workflows. Windows, Linux and other browsers remain unverified. DWG, advanced 2D workflows, 3D modeling, specialist toolsets and broad automation compatibility remain future work.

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
line 0,0 100,0
rectangle 0,0 100,60
circle 20,20 5
arc 0,0 10 350 30
```

Select geometry before entering `copy 10,0`, `move 10,0`, `rotate 0,0 90` or `scale 0,0 2`. `help` lists the implemented command syntax. Angles are degrees counterclockwise. An arc's end angle determines its counterclockwise sweep; use a circle for a full turn.

Native `.cadstudio` files preserve the application's document model. Version 1 files migrate to version 2 without changing entity identities, units or coordinates. Browser saving is confirmed only after a file handle write completes; fallback downloads remain marked unsaved because download completion cannot be observed. Desktop saving uses a native dialog and atomic file replacement.

Changing drawing units currently **reinterprets the existing coordinate values**. It does not convert them. SVG/PDF plotting uses physical units and a scale denominator: 1 is full size, 2 is half size. PDF/SVG are monochrome vector outputs with a page fitted to visible geometry and margins.

DXF support currently covers planar model-space LINE, CIRCLE, ARC and straight LWPOLYLINE, supported units and basic layers. Import reports unsupported content. Inspect those reports before using an imported drawing; this is not lossless general DXF support.

## Build and verify

```sh
npm run build
npm test
node --experimental-strip-types --test tests/*.test.ts acceptance/*.test.ts
```

[Independent acceptance instructions](acceptance/README.md) describe browser, packaged desktop, external DXF and physical plotting checks. [Verification status](verification/status.json) separates passed cases from unverified behavior. File chooser dialogs are simulated in automated workflows; desktop IPC and filesystem writes are real.

## Development scope

[Feature requirements](requirements/feature-matrix.json), [behavior cases](requirements/behavior-cases.json) and [progress](progress/current.json) record the implementation backlog and tested checkpoints. The reference baseline is public [AutoCAD 2027 documentation](https://help.autodesk.com/view/ACD/2027/ENU/), supplemented by platform, toolset and developer references. Indexed topics are discovery evidence, not distinct feature counts or compatibility claims.

The development sequence is usable 2D drafting, annotations and editing, dependable file/plot workflows, richer automation and platforms, then exact 3D and specialist workflows. A proven open source geometry kernel is planned for 3D; no kernel is integrated yet. Each slice needs independent numeric, persistence and user-workflow evidence before its bounded requirements are marked verified.

Licensed under [GPL-3.0-or-later](LICENSE). Dependency licenses are listed in [third-party notices](THIRD_PARTY_NOTICES.md) and included in built distributions. This independent project is not affiliated with Autodesk.
