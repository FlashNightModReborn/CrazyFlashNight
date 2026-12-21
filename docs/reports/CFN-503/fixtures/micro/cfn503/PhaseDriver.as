// Only the load-phase case uses this class-bound callback; no gameplay timer.
dynamic class cfn503.PhaseDriver extends MovieClip {
    public var __driveContext:Object;
    public function PhaseDriver() {}
    public function onLoad():Void {
        if (_root.__cfn503Probe != undefined) {
            _root.__cfn503Probe.driveLoad(this.__driveContext);
        }
    }
}
