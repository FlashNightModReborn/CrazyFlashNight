// Class-bound callbacks are intentional; a property onLoad after attach is not equivalent.
dynamic class cfn503.Probe extends MovieClip {
    public function Probe() {
        if (_root.__cfn503Probe != undefined) {
            _root.__cfn503Probe.onConstruct(this);
        }
    }
    public function onLoad():Void {
        if (_root.__cfn503Probe != undefined) {
            _root.__cfn503Probe.onCallback(this, "class_load");
        }
    }
    public function onUnload():Void {
        if (_root.__cfn503Probe != undefined) {
            _root.__cfn503Probe.onCallback(this, "class_unload");
        }
    }
}
