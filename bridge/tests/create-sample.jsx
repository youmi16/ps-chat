// Creates a layered synthetic test image in Photoshop for end-to-end verification.
#include "../lib/psbridge.jsxinc"
(function (args) {
    var oldRuler = app.preferences.rulerUnits;
    var oldDialogs = app.displayDialogs;
    try {
        args = args || {};
        var outDir = String(args.directory || "");
        if (!outDir) throw new Error("directory is required");
        var folder = new Folder(outDir);
        if (!folder.exists) folder.create();
        var baseName = String(args.name || "PS Bridge Sample");
        var psdFile = new File(folder.fsName + "/" + baseName + "-before.psd");
        var pngFile = new File(folder.fsName + "/" + baseName + "-before.png");
        if (psdFile.exists) psdFile.remove();
        if (pngFile.exists) pngFile.remove();

        app.preferences.rulerUnits = Units.PIXELS;
        app.displayDialogs = DialogModes.NO;

        var W = 1200;
        var H = 800;
        var doc = app.documents.add(W, H, 72, baseName, NewDocumentMode.RGB, DocumentFill.WHITE);
        var bg = doc.artLayers[0];
        bg.name = "背景";
        doc.activeLayer = bg;
        doc.selection.selectAll();
        doc.selection.fill(PSB.solid("#9FD3F5"));
        doc.selection.deselect();

        function addLayer(name) {
            var layer = doc.artLayers.add();
            layer.name = name;
            doc.activeLayer = layer;
            return layer;
        }

        function ellipsePoints(cx, cy, rx, ry, count) {
            var pts = [];
            var n = count || 64;
            for (var i = 0; i < n; i++) {
                var a = (Math.PI * 2 * i) / n;
                pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
            }
            return pts;
        }

        function drawEllipse(layer, cx, cy, rx, ry, hex) {
            doc.activeLayer = layer;
            doc.selection.select(ellipsePoints(cx, cy, rx, ry, 72), SelectionType.REPLACE, 0, true);
            doc.selection.fill(PSB.solid(hex));
            doc.selection.deselect();
        }

        function drawPolygon(layer, pts, hex) {
            doc.activeLayer = layer;
            doc.selection.select(pts, SelectionType.REPLACE, 0, true);
            doc.selection.fill(PSB.solid(hex));
            doc.selection.deselect();
        }

        var cloud = addLayer("云朵");
        drawEllipse(cloud, 275, 205, 82, 40, "#F8FCFF");
        drawEllipse(cloud, 340, 190, 95, 52, "#F8FCFF");
        drawEllipse(cloud, 410, 220, 78, 36, "#F8FCFF");

        var sun = addLayer("太阳");
        drawEllipse(sun, 965, 165, 72, 72, "#FFD15C");
        drawEllipse(sun, 965, 165, 48, 48, "#FFE38A");

        var hills = addLayer("远山");
        drawPolygon(hills, [
            [0, 610], [150, 535], [290, 585], [470, 500], [650, 575],
            [820, 520], [1010, 590], [1200, 555], [1200, 800], [0, 800]
        ], "#78B78D");

        var ground = addLayer("草地");
        drawPolygon(ground, [
            [0, 680], [180, 646], [380, 676], [600, 640], [820, 674],
            [1010, 644], [1200, 668], [1200, 800], [0, 800]
        ], "#4F9A70");

        var balloon = addLayer("热气球");
        // Ropes
        drawPolygon(balloon, [[563, 466], [569, 466], [571, 510], [565, 510]], "#6B4A2E");
        drawPolygon(balloon, [[631, 466], [637, 466], [635, 510], [629, 510]], "#6B4A2E");
        // Basket and rim
        drawPolygon(balloon, [[556, 506], [644, 506], [636, 566], [564, 566]], "#8B5A3C");
        drawPolygon(balloon, [[547, 496], [653, 496], [653, 514], [547, 514]], "#5E3C28");
        // Envelope
        drawEllipse(balloon, 600, 320, 128, 156, "#F56B5B");
        drawEllipse(balloon, 600, 312, 72, 151, "#FFB199");
        drawEllipse(balloon, 600, 306, 26, 146, "#FFE0A6");
        // Collar
        drawPolygon(balloon, [[568, 452], [632, 452], [638, 478], [562, 478]], "#D94F3D");
        // A small heart-like mark on the basket (two circles + triangle)
        drawEllipse(balloon, 592, 535, 7, 7, "#FFD7A8");
        drawEllipse(balloon, 604, 535, 7, 7, "#FFD7A8");
        drawPolygon(balloon, [[586, 538], [610, 538], [598, 552]], "#FFD7A8");

        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.embedColorProfile = true;
        opts.annotations = true;
        doc.saveAs(psdFile, opts, false, Extension.LOWERCASE);
        PSB.exportImage(doc, pngFile.fsName, { format: "png", overwrite: true });

        return PSB.json({
            ok: true,
            action: "create-sample",
            documentId: Number(doc.id),
            name: String(doc.name),
            width: W,
            height: H,
            psd: psdFile.fsName,
            png: pngFile.fsName,
            layers: doc.layers.length,
            state: PSB.buildState({ maxLayers: 80, maxDepth: 3 })
        });
    } catch (e) {
        return PSB.json({ ok: false, action: "create-sample", error: String(e.message || e), line: Number(e.line || 0) });
    } finally {
        try { app.preferences.rulerUnits = oldRuler; } catch (e2) {}
        try { app.displayDialogs = oldDialogs; } catch (e3) {}
    }
})(PSB_ARGS);
