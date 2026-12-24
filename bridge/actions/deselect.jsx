// description: Clear the current selection.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        var doc = PSB.requireDoc(args || {});
        try { doc.selection.deselect(); } catch (e) {}
        app.refresh();
        return PSB.json({ ok: true, action: "deselect", state: PSB.buildState({ maxLayers: 80, maxDepth: 3 }) });
    } catch (e) {
        return PSB.json({ ok: false, action: "deselect", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
