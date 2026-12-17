class issue462.RuntimeFixture {
    static var DEFAULT_PUBLIC:Number = 7;
    private static var SIZE:Number = 128;
    private var position:Number = SIZE - 1;
    private var literal:String = ": Number and : issue462.RuntimeFixture stay in strings";
    public function RuntimeFixture() {}
    public function getPosition():Number { return position; }
    public function getLiteral():String { return literal; }
    public static function choose(value:issue462.RuntimeFixture):Number {
        return value ? RuntimeFixture.DEFAULT_PUBLIC : RuntimeFixture.SIZE;
    }
}
