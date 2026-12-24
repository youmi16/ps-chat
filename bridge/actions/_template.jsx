// description: Copy this file to create a new bridge action.
// Every action receives its parameters in PSB_ARGS and must return one JSON string.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        var doc = PSB.requireDoc(args);
        // Work on doc here. Example:
        // doc.activeLayer.name = String(args.name || "Renamed by bridge");
        // app.refresh();
        return PSB.json({
            ok: true,
            action: "my-action",
            state: PSB.buildState({ maxLayers: 80, maxDepth: 3 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "my-action", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
