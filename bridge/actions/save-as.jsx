// description: Save the active layered document in place, or save a PSD to a new path (optionally as a copy).
#include "../lib/psbridge.jsxinc"
(function (args) {
    var oldDialogs = app.displayDialogs;
    try {
        args = args || {};
        var doc = PSB.requireDoc(args);
        var beforePath = null;
        try { beforePath = doc.fullName.fsName; } catch (e0) {}
        app.displayDialogs = DialogModes.NO;

        if (!args.path) {
            doc.save();
            return PSB.json({
                ok: true,
                action: "save-as",
                saved: true,
                inPlace: true,
                path: doc.fullName.fsName,
                name: String(doc.name)
            });
        }

        var outFile = new File(String(args.path));
        if (!/\.psd$/i.test(outFile.name)) outFile = new File(outFile.fsName + ".psd");
        if (!outFile.parent.exists) outFile.parent.create();
        var overwrite = args.overwrite === true;
        var asCopy = args.asCopy === true;
        var sameAsCurrent = beforePath && outFile.fsName.toLowerCase() === String(beforePath).toLowerCase();
        if (sameAsCurrent && !asCopy) {
            doc.save();
            return PSB.json({
                ok: true,
                action: "save-as",
                saved: true,
                inPlace: true,
                path: doc.fullName.fsName,
                name: String(doc.name)
            });
        }
        if (outFile.exists && !overwrite) {
            throw new Error("Output exists. Pass overwrite=true to replace: " + outFile.fsName);
        }
        if (outFile.exists) {
            // Write to a sibling temp file first, then swap, so a failed save keeps the previous output.
            var tmpFile = new File(outFile.parent.fsName + "/__psbridge_" + (new Date().getTime()) + ".psd");
            var optsTmp = new PhotoshopSaveOptions();
            optsTmp.layers = true;
            optsTmp.embedColorProfile = true;
            optsTmp.annotations = true;
            doc.saveAs(tmpFile, optsTmp, asCopy, Extension.LOWERCASE);
            if (outFile.exists) outFile.remove();
            if (!tmpFile.rename(outFile.name)) {
                throw new Error("Saved temp PSD but could not move it to " + outFile.fsName);
            }
        } else {
            var opts = new PhotoshopSaveOptions();
            opts.layers = true;
            opts.embedColorProfile = true;
            opts.annotations = true;
            doc.saveAs(outFile, opts, asCopy, Extension.LOWERCASE);
        }
        return PSB.json({
            ok: true,
            action: "save-as",
            saved: true,
            inPlace: false,
            asCopy: asCopy,
            path: outFile.fsName,
            name: String(doc.name),
            layerCount: Number(doc.layers.length),
            documentSaved: Boolean(doc.saved)
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "save-as", error: String(e.message || e), line: Number(e.line || 0) });
    } finally {
        try { app.displayDialogs = oldDialogs; } catch (e2) {}
    }
})(PSB_ARGS);
