# CAD Studio development

This is a new, independent open source CAD project. CAD Studio is a provisional working name, not a cleared brand. The goal is a desktop and browser AutoCAD replacement developed incrementally with reusable open source components. Do not claim feature parity or production readiness without evidence.

## Team

- Coordinator: researches feature coverage, owns requirements/ inventory and progress/ records, reviews architecture and correctness.
- Programmer: Sol 6.2, owns application source, packaging, developer configuration, and unit tests.
- Independent tester: Terra 6.1, owns acceptance/ tests and verification/ reports. Report failures to the programmer; do not repair production source without coordination.
- Use the user-selected models. No extra sub-agents without coordinator instruction.

## Development rules

- Work only in this repository and its clearly named temporary artifacts. Do not modify REA or unrelated projects.
- Prefer explicit document semantics, stable entity identities, finite coordinates, transactional commands, and a single authoritative undo/redo owner.
- Do not derive CAD geometry from pixels. Viewport and rendered tessellations are projections of precise model coordinates.
- Parse and validate imported files before changing the active document. Failed import and failed commands must preserve prior document state.
- Unsupported imported/exported content must be reported, never silently called complete or lossless.
- Shared browser and desktop behavior comes from the same core, with platform-specific adapters.
- UI must distinguish implemented functions from future scope. No decorative controls that imply working features.
- Reuse suitable open source dependencies with pinned versions and recorded licenses; do not download proprietary CAD components as a shortcut.
- Keep tests behavior-focused: geometry facts, document persistence, history, invalid inputs, user workflows, and output scale.
- Save raw test logs before summaries. Use /Users/jamesai/.local/bin/rtk for routine command summaries; preserve exact evidence unfiltered.
- Keep coherent checkpoints and machine-readable progress records so work can resume after a usage limit. Never claim work continued while the runtime was stopped.
- Routine reversible decisions do not require user questions. Do not publish, purchase, or modify external accounts without authorization.

## Initial milestone

A working precision 2D drafting application in browser and desktop: create/select/edit basic geometry, numeric coordinates and units, layers, snapping, undo/redo, validated native save/reopen, DXF exchange with explicit coverage, and correctly scaled print/PDF workflow. Build the architecture to admit an exact 3D kernel later; do not invent a replacement kernel.
