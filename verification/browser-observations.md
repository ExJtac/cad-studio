# Browser observations

2026-11-28, Chrome extension on macOS arm64, Vite localhost development build. Browser tool accessibility snapshots recorded during interaction; this is a targeted smoke check, not cross-browser or packaged-desktop verification.

- Entered `line 0,0 100,0`; UI reported “Line created” and one entity.
- Undo button showed zero entities; Redo showed one. Meta+Z while command field was focused did not undo the drawing.
- Clicked line in canvas; Properties displayed Start `0, 0` and End `100, 0`.
- Entered `move 1.25,-2.5`; Properties displayed Start `1.25, -2.5` and End `101.25, -2.5`.
- Drawing units UI states changing units keeps coordinate values; accessible help says physical interpretation changes.

Not yet verified here: native save/reopen and cancellation, malformed file open, object snapping at different zoom levels, DXF exchange, scaled export dialog, desktop packaging.
