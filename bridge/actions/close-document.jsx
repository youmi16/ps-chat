// description: Close a bridge test/working document by exact document id. Refuses to close any other document.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        if (args.expectedDocId === undefined || args.expectedDocId === null) {
            throw new Error("expectedDocId is required for close-document.");
        }
        var target = null;
        for (var i = 0; i < app.documents.length; i++) {
            try {
                if (String(app.documents[i].id) === String(args.expectedDocId)) {
                    target = app.documents[i];
                    break;
                }
            } catch (e0) {}
        }
        if (!target) throw new Error("Document id not found: " + args.expectedDocId);
        var name = String(target.name);
        var wasSaved = Boolean(target.saved);
        var previouslyActive = app.activeDocument === target;
        app.activeDocument = target;
        if (args.save === true) {
            target.save();
        }
        target.close(SaveOptions.DONOTSAVECHANGES);
        var activeId = null;
        try { activeId = Number(app.activeDocument.id); } catch (e1) {}
        return PSB.json({
            ok: true,
            action: "close-document",
            closedId: Number(args.expectedDocId),
            closedName: name,
            wasSaved: wasSaved,
            previouslyActive: previouslyActive,
            documentCount: Number(app.documents.length),
            activeDocumentId: activeId
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "close-document", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
