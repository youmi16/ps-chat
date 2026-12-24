// description: Replace a solid background with a color, using a named background layer or Select Subject on a flattened image.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        var doc = PSB.requireDoc(args);
        var colorHex = args.color || "#FFFFFF";
        var color = PSB.solid(colorHex);
        var opacity = (args.opacity === undefined) ? 100 : Number(args.opacity);
        if (isNaN(opacity) || opacity < 0 || opacity > 100) throw new Error("opacity must be 0-100");
        var mode = args.mode ? String(args.mode) : "auto";
        var before = {
            document: String(doc.name),
            layerCount: Number(doc.layers.length),
            activeLayer: String(doc.activeLayer.name),
            selection: PSB.selectionBounds(doc),
            historyCount: Number(doc.historyStates.length)
        };
        var target = null;
        var resolvedMode = "";
        var warnings = [];

        if (args.layerName !== undefined && args.layerName !== null && String(args.layerName).length > 0) {
            target = PSB.findLayer(doc, args.layerName);
            if (!target) throw new Error("Layer not found: " + args.layerName);
            resolvedMode = "layer";
        } else if (mode === "layer") {
            var bgNames = ["Background", "背景", "背景层", "Background Layer", "bg", "BG"];
            for (var n = 0; n < bgNames.length && !target; n++) {
                target = PSB.findLayer(doc, bgNames[n]);
            }
            if (!target) throw new Error("No named background layer found. Pass layerName, or use mode='subject' on a flattened image.");
            resolvedMode = "layer";
        } else if (mode === "subject") {
            resolvedMode = "subject";
        } else if (mode === "auto") {
            if (doc.layers.length > 1) {
                var names = ["Background", "背景", "背景层", "Background Layer", "bg", "BG"];
                for (var i = 0; i < names.length && !target; i++) {
                    target = PSB.findLayer(doc, names[i]);
                }
                if (!target) {
                    throw new Error("Multiple layers found and no layer named Background/背景. Pass layerName, or flatten a copy and use mode='subject'.");
                }
                resolvedMode = "layer";
            } else {
                resolvedMode = "subject";
            }
        } else {
            throw new Error("mode must be 'auto', 'layer', or 'subject'");
        }

        if (resolvedMode === "layer") {
            doc.activeLayer = target;
            if (target.typename !== "ArtLayer") throw new Error("Background target must be an ArtLayer, not a group.");
            if (args.rasterize === true) {
                PSB.ensurePixelLayer(doc, true);
            } else {
                PSB.ensurePixelLayer(doc, false);
            }
            if (!target.visible) warnings.push("Target background layer is hidden.");
            try { doc.selection.deselect(); } catch (e) {}
            doc.selection.selectAll();
            doc.selection.fill(color, ColorBlendMode.NORMAL, opacity, false);
            doc.selection.deselect();
            app.refresh();
            return PSB.json({
                ok: true,
                action: "replace-background",
                mode: resolvedMode,
                color: PSB.parseHex(colorHex).hex,
                layer: String(target.name),
                warnings: warnings,
                before: before,
                state: PSB.buildState({ maxLayers: 120, maxDepth: 4 })
            });
        }

        // Subject mode: intended for a flattened single-layer photo/document.
        if (doc.layers.length !== 1) {
            throw new Error("mode='subject' expects a flattened single-layer document. Flatten a copy first, or pass layerName for a layered file.");
        }
        var layer = PSB.ensurePixelLayer(doc, args.rasterize === true);
        try { doc.selection.deselect(); } catch (e) {}
        PSB.autoCutout();
        var subjectBounds = PSB.selectionBounds(doc);
        if (!subjectBounds) throw new Error("Select Subject produced no selection. The subject may be ambiguous, or this Photoshop build needs UI confirmation.");
        doc.selection.invert();
        if (args.expand !== undefined && Number(args.expand) !== 0) {
            doc.selection.expand(Number(args.expand));
        }
        doc.selection.fill(color, ColorBlendMode.NORMAL, opacity, false);
        doc.selection.deselect();
        app.refresh();
        warnings.push("Subject edges can retain a fringe; inspect them at 100% and consider Select and Mask for production cutouts.");
        return PSB.json({
            ok: true,
            action: "replace-background",
            mode: resolvedMode,
            color: PSB.parseHex(colorHex).hex,
            subjectBounds: subjectBounds,
            layer: String(layer.name),
            warnings: warnings,
            before: before,
            state: PSB.buildState({ maxLayers: 120, maxDepth: 4 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "replace-background", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
