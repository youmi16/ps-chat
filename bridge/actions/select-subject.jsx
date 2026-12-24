// description: Run Photoshop Select Subject on the active document and return the selection bounds.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        var doc = PSB.requireDoc(args);
        try { doc.selection.deselect(); } catch (e) {}
        PSB.autoCutout();
        var bounds = PSB.selectionBounds(doc);
        if (!bounds) throw new Error("Select Subject produced no selection.");
        app.refresh();
        return PSB.json({
            ok: true,
            action: "select-subject",
            bounds: bounds,
            state: PSB.buildState({ maxLayers: 80, maxDepth: 3 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "select-subject", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
