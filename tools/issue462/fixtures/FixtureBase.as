class issue462.FixtureBase {
    public var value:Number;
    public function FixtureBase(value:Number) { this.value = value; }
    public function add(value:Number):Number { return this.value + value; }
}
