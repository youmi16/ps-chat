// description: Check the live Photoshop COM connection and report basic state.
#include "../lib/psbridge.jsxinc"
(function () {
    try {
        var d = null;
        if (app.documents.length > 0) d = app.activeDocument;
        var docId = null;
        if (d) { try { docId = Number(d.id); } catch (e) {} }
        return PSB.json({
            ok: true,
            pong: true,
            bridgeVersion: PSB.BRIDGE_VERSION,
            photoshopVersion: app.version,
            documents: app.documents.length,
            activeDocument: d ? String(d.name) : null,
            activeDocumentId: docId
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "ping", error: String(e.message || e), line: Number(e.line || 0) });
    }
})();
