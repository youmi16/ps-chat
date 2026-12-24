// description: Fill the current selection or a pixel layer with a solid color.
#include "../lib/psbridge.jsxinc"
(function (args) {
    try {
        args = args || {};
        var doc = PSB.requireDoc(args);
        var color = PSB.solid(args.color || "#FFFFFF");
        if (args.layerName !== undefined && args.layerName !== null) {
            var found = PSB.findLayer(doc, args.layerName);
            if (!found) throw new Error("Layer not found: " + args.layerName);
            doc.activeLayer = found;
        }
        var layer = PSB.ensurePixelLayer(doc, args.rasterize === true);
        var before = {
            activeLayer: String(layer.name),
            selection: PSB.selectionBounds(doc),
            historyCount: Number(doc.historyStates.length)
        };
        var scope = args.scope ? String(args.scope) : (PSB.selectionBounds(doc) ? "selection" : "layer");
        if (scope !== "selection" && scope !== "layer") throw new Error("scope must be 'selection' or 'layer'");
        var opacity = (args.opacity === undefined) ? 100 : Number(args.opacity);
        if (isNaN(opacity) || opacity < 0 || opacity > 100) throw new Error("opacity must be 0-100");
        if (scope === "selection") {
            if (!PSB.selectionBounds(doc)) throw new Error("No active selection to fill.");
            doc.selection.fill(color, ColorBlendMode.NORMAL, opacity, false);
        } else {
            try { doc.selection.deselect(); } catch (e) {}
            doc.selection.selectAll();
            doc.selection.fill(color, ColorBlendMode.NORMAL, opacity, false);
            doc.selection.deselect();
        }
        app.refresh();
        return PSB.json({
            ok: true,
            action: "fill",
            scope: scope,
            color: PSB.parseHex(args.color || "#FFFFFF").hex,
            filledLayer: String(layer.name),
            before: before,
            state: PSB.buildState({ maxLayers: 120, maxDepth: 4 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "fill", error: String(e.message || e), line: Number(e.line || 0) });
    }
})(PSB_ARGS);
