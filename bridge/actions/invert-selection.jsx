// description: Invert the current selection.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        var doc = PSB.requireDoc(args || {});
        if (!PSB.selectionBounds(doc)) throw new Error("No active selection.");
        doc.selection.invert();
        app.refresh();
        return PSB.json({
            ok: true,
            action: "invert-selection",
            bounds: PSB.selectionBounds(doc),
            state: PSB.buildState({ maxLayers: 80, maxDepth: 3 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "invert-selection", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
