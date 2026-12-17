import issue462.FixtureBase;
class issue462.FixtureChild extends FixtureBase {
    private static var FixtureBase:Object = {};
    public function FixtureChild(value:Number) { super(value); }
    public function next(value:Number):Number { return super.add(value) + 1; }
}
