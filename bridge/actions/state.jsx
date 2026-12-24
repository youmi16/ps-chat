// description: Read the active document, layer tree, active layer, selection, history and open documents.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        return PSB.json(PSB.buildState(args || {}));
    } catch (e) {
        return PSB.json({ ok: false, action: "state", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
