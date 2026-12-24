// description: Export a flattened PNG or JPEG preview/copy without changing the open document.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        if (!args.path) throw new Error("path is required");
        var doc = PSB.requireDoc(args);
        var exported = PSB.exportImage(doc, args.path, {
            format: args.format || "png",
            maxWidth: args.maxWidth,
            quality: args.quality,
            overwrite: args.overwrite === true
        });
        return PSB.json({
            ok: true,
            action: "export",
            exported: exported,
            documentSaved: Boolean(doc.saved)
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "export", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
