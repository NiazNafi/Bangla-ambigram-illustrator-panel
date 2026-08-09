/*
 * Ambigram — ExtendScript host (Illustrator DOM side).
 *
 * Illustrator has no public UXP, so the panel is CEP and all document work
 * happens here in ExtendScript, called from the panel via evalScript.
 *
 * IMPORTANT: ExtendScript is ES3. No let/const, no arrow functions, no JSON,
 * no Array.forEach/map/indexOf. Keep everything ES3 or it silently fails.
 *
 * Every function returns a STRING (evalScript can only return strings).
 * Convention: results are prefixed "OK:" or "ERR:" so the panel can branch.
 */

// ---------- small ES3 helpers ----------

function _join(arr, sep) {
    var s = '';
    for (var i = 0; i < arr.length; i++) { if (i) s += sep; s += arr[i]; }
    return s;
}

function _err(e) {
    return 'ERR: ' + (e && e.message ? e.message : String(e)) +
           (e && e.line ? ' (line ' + e.line + ')' : '');
}

function _has(obj, name) {
    try { return typeof obj[name] !== 'undefined'; } catch (e) { return false; }
}

// ---------- 1. environment probe ----------

function ambProbeEnv() {
    try {
        var out = [];
        out.push('app.name = ' + app.name);
        out.push('app.version = ' + app.version);
        out.push('documents.length = ' + app.documents.length);

        // Which export/import APIs actually exist on this build?
        var docApis = ['exportFile', 'saveAs', 'imageCapture', 'close'];
        var present = [];
        if (app.documents.length > 0) {
            var d = app.activeDocument;
            out.push('activeDocument.name = ' + d.name);
            out.push('artboards.length = ' + d.artboards.length);
            for (var i = 0; i < docApis.length; i++) {
                if (_has(d, docApis[i])) present.push(docApis[i]);
            }
            out.push('doc methods present: ' + _join(present, ', '));
            out.push('groupItems.createFromFile present: ' +
                     (_has(d.groupItems, 'createFromFile') ? 'YES' : 'no'));
            out.push('placedItems present: ' + (_has(d, 'placedItems') ? 'YES' : 'no'));
        } else {
            out.push('(no document open — open one for the full probe)');
        }

        // Global enums the export path needs.
        out.push('ExportType defined: ' + (typeof ExportType !== 'undefined'));
        out.push('ExportOptionsSVG defined: ' + (typeof ExportOptionsSVG !== 'undefined'));
        out.push('SVGFontType defined: ' + (typeof SVGFontType !== 'undefined'));

        // Layer state — a locked/hidden active layer is what breaks placing.
        if (app.documents.length > 0) {
            var d2 = app.activeDocument;
            var active = '';
            try { active = d2.activeLayer.name; } catch (eAL) {}
            out.push('activeLayer: "' + active + '"' +
                     (_canEdit(d2.activeLayer) ? ' (editable)' : ' (LOCKED/HIDDEN - placing will fail here)'));
            out.push('layers (' + d2.layers.length + '):');
            for (var li = 0; li < d2.layers.length && li < 20; li++) {
                var L2 = d2.layers[li];
                var flags = [];
                try { if (L2.locked) flags.push('locked'); } catch (e5) {}
                try { if (!L2.visible) flags.push('hidden'); } catch (e6) {}
                try { if (L2.template) flags.push('template'); } catch (e7) {}
                out.push('  - "' + L2.name + '"' + (flags.length ? ' [' + _join(flags, ',') + ']' : ' [editable]'));
            }
        }
        return 'OK:\n' + _join(out, '\n');
    } catch (e) { return _err(e); }
}

// ---------- panel helpers ----------

/*
 * Just the letters from an amb_<a>_<b> group/layer name, or empty.
 * Returns 'OK:<a>|<b>' or 'OK:' when the name doesn't follow the convention.
 */
function ambGetPairName() {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var sel = app.activeDocument.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected';
        var name = '';
        try { name = sel[0].name; } catch (e1) {}
        if (!name) { try { name = sel[0].parent ? sel[0].parent.name : ''; } catch (e2) {} }
        var m = String(name).match(/^amb_(.+)_(.+)$/);
        return m ? 'OK:' + m[1] + '|' + m[2] : 'OK:';
    } catch (e) { return _err(e); }
}

/*
 * Geometry integrity: how many path items are selected, and how many anchor
 * points do they hold in total? The panel compares this against the exported
 * SVG's path + subpath counts to prove nothing was silently dropped.
 *
 * Counts recursively, because a selected GroupItem or CompoundPathItem contains
 * pathItems that each become a subpath in the SVG.
 */
function _countPaths(item, acc) {
    var tn = item.typename;
    if (tn === 'PathItem') {
        acc.paths++;
        try { acc.points += item.pathPoints.length; } catch (e) {}
        try { if (!item.filled && !item.stroked) acc.invisible++; } catch (e2) {}
    } else if (tn === 'CompoundPathItem') {
        try { for (var i = 0; i < item.pathItems.length; i++) _countPaths(item.pathItems[i], acc); }
        catch (e3) {}
    } else if (tn === 'GroupItem') {
        try { for (var k = 0; k < item.pageItems.length; k++) _countPaths(item.pageItems[k], acc); }
        catch (e4) {}
    } else {
        acc.other++;
    }
    return acc;
}

function ambSelectionStats() {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var sel = app.activeDocument.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected';
        var acc = { paths: 0, points: 0, invisible: 0, other: 0 };
        for (var i = 0; i < sel.length; i++) _countPaths(sel[i], acc);
        return 'OK:selected=' + sel.length + ';paths=' + acc.paths +
               ';points=' + acc.points + ';invisible=' + acc.invisible +
               ';other=' + acc.other;
    } catch (e) { return _err(e); }
}

// ---------- 2. selection probe ----------

function ambProbeSelection() {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var doc = app.activeDocument;
        var sel = doc.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected — select your glyph pair group';

        var out = [];
        out.push('selection.length = ' + sel.length);
        for (var i = 0; i < sel.length && i < 10; i++) {
            var it = sel[i];
            var nm = '';
            try { nm = it.name; } catch (e) { nm = '(no name)'; }
            var pn = '';
            try { pn = it.parent ? it.parent.name : ''; } catch (e) { pn = ''; }
            out.push('  [' + i + '] typename=' + it.typename +
                     ' name="' + nm + '" parent="' + pn + '"' +
                     ' bounds=' + _join(it.visibleBounds, ','));
        }
        // The amb_<a>_<b> naming convention that skips the prompt.
        var name = '';
        try { name = sel[0].name || (sel[0].parent ? sel[0].parent.name : ''); } catch (e) {}
        var m = String(name).match(/^amb_(.+)_(.+)$/);
        out.push(m ? 'amb match: a=' + m[1] + ' b=' + m[2]
                   : 'amb match: none (name "' + name + '" -> panel will prompt)');
        return 'OK:\n' + _join(out, '\n');
    } catch (e) { return _err(e); }
}

// ---------- 3. export selection as SVG ----------

// Union of visibleBounds for an array of page items -> [left, top, right, bottom].
function _unionBounds(items) {
    var l = null, t = null, r = null, b = null;
    for (var i = 0; i < items.length; i++) {
        var vb = items[i].visibleBounds; // [left, top, right, bottom], y up
        if (l === null || vb[0] < l) l = vb[0];
        if (t === null || vb[1] > t) t = vb[1];
        if (r === null || vb[2] > r) r = vb[2];
        if (b === null || vb[3] < b) b = vb[3];
    }
    return [l, t, r, b];
}

/*
 * Illustrator has no "export selection as SVG" call. The reliable route is:
 * duplicate the items into a temp document, fit the artboard to them, export
 * that document, read the file back, close the temp doc without saving.
 *
 * Shared by every export path and by both formats, so there is exactly one copy
 * of the temp-document dance. `kind` is 'svg' or 'png'; `maxPx` caps the PNG's
 * pixel width (ignored for SVG).
 *
 * Returns 'OK:<payload>' where payload is SVG source or base64 PNG bytes.
 */
function _exportItems(items, kind, maxPx) {
    var tmpDoc = null;
    try {
        if (!items || !items.length) return 'ERR: nothing to export';

        var srcBounds = _unionBounds(items);
        var w = srcBounds[2] - srcBounds[0];
        var h = srcBounds[1] - srcBounds[3];
        if (w <= 0) w = 100;
        if (h <= 0) h = 100;

        tmpDoc = app.documents.add(DocumentColorSpace.RGB, w, h);

        // Copy each item across.
        var copied = [];
        for (var i = 0; i < items.length; i++) {
            copied.push(items[i].duplicate(tmpDoc.layers[0], ElementPlacement.PLACEATEND));
        }

        // Fit artboard to the art so the SVG viewBox / PNG frame isn't clipped.
        var artW = w;
        try {
            var nb = _unionBounds(copied);
            tmpDoc.artboards[0].artboardRect = [nb[0], nb[1], nb[2], nb[3]];
            artW = nb[2] - nb[0];
        } catch (eArt) { /* non-fatal: viewBox may be looser */ }

        var payload;
        if (kind === 'png') {
            payload = _exportPng(tmpDoc, artW, maxPx);
        } else {
            payload = _exportSvg(tmpDoc);
        }

        tmpDoc.close(SaveOptions.DONOTSAVECHANGES);
        tmpDoc = null;

        if (payload === null) return 'ERR: export produced no file';
        return 'OK:' + payload;
    } catch (e) {
        if (tmpDoc) { try { tmpDoc.close(SaveOptions.DONOTSAVECHANGES); } catch (e2) {} }
        return _err(e);
    }
}

/*
 * KEEPING THE PRE-OUTLINE STROKE WAS TRIED HERE AND REVERTED — it hung Illustrator.
 *
 * The attempt saved the selection as a native .ai and ran Outline Stroke on a copy,
 * so a variable-width stroke could be kept alongside the outlined geometry. Two
 * things in it block Illustrator's main thread long enough to look like a freeze:
 *
 *   - _base64 below is an ES3 character loop. It is fine for the small PNG it was
 *     written for and pathological for a whole .ai, which is one to two orders of
 *     magnitude larger.
 *   - executeMenuCommand was tried against several candidate ids for Outline
 *     Stroke, there being no scripting API for it. An id this build does not
 *     recognise does not reliably fail fast.
 *
 * A second attempt would need the file to cross as a FILE — written somewhere the
 * Node service can read — rather than base64 through evalScript, and would need the
 * outline command confirmed on the actual build before it runs inside a save.
 */

// Export tmpDoc as SVG and return the source, or null if no file appeared.
function _exportSvg(tmpDoc) {
    var f = new File(Folder.temp.fsName + '/ambigram_export.svg');

    var opts = new ExportOptionsSVG();
    // Outline fonts so letterforms stay real vectors (critical: the library
    // stores geometry, not text that depends on a font being installed).
    try { opts.fontType = SVGFontType.OUTLINEFONT; } catch (e1) {}
    try { opts.embedRasterImages = true; } catch (e2) {}
    try { opts.coordinatePrecision = 5; } catch (e3) {}
    try { opts.preserveEditability = false; } catch (e4) {}

    tmpDoc.exportFile(f, ExportType.SVG, opts);
    if (!f.exists) return null;
    f.encoding = 'UTF-8';
    f.open('r');
    var svg = f.read();
    f.close();
    return svg;
}

/*
 * Export tmpDoc as PNG24 and return the bytes base64-encoded.
 *
 * base64 because evalScript can only hand the panel a string — there is no file
 * channel back. That also sidesteps the portable build's virtualised temp folder,
 * which the Node service (running outside the sandbox) could not read anyway.
 *
 * White background rather than transparency: these images get eyeballed in a
 * sheet, and black letterforms on transparency disappear in any dark viewer.
 */
function _exportPng(tmpDoc, artWidthPts, maxPx) {
    var f = new File(Folder.temp.fsName + '/ambigram_export.png');

    var cap = maxPx ? Number(maxPx) : 600;
    if (!(cap > 0)) cap = 600;
    // 100% scale renders 1px per point; scale to land on the requested width.
    var scale = (cap / (artWidthPts || cap)) * 100;
    if (scale > 800) scale = 800;
    if (scale < 4) scale = 4;

    var opts = new ExportOptionsPNG24();
    try { opts.artBoardClipping = true; } catch (e1) {}
    try { opts.horizontalScale = scale; } catch (e2) {}
    try { opts.verticalScale = scale; } catch (e3) {}
    try { opts.transparency = false; } catch (e4) {}
    try { opts.antiAliasing = true; } catch (e5) {}

    tmpDoc.exportFile(f, ExportType.PNG24, opts);
    if (!f.exists) return null;

    f.encoding = 'BINARY';
    f.open('r');
    var bin = f.read();
    f.close();
    return _base64(bin);
}

// ES3 base64. No btoa in ExtendScript, and the PNG has to cross as a string.
var _B64CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function _base64(bin) {
    var out = [], i = 0, n = bin.length;
    while (i < n) {
        var c1 = bin.charCodeAt(i++) & 0xff;
        var has2 = i < n, c2 = has2 ? (bin.charCodeAt(i++) & 0xff) : 0;
        var has3 = i < n, c3 = has3 ? (bin.charCodeAt(i++) & 0xff) : 0;
        out.push(_B64CHARS.charAt(c1 >> 2));
        out.push(_B64CHARS.charAt(((c1 & 3) << 4) | (c2 >> 4)));
        out.push(has2 ? _B64CHARS.charAt(((c2 & 15) << 2) | (c3 >> 6)) : '=');
        out.push(has3 ? _B64CHARS.charAt(c3 & 63) : '=');
    }
    return _join(out, '');
}

function ambExportSelectionSVG() {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var sel = app.activeDocument.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected';
        return _exportItems(sel, 'svg');
    } catch (e) { return _err(e); }
}

// ---------- 3a. the selection as one finished ambigram word ----------

/*
 * A finished word saves from the SELECTION, exactly like a pair — so it reuses the
 * export route already proven on this build, and needs no layer naming
 * convention, no locked/hidden-layer handling and no hasSelectedArtwork.
 *
 * Only the format is new: the same temp document, exported as PNG24.
 */
function ambExportSelectionPNG(maxPx) {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var sel = app.activeDocument.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected';
        return _exportItems(sel, 'png', maxPx);
    } catch (e) { return _err(e); }
}

/*
 * A name to prefill the word field from: the selected item's own name, else the
 * layer it sits on. Both are conveniences — the panel's field is the authority,
 * and either line may come back empty.
 *
 * Two lines rather than key=value, because a name can legitimately contain the
 * ';' and '=' that the panel's stats parser splits on.
 */
function ambSelectionName() {
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var sel = app.activeDocument.selection;
        if (!sel || !sel.length) return 'ERR: nothing selected';

        var name = '';
        try { name = sel[0].name || ''; } catch (e1) {}
        var layerName = '';
        try { layerName = sel[0].layer ? sel[0].layer.name : ''; } catch (e2) {}
        return 'OK:' + name + '\n' + layerName;
    } catch (e) { return _err(e); }
}

// ---------- 4. place SVG back on the artboard ----------

/*
 * Find a layer we're actually allowed to draw into.
 *
 * createFromFile() targets the ACTIVE layer, and Illustrator throws
 * "Target layer cannot be modified" if it's locked, hidden, or a template.
 * Confirmed on Illustrator 30.6: createFromFile() IGNORES activeLayer and
 * always targets the topmost layer, so if that one is locked or hidden the call
 * throws regardless of which layer you selected. Setting activeLayer doesn't
 * help. So instead of vetting a layer up front we clear every lock, let
 * createFromFile land wherever it insists, move the group to the layer the user
 * actually chose, then put every layer's lock/visibility back exactly as it was.
 */

// Depth-first list of all layers and sublayers with their current state.
function _snapshotLayers(container, acc) {
    var list = null;
    try { list = container.layers; } catch (e0) { return acc; }
    if (!list) return acc;
    for (var i = 0; i < list.length; i++) {
        var L = list[i];
        var rec = { layer: L, locked: false, visible: true };
        try { rec.locked = L.locked; } catch (e1) {}
        try { rec.visible = L.visible; } catch (e2) {}
        acc.push(rec);
        _snapshotLayers(L, acc);        // sublayers count too
    }
    return acc;
}

// Clear locks/hiding everywhere, returning the snapshot needed to undo it.
function _unlockAllLayers(doc) {
    var snap = _snapshotLayers(doc, []);
    // Parents first: a locked parent keeps its children unwritable.
    for (var i = 0; i < snap.length; i++) {
        try { if (snap[i].layer.locked) snap[i].layer.locked = false; } catch (e1) {}
        try { if (!snap[i].layer.visible) snap[i].layer.visible = true; } catch (e2) {}
    }
    return snap;
}

// Put it all back. Children first, and visibility before locking, since a
// locked layer won't accept a visibility change.
function _restoreLayers(snap) {
    if (!snap) return;
    for (var i = snap.length - 1; i >= 0; i--) {
        try { snap[i].layer.visible = snap[i].visible; } catch (e1) {}
        try { snap[i].layer.locked = snap[i].locked; } catch (e2) {}
    }
}

function _canEdit(L) {
    try {
        if (L.locked || !L.visible) return false;
        // Template layers are non-editable even when they look unlocked.
        if (L.template) return false;
    } catch (e) { return false; }
    return true;
}

/*
 * Write the SVG to a temp file and import it as a group named amb_<a>_<b>, into
 * the layer the user has ACTIVE.
 *
 * Why this is fiddly (verified on Illustrator 30.6): doc.groupItems is a
 * DOCUMENT-level collection, and creating through it inserts at the document's
 * default insertion point — layers[0], the TOP layer — ignoring activeLayer
 * completely. So with a middle layer active and the top layer locked, the call
 * throws "Target layer cannot be modified" about a layer the user never picked.
 *
 * Fix: create through the destination LAYER's own groupItems collection, which
 * respects the layer. Only if that route is unavailable do we fall back to the
 * document-level call, temporarily clearing locks so it can't be refused, then
 * move the group where it belongs. Any lock/visibility we change is restored.
 *
 * `rotateDeg` places it turned — 180 for the flipped reading of a pair or word.
 * Done here with the DOM's own rotate() rather than by rewriting the SVG, so the
 * geometry is Illustrator's own transform and nothing is re-parsed or re-rounded.
 */
function ambPlaceSVG(svg, groupName, rotateDeg) {
    var snapshot = null;
    var dest = null, destWasLocked = false, destWasHidden = false;
    try {
        if (app.documents.length === 0) return 'ERR: no document open';
        var doc = app.activeDocument;

        // Destination is whatever layer the user selected; fall back to the top.
        try { dest = doc.activeLayer; } catch (eA) {}
        if (!dest) { try { dest = doc.layers[0]; } catch (eB) {} }
        if (!dest) return 'ERR: document has no layers';
        var destName = 'unknown';
        try { destName = dest.name; } catch (eC0) {}

        var f = new File(Folder.temp.fsName + '/ambigram_place.svg');
        f.encoding = 'UTF-8';
        f.open('w');
        f.write(svg);
        f.close();

        // The destination itself must be writable. Remember what we changed.
        try { if (dest.locked) { destWasLocked = true; dest.locked = false; } } catch (eD) {}
        try { if (!dest.visible) { destWasHidden = true; dest.visible = true; } } catch (eE) {}

        var g = null, route = '';

        // Preferred route: the layer's own collection, so activeLayer is honoured.
        try {
            if (dest.groupItems && _has(dest.groupItems, 'createFromFile')) {
                g = dest.groupItems.createFromFile(f);
                route = 'layer.groupItems';
            }
        } catch (eLayer) { g = null; }

        // Fallback: document-level create targets the top layer, so clear locks
        // first, then move the group down into the chosen layer.
        if (!g) {
            if (!_has(doc.groupItems, 'createFromFile')) {
                return 'ERR: groupItems.createFromFile unavailable on this build';
            }
            snapshot = _unlockAllLayers(doc);
            g = doc.groupItems.createFromFile(f);
            route = 'doc.groupItems+move';
            try { g.move(dest, ElementPlacement.PLACEATBEGINNING); } catch (eM) {}
        }

        if (groupName) { try { g.name = groupName; } catch (eN) {} }

        // Turn it BEFORE centring: rotate() works about the item's own centre, but
        // its bounding box changes, so centring afterwards is what actually lands
        // it on the artboard middle.
        var turned = Number(rotateDeg) || 0;
        if (turned) { try { g.rotate(turned); } catch (eR) { turned = 0; } }

        // Center on the active artboard so it never lands off-screen.
        try {
            var ab = doc.artboards[doc.artboards.getActiveArtboardIndex()].artboardRect;
            var cx = (ab[0] + ab[2]) / 2, cy = (ab[1] + ab[3]) / 2;
            var vb = g.visibleBounds;
            g.translate(cx - (vb[0] + vb[2]) / 2, cy - (vb[1] + vb[3]) / 2);
        } catch (eC) {}

        // Select it so it can be nudged into place immediately.
        try { doc.selection = null; g.selected = true; } catch (eSel) {}

        // Report where it actually landed, not where we hoped.
        var landed = destName;
        try { landed = g.layer.name; } catch (eLn) {}
        return 'OK: placed "' + (groupName || g.name) + '" on layer "' + landed + '"' +
               (landed !== destName ? ' [wanted "' + destName + '"]' : '') +
               (turned ? ' rotated ' + turned + '°' : '') +
               ' via ' + route;
    } catch (e) {
        return _err(e);
    } finally {
        // Put back anything we touched, whether or not it worked.
        _restoreLayers(snapshot);
        if (dest) {
            try { if (destWasHidden) dest.visible = false; } catch (eR1) {}
            try { if (destWasLocked) dest.locked = true; } catch (eR2) {}
        }
    }
}
