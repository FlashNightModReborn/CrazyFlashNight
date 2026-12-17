// Pitch is measured in degrees in the action's left-facing bind space.
t600StepPitch = function(r:Object, goal:Number, age:Number):Void {
    goal = age < 5 ? 0 : Math.max(-12, Math.min(36, goal));
    var error:Number = goal - r.pitch;
    var wanted:Number = Math.max(-1.25, Math.min(1.25, error * 0.28));
    r.speed += Math.max(-0.22, Math.min(0.22, wanted - r.speed));
    if (r.speed*error >= 0 && Math.abs(r.speed) > Math.abs(error)) r.speed = error;
    r.pitch = Math.max(-12, Math.min(36, r.pitch + r.speed));
};

// Several libraries export different drawings under the same equipment linkage.
// In gun-local pixels these are original marker X/Y followed by the visible outlet X/Y.
t600G36Exits = [[186.1,-41.15,207.55,-28.9], [209.1,-32.15,208.5,-30.85],
                [143.1,-47.15,161.5,-40.85], [172.1,-38.15,183.85,-34.15]];
t600MuzzleExits = {G36:t600G36Exits, M1911:[[67.9,-25.2,75,-25.2]], M134:[[320.5,38.25,335,50.65]]};
t600MuzzleExits["战术版AK200"] = [[285.9,-30.5,289.35,-30.15]];
t600MuzzleExits["战术版FIM92"] = [[236.7,-58.45,242.65,-56.65]];
t600MuzzleExits["钛合金P90"] = [[166.15,-30.15,166.35,-25.35]];

t600SetMuzzle = function(tip:MovieClip, exits:Array):Void {
    for (var i:Number = 0; i < exits.length; i++) {
        var p:Array = exits[i];
        if (Math.abs(tip._x-p[0]) < 0.15 && Math.abs(tip._y-p[1]) < 0.15) {
            tip._x = p[2];
            tip._y = p[3];
            return;
        }
    }
};


// Both rigs face left in man space. Layer rotations use absolute bind space, never accumulated deltas.
// Carry the neck with the chest and let the breastplate settle more slowly than the head.
// The T700 flexes and settles more quickly, independently of the aiming solver.
var tightFollow:Boolean = this._parent.兵种 == "敌人-终结者T700";
this.headResponse = tightFollow ? 0.64 : 0.48;
this.chestResponse = tightFollow ? 0.36 : 0.23;
t600Look = function(body:MovieClip, pitch:Number):Void {
    if (this.lookAngle == undefined) this.lookAngle = this.chestAngle = 0;
    this.lookAngle += (pitch - this.lookAngle) * this.headResponse;
    this.chestAngle += (this.lookAngle - this.chestAngle) * this.chestResponse;
    var a:Number = -this.chestAngle * 0.075 * Math.PI / 180;
    var c:Number = Math.cos(a), s:Number = Math.sin(a);
    var chest:flash.geom.Matrix = new flash.geom.Matrix(c,s,-s,c,72*(1-c)+57*s,57*(1-c)-72*s);
    body.lookChest.transform.matrix = chest;
    a = -this.lookAngle * 0.31 * Math.PI / 180;
    c = Math.cos(a);
    s = Math.sin(a);
    var head:flash.geom.Matrix = new flash.geom.Matrix(c,s,-s,c,67*(1-c)+24*s,24*(1-c)-67*s);
    head.concat(chest);
    body.lookHead.transform.matrix = head;
};
