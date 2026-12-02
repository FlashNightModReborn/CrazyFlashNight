// CF7 compile loader, protocol 2. Bind one project for the entire invocation.
(function () {
    var root = FLfile.read(fl.configURI + "Commands/flash_project_path.cfg");
    if (!root) throw new Error("CF7 loader: missing project binding");
    root = String(root).replace(/[\r\n]+$/, "");
    if (!/^file:\/\/\/[a-z]\|\//i.test(root) || /[\r\n]/.test(root)) throw new Error("CF7 loader: invalid project binding");
    var source = FLfile.read(root + "/scripts/compile_action.jsfl");
    if (!source || String(source).replace(/^\uFEFF/, "").indexOf("// CF7 compile action, protocol 2.") !== 0)
        throw new Error("CF7 loader: incompatible compile action");
    var cf7CompileBinding = {protocol: 2, projectURI: root};
    eval(source);
}());
