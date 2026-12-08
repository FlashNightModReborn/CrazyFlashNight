// Run this prepared copy in CS6 with Commands > Run Command.
(function () {
    var directory = fl.scriptURI.substring(0, fl.scriptURI.lastIndexOf("/") + 1);
    var target = directory + "NativeInput/NativeInput.xfl";
    var report = directory + "native-report.txt";
    var log = [];

    function normalized(uri) {
        return decodeURI(String(uri)).replace(/\\/g, "/")
            .replace(/^file:\/\/\/([A-Za-z])\|/, "file:///$1:").toLowerCase();
    }

    function describe(timeline) {
        var labels = [], interfaces = [], hidden = [], masks = 0;
        for (var i = 0; i < timeline.layers.length; i++) {
            var layer = timeline.layers[i];
            if (layer.layerType === "mask") masks++;
            if (!layer.visible) hidden.push(layer.name);
            for (var j = 0; j < layer.frames.length; j++) {
                var frame = layer.frames[j];
                if (!frame || frame.startFrame !== j) continue;
                if (frame.name) labels.push(j + ":" + frame.name);
                for (var k = 0; k < frame.elements.length; k++) {
                    var element = frame.elements[k];
                    if (element.elementType === "instance" && element.name && element.libraryItem) {
                        interfaces.push(j + ":" + element.name + ":" + element.libraryItem.name);
                    }
                }
            }
        }
        labels.sort();
        interfaces.sort();
        hidden.sort();
        return [String(timeline.frameCount), String(masks), labels.join(";"), interfaces.join(";"), hidden.join(";")];
    }

    try {
        var input = String(FLfile.read(directory + "native-input.tsv") || "")
            .replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
        var header = input.shift().split("\t");
        if (header[0] !== "CF7_SAM4_1" || header.length !== 3 || !input.length) {
            throw new Error("Invalid prepared native input");
        }
        log.push("RUN " + header[1], "INPUT " + header[2]);
        FLfile.write(report, log.join("\n"));
        var doc = fl.getDocumentDOM();
        if (!doc || normalized(doc.pathURI) !== normalized(target)) doc = fl.openDocument(target);
        if (!doc || normalized(doc.pathURI) !== normalized(target)) throw new Error("Wrong native document");
        var items = doc.library.items, indexed = {};
        for (var i = 0; i < items.length; i++) {
            if (items[i].itemType === "movie clip" || items[i].itemType === "graphic") {
                indexed[items[i].name] = items[i];
            }
        }
        var exports = 0, masks = 0;
        for (var row = 0; row < input.length; row++) {
            var expected = input[row].split("\t");
            if (expected.length !== 8) throw new Error("Invalid symbol row " + (row + 1));
            var item = indexed[expected[0]];
            if (!item || item.itemType !== expected[1]) throw new Error("Missing symbol " + expected[0]);
            var linkage = item.linkageExportForAS ? item.linkageIdentifier : "-";
            if (linkage !== expected[2]) throw new Error("Export mismatch " + expected[0]);
            if (linkage !== "-") exports++;
            var actual = describe(item.timeline);
            for (var column = 0; column < actual.length; column++) {
                if (actual[column] !== expected[column + 3]) {
                    throw new Error("Timeline mismatch " + expected[0] + " field " + column +
                                    " expected [" + expected[column + 3] + "] actual [" + actual[column] + "]");
                }
            }
            masks += Number(actual[1]);
        }
        if (exports !== 18) throw new Error("Expected 18 exports");
        doc.selectNone();
        if (!fl.saveDocument(doc)) throw new Error("Native XFL save failed");
        log.push("SAVED " + doc.pathURI, "SYMBOLS " + input.length, "EXPORTS " + exports,
                 "MASKS " + masks, "COMPLETE");
        if (!FLfile.write(report, log.join("\n"))) throw new Error("Could not write native report");
        fl.trace(log.join("\n"));
    } catch (error) {
        log.push("ERROR " + error);
        FLfile.write(report, log.join("\n"));
        throw error;
    }
})();
