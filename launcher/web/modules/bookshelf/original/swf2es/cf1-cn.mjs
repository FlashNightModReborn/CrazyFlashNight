export default function (rt) {
const V = rt.version(5);
return [
[function (cx) {
const st = cx.st;
V.getUrl(cx, "FSCommand:allowscale", "false");
V.getUrl(cx, "FSCommand:showmenu", "false");
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["byteloaded", "_root", "getBytesLoaded", "bytetotal", "getBytesTotal", "loaded", "t", "percent", "%  ( ", " K / ", " K )", "\x0d\u00cf\u00c2\u00d4\u00d8\u00cb\u00d9\u00b6\u00c8\u00a3\u00ba", " K/s", "load_bar", "gotoAndStop", "timeloaded", "timeremain", "'", "\"", "downloadtime", "\u00d2\u00d1\u00d3\u00c3\u00ca\u00b1\u00bc\u00e4\u00a3\u00ba", "\x0d", "\u00ca\u00a3\u00d3\u00e0\u00ca\u00b1\u00bc\u00e4\u00a3\u00ba"]);
st.push("byteloaded", 0);
st.push(V.getVariable(cx, "_root"));
st.push("getBytesLoaded");
V.callMethod(cx);
V.setVariable(cx, st.pop(), st.pop());
st.push("bytetotal", 0);
st.push(V.getVariable(cx, "_root"));
st.push("getBytesTotal");
V.callMethod(cx);
V.setVariable(cx, st.pop(), st.pop());
st.push("loaded");
st.push(V.getVariable(cx, "byteloaded"));
st.push(V.divide(V.getVariable(cx, "bytetotal"), st.pop()));
V.setVariable(cx, V.toInteger(V.multiply(100, st.pop())), st.pop());
st.push("t");
V.setVariable(cx, V.getTime(cx), st.pop());
st.push("percent");
st.push(V.getVariable(cx, "loaded"));
st.push(V.add2("%  ( ", st.pop()));
st.push(V.getVariable(cx, "byteloaded"));
st.push(V.add2(V.toInteger(V.divide(1000, st.pop())), st.pop()));
st.push(V.add2(" K / ", st.pop()));
st.push(V.getVariable(cx, "bytetotal"));
st.push(V.add2(V.toInteger(V.divide(1000, st.pop())), st.pop()));
V.setVariable(cx, V.add2(" K )", st.pop()), st.pop());
st.push("percent");
st.push(V.getVariable(cx, "percent"));
st.push(V.add2("\x0d\u00cf\u00c2\u00d4\u00d8\u00cb\u00d9\u00b6\u00c8\u00a3\u00ba", st.pop()));
st.push(V.getVariable(cx, "byteloaded"));
st.push(V.divide(V.getVariable(cx, "t"), st.pop()));
st.push(V.toInteger(V.multiply(100, st.pop())));
st.push(V.add2(V.divide(100, st.pop()), st.pop()));
V.setVariable(cx, V.add2(" K/s", st.pop()), st.pop());
st.push(V.getVariable(cx, "loaded"));
st.push(1);
st.push(V.getVariable(cx, "load_bar"));
st.push("gotoAndStop");
V.callMethod(cx);
st.pop();
st.push("timeloaded");
st.push(V.getVariable(cx, "t"));
V.setVariable(cx, V.toInteger(V.divide(1000, st.pop())), st.pop());
st.push("timeremain");
st.push(V.getVariable(cx, "timeloaded"));
st.push(V.getVariable(cx, "bytetotal"));
st.push(V.multiply(V.subtract(V.getVariable(cx, "byteloaded"), st.pop()), st.pop()));
V.setVariable(cx, V.toInteger(V.divide(V.getVariable(cx, "byteloaded"), st.pop())), st.pop());
st.push("timeremain");
st.push(V.getVariable(cx, "timeremain"));
st.push(V.toInteger(V.divide(60, st.pop())));
st.push(V.add2("'", st.pop()));
st.push(V.getVariable(cx, "timeremain"));
st.push(V.add2(V.toInteger(V.modulo(60, st.pop())), st.pop()));
V.setVariable(cx, V.add2("\"", st.pop()), st.pop());
st.push("timeloaded");
st.push(V.getVariable(cx, "timeloaded"));
st.push(V.toInteger(V.divide(60, st.pop())));
st.push(V.add2("'", st.pop()));
st.push(V.getVariable(cx, "timeloaded"));
st.push(V.add2(V.toInteger(V.modulo(60, st.pop())), st.pop()));
V.setVariable(cx, V.add2("\"", st.pop()), st.pop());
st.push("downloadtime", "\u00d2\u00d1\u00d3\u00c3\u00ca\u00b1\u00bc\u00e4\u00a3\u00ba");
st.push(V.add2(V.getVariable(cx, "timeloaded"), st.pop()));
st.push(V.add2("\x0d", st.pop()));
st.push(V.add2("\u00ca\u00a3\u00d3\u00e0\u00ca\u00b1\u00bc\u00e4\u00a3\u00ba", st.pop()));
V.setVariable(cx, V.add2(V.getVariable(cx, "timeremain"), st.pop()), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
st.push(V.getVariable(cx, "byteloaded"));
if (V.toBoolean(V.not(V.equals2(V.getVariable(cx, "bytetotal"), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 14);
V.play(cx);
b = 3; continue;
case 2:
V.gotoFrame(cx, 1);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 35);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.nextFrame(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 81);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["abc"]);
st.push("abc");
V.setVariable(cx, V.randomNumber(cx, 20), st.pop());
st.push(V.getVariable(cx, "abc"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["abc"]);
st.push("abc");
V.setVariable(cx, V.randomNumber(cx, 3), st.pop());
st.push(V.getVariable(cx, "abc"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
st.push(V.getVariable(cx, "_root"));
V.gotoFrame2(cx, V.getMember(cx, "dao", st.pop()), false, 0);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
st.push(V.getVariable(cx, "_root"));
V.gotoFrame2(cx, V.getMember(cx, "dao", st.pop()), false, 0);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 58);
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["Key", "isDown", "_parent"]);
st.push(82, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 23);
V.play(cx);
V.setTarget(cx, "");
case 2:
st.push(69, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 30);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["Key", "isDown", "_parent"]);
st.push(82, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 23);
V.play(cx);
V.setTarget(cx, "");
case 2:
st.push(69, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 30);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 0, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["key", "left", "isdown", "right", "up", "down"]);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "left", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "right", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "up", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "down", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["key", "left", "isdown", "right", "up", "down"]);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "left", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "right", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "up", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "down", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["key", "left", "isdown", "right", "up", "down"]);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "left", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "right", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "up", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "down", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["key", "left", "isdown", "right", "up", "down"]);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "left", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "right", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "up", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "down", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["key", "left", "isdown", "right", "up", "down"]);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "left", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "right", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "up", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "key"));
st.push(V.getMember(cx, "down", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "key"));
st.push("isdown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 0);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 2);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 1, st.pop(), st.pop());
V.setTarget(cx, "life");
V.nextFrame(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "gameover", "again"]);
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "gameover", st.pop()));
V.gotoFrame(cx, 1);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_root"));
st.push("again");
V.setMember(cx, 0, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "again", st.pop()));
if (V.toBoolean(V.not(V.equals2(1, st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 0);
V.play(cx);
b = 3; continue;
case 2:
V.gotoFrame(cx, 135);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.nextFrame(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.toggleQuality(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 29);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 9);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 19);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 39);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("dao");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("dao");
V.setMember(cx, 2, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("dao");
V.setMember(cx, 3, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("dao");
V.setMember(cx, 4, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.prevFrame(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "music", st.pop()));
V.gotoFrame(cx, 0);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "music", st.pop()));
V.gotoFrame(cx, 3);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "music", st.pop()));
V.gotoFrame(cx, 2);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "music", st.pop()));
V.gotoFrame(cx, 1);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
V.setTarget2(cx, V.getMember(cx, "music", st.pop()));
V.gotoFrame(cx, 9);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 224);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 312);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "fight", "dao"]);
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 0, st.pop(), st.pop());
st.push(V.getVariable(cx, "_root"));
st.push("dao");
V.setMember(cx, 1, st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case -1:
return cx.ret;
case 0:
V.constantPool(cx, ["_root:fight", "Key", "isDown", "this", "gotoAndStop"]);
st.push(V.getVariable(cx, "_root:fight"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 17; continue; }
case 1:
st.push(39, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 6; continue; }
case 2:
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
if (V.toBoolean(V.not(V.less2(200, st.pop())))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "this"));
st.push(0);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
V.setProperty(cx, V.add2(10, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "this"));
if (!V.with(cx, st.pop(), 5, 6)) { b = 6; continue; }
case 5:
st.push(2, 1, "gotoAndStop");
V.callFunction(cx);
st.pop();
case 6:
st.push(37, 1, "Key");
V.scopes(cx, 6);
st.push(V.getVariable(cx, st.pop()));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = V.leave(cx, 11); continue; }
case 7:
st.push(-100);
st.push(V.getVariable(cx, "this"));
if (V.toBoolean(V.not(V.less2(V.getProperty(cx, 0, st.pop()), st.pop())))) { b = 9; continue; }
case 8:
st.push(V.getVariable(cx, "this"));
st.push(0);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
V.setProperty(cx, V.subtract(10, st.pop()), st.pop(), st.pop());
case 9:
st.push(V.getVariable(cx, "this"));
if (!V.with(cx, st.pop(), 10, 11)) { b = 11; continue; }
case 10:
st.push(1, 1, "gotoAndStop");
V.callFunction(cx);
st.pop();
case 11:
st.push(40, 1, "Key");
V.scopes(cx, 11);
st.push(V.getVariable(cx, st.pop()));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = V.leave(cx, 14); continue; }
case 12:
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
if (V.toBoolean(V.not(V.less2(400, st.pop())))) { b = 14; continue; }
case 13:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 14:
st.push(38, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 17; continue; }
case 15:
st.push(350);
st.push(V.getVariable(cx, "this"));
if (V.toBoolean(V.not(V.less2(V.getProperty(cx, 1, st.pop()), st.pop())))) { b = 17; continue; }
case 16:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 17:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["x", "_parent"]);
st.push("x");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "x"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 3);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["x", "_parent"]);
st.push("x");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "x"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 0);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("kill");
V.setMember(cx, 0, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_root", "kill", "go"]);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "kill", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getVariable(cx, "kill"), st.pop()))))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 1, st.pop(), st.pop());
case 2:
V.gotoFrame(cx, 1);
V.play(cx);
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("kill");
V.setVariable(cx, 0, st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent"]);
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "_parent", st.pop()));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent"]);
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "_parent", st.pop()));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent"]);
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "_parent", st.pop()));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent"]);
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "_parent", st.pop()));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent"]);
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "_parent", st.pop()));
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_root", "go", "boy", "this", "hitTest", "Key", "isDown", "_parent", "b", "fight"]);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "go", st.pop()));
if (V.toBoolean(V.not(V.equals2(1, st.pop())))) { b = 3; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("hitTest");
V.callMethod(cx);
st.push(39, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(V.and(st.pop(), st.pop())))) { b = 3; continue; }
case 2:
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "b", st.pop()));
V.nextFrame(cx);
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 1, st.pop(), st.pop());
V.setTarget(cx, "");
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.getUrl(cx, "http://wwwbbs.chinaren.com/board_main.php3?s=0&bid=1942266", "_blank");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_parent", "", "_root", "boy", "mianban", "gameover"]);
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 14);
st.push("");
st.push(V.getVariable(cx, "_root"));
V.getUrl2(cx, V.getMember(cx, "boy", st.pop()), st.pop(), 64);
st.push("");
st.push(V.getVariable(cx, "_root"));
V.getUrl2(cx, V.getMember(cx, "mianban", st.pop()), st.pop(), 64);
st.push("");
st.push(V.getVariable(cx, "_root"));
V.getUrl2(cx, V.getMember(cx, "gameover", st.pop()), st.pop(), 64);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("again");
V.setMember(cx, 1, st.pop(), st.pop());
V.gotoFrame(cx, 0);
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["this", "1", "swapDepths"]);
st.push("this", 7);
V.setProperty(cx, "1", st.pop(), st.pop());
st.push(15000, 1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "fight", "dao"]);
st.push(V.getVariable(cx, "_root"));
st.push("fight");
V.setMember(cx, 0, st.pop(), st.pop());
st.push(V.getVariable(cx, "_root"));
st.push("dao");
st.push(V.randomNumber(cx, 4));
V.setMember(cx, V.add2(1, st.pop()), st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case -1:
return cx.ret;
case 0:
V.constantPool(cx, ["this", "_y", "math", "floor", "swapDepths", "_root:fight", "Key", "isDown", "gotoAndStop"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
st.push(V.getVariable(cx, "_root:fight"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 17; continue; }
case 1:
st.push(39, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 6; continue; }
case 2:
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
if (V.toBoolean(V.not(V.less2(400, st.pop())))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "this"));
st.push(0);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
V.setProperty(cx, V.add2(6, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "this"));
if (!V.with(cx, st.pop(), 5, 6)) { b = 6; continue; }
case 5:
st.push(2, 1, "gotoAndStop");
V.callFunction(cx);
st.pop();
case 6:
st.push(37, 1, "Key");
V.scopes(cx, 6);
st.push(V.getVariable(cx, st.pop()));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = V.leave(cx, 11); continue; }
case 7:
st.push(0);
st.push(V.getVariable(cx, "this"));
if (V.toBoolean(V.not(V.less2(V.getProperty(cx, 0, st.pop()), st.pop())))) { b = 9; continue; }
case 8:
st.push(V.getVariable(cx, "this"));
st.push(0);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 0, st.pop()));
V.setProperty(cx, V.subtract(6, st.pop()), st.pop(), st.pop());
case 9:
st.push(V.getVariable(cx, "this"));
if (!V.with(cx, st.pop(), 10, 11)) { b = 11; continue; }
case 10:
st.push(1, 1, "gotoAndStop");
V.callFunction(cx);
st.pop();
case 11:
st.push(40, 1, "Key");
V.scopes(cx, 11);
st.push(V.getVariable(cx, st.pop()));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = V.leave(cx, 14); continue; }
case 12:
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
if (V.toBoolean(V.not(V.less2(300, st.pop())))) { b = 14; continue; }
case 13:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 14:
st.push(38, 1);
st.push(V.getVariable(cx, "Key"));
st.push("isDown");
V.callMethod(cx);
if (V.toBoolean(V.not(st.pop()))) { b = 17; continue; }
case 15:
st.push(200);
st.push(V.getVariable(cx, "this"));
if (V.toBoolean(V.not(V.less2(V.getProperty(cx, 1, st.pop()), st.pop())))) { b = 17; continue; }
case 16:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push(V.getProperty(cx, 1, st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 17:
return;
}
}],
[function (cx) {
const st = cx.st;
st.push(10000, 1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push("kill");
V.setVariable(cx, 2, st.pop());
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 0, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 32);
V.play(cx);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["s"]);
st.push("s");
V.setVariable(cx, V.randomNumber(cx, 1), st.pop());
st.push(V.getVariable(cx, "s"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
V.gotoFrame(cx, 3);
V.play(cx);
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_parent", "_x", "xx", "yy", "_y"]);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.add2(55, st.pop()), st.pop()))))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 2:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
st.push(V.subtract(55, st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()))))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "yy", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_y", st.pop()), st.pop()))))) { b = 6; continue; }
case 5:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.add2(1, st.pop()), st.pop(), st.pop());
case 6:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.getVariable(cx, "_parent"));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "yy", st.pop()), st.pop()))))) { b = 8; continue; }
case 7:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.subtract(1, st.pop()), st.pop(), st.pop());
case 8:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_parent", "_x", "xx", "yy", "_y"]);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.add2(55, st.pop()), st.pop()))))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 2:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
st.push(V.subtract(55, st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()))))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "yy", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_y", st.pop()), st.pop()))))) { b = 6; continue; }
case 5:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.add2(1, st.pop()), st.pop(), st.pop());
case 6:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.getVariable(cx, "_parent"));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "yy", st.pop()), st.pop()))))) { b = 8; continue; }
case 7:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.subtract(1, st.pop()), st.pop(), st.pop());
case 8:
V.gotoFrame(cx, 1);
V.play(cx);
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_parent", "_x", "xx", "yy", "_y"]);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.subtract(55, st.pop()), st.pop()))))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.subtract(5, st.pop()), st.pop(), st.pop());
case 2:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
st.push(V.add2(55, st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()))))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.add2(5, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "yy", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_y", st.pop()), st.pop()))))) { b = 6; continue; }
case 5:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 6:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.getVariable(cx, "_parent"));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "yy", st.pop()), st.pop()))))) { b = 8; continue; }
case 7:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 8:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["_parent", "_x", "xx", "yy", "_y"]);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.subtract(55, st.pop()), st.pop()))))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.subtract(5, st.pop()), st.pop(), st.pop());
case 2:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "xx", st.pop()));
st.push(V.add2(55, st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()))))) { b = 4; continue; }
case 3:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(0);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
V.setProperty(cx, V.add2(5, st.pop()), st.pop(), st.pop());
case 4:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "yy", st.pop()));
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "_y", st.pop()), st.pop()))))) { b = 6; continue; }
case 5:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.add2(3, st.pop()), st.pop(), st.pop());
case 6:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.getVariable(cx, "_parent"));
if (V.toBoolean(V.not(V.not(V.less2(V.getMember(cx, "yy", st.pop()), st.pop()))))) { b = 8; continue; }
case 7:
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(1);
st.push(V.getVariable(cx, "_parent"));
st.push(V.getMember(cx, "_parent", st.pop()));
st.push(V.getMember(cx, "_y", st.pop()));
V.setProperty(cx, V.subtract(3, st.pop()), st.pop(), st.pop());
case 8:
V.gotoFrame(cx, 3);
V.play(cx);
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["xx", "_root", "boy", "yy", "o", "_parent", "_x", "_y"]);
st.push("xx");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 0, st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 1, st.pop()), st.pop());
st.push("o");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "o"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
st.push("xx");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_x", st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_y", st.pop()), st.pop());
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right", "d", "_parent"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push("d");
V.setVariable(cx, V.randomNumber(cx, 20), st.pop());
case 2:
st.push(V.getVariable(cx, "d"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 13);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "fist1", "hitTest", "right", "_parent", "life", "fist2"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 2:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "left", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "right", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_parent"));
st.push("k");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "kill"]);
st.push(V.getVariable(cx, "_root"));
st.push("kill");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "kill", st.pop()));
V.setMember(cx, V.add2(1, st.pop()), st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 0, st.pop(), st.pop());
st.push("kill");
V.setVariable(cx, 3, st.pop());
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 0, st.pop(), st.pop());
st.push("kill");
V.setVariable(cx, 4, st.pop());
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["xx", "_root", "boy", "yy", "o", "_parent", "_x", "_y"]);
st.push("xx");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 0, st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 1, st.pop()), st.pop());
st.push("o");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "o"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
st.push("xx");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_x", st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_y", st.pop()), st.pop());
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right", "d", "_parent"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push("d");
V.setVariable(cx, V.randomNumber(cx, 20), st.pop());
case 2:
st.push(V.getVariable(cx, "d"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 13);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "fist1", "hitTest", "right", "_parent", "life", "fist2"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 2:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "left", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "right", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_parent"));
st.push("k");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "kill"]);
st.push(V.getVariable(cx, "_root"));
st.push("kill");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "kill", st.pop()));
V.setMember(cx, V.add2(1, st.pop()), st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 0, st.pop(), st.pop());
st.push("kill");
V.setVariable(cx, 5, st.pop());
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["xx", "_root", "boy", "yy", "o", "_parent", "_x", "_y"]);
st.push("xx");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 0, st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 1, st.pop()), st.pop());
st.push("o");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "o"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
st.push("xx");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_x", st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_y", st.pop()), st.pop());
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right", "d", "_parent"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push("d");
V.setVariable(cx, V.randomNumber(cx, 20), st.pop());
case 2:
st.push(V.getVariable(cx, "d"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 13);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "fist1", "hitTest", "right", "_parent", "life", "fist2"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 2:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "left", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "right", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_parent"));
st.push("k");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "kill"]);
st.push(V.getVariable(cx, "_root"));
st.push("kill");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "kill", st.pop()));
V.setMember(cx, V.add2(1, st.pop()), st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["xx", "_root", "boy", "yy", "o", "_parent", "_x", "_y"]);
st.push("xx");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 0, st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setVariable(cx, V.getProperty(cx, 1, st.pop()), st.pop());
st.push("o");
V.setVariable(cx, V.randomNumber(cx, 2), st.pop());
st.push(V.getVariable(cx, "o"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 2; continue; }
case 1:
b = 3; continue;
case 2:
st.push("xx");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_x", st.pop()), st.pop());
st.push("yy");
st.push(V.getVariable(cx, "_parent"));
V.setVariable(cx, V.getMember(cx, "_y", st.pop()), st.pop());
case 3:
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right", "d", "_parent"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push("d");
V.setVariable(cx, V.randomNumber(cx, 20), st.pop());
case 2:
st.push(V.getVariable(cx, "d"));
if (V.toBoolean(V.not(V.equals2(0, st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 13);
V.play(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "fist1", "hitTest", "right", "_parent", "life", "fist2"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist1", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 2:
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.or(st.pop(), st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "fist2", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 4; continue; }
case 3:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 26);
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_parent"));
V.setTarget2(cx, V.getMember(cx, "life", st.pop()));
V.nextFrame(cx);
V.setTarget(cx, "");
case 4:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_root", "boy", "left", "aida", "hitTest", "right"]);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "left", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
st.push(V.getVariable(cx, "this"));
st.push(1);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "right", st.pop()));
st.push(V.getMember(cx, "aida", st.pop()));
st.push("hitTest");
V.callMethod(cx);
if (V.toBoolean(V.not(V.or(st.pop(), st.pop())))) { b = 2; continue; }
case 1:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "left", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
V.setTarget2(cx, V.getMember(cx, "right", st.pop()));
V.gotoLabel(cx, "er");
V.play(cx);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
V.gotoFrame(cx, 0);
V.play(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_parent"));
st.push("k");
V.setMember(cx, 1, st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "kill"]);
st.push(V.getVariable(cx, "_root"));
st.push("kill");
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "kill", st.pop()));
V.setMember(cx, V.add2(1, st.pop()), st.pop(), st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
st.push(V.getVariable(cx, "_root"));
st.push("go");
V.setMember(cx, 0, st.pop(), st.pop());
st.push("kill");
V.setVariable(cx, 8, st.pop());
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "go", st.pop()));
if (V.toBoolean(V.not(V.equals2(1, st.pop())))) { b = 2; continue; }
case 1:
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 31);
V.setTarget(cx, "");
case 2:
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
st.push("k");
V.setVariable(cx, 0, st.pop());
V.stop(cx);
return;
}],
[function (cx) {
const st = cx.st;
let b = 0;
for (;;) switch (b) {
case 0:
V.constantPool(cx, ["this", "_x", "_root", "boy", "k", "_y", "math", "floor", "swapDepths"]);
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 2; continue; }
case 1:
V.gotoFrame(cx, 1);
case 2:
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "boy", st.pop()));
st.push(V.getMember(cx, "_x", st.pop()));
st.push(V.getVariable(cx, "this"));
st.push(V.less2(V.getMember(cx, "_x", st.pop()), st.pop()));
st.push(V.getVariable(cx, "k"));
if (V.toBoolean(V.not(V.and(V.equals2(0, st.pop()), st.pop())))) { b = 4; continue; }
case 3:
V.gotoFrame(cx, 0);
case 4:
st.push(V.getVariable(cx, "this"));
st.push(V.getMember(cx, "_y", st.pop()));
st.push(V.subtract(50, st.pop()));
st.push(1);
st.push(V.getVariable(cx, "math"));
st.push("floor");
V.callMethod(cx);
st.push(1);
st.push(V.getVariable(cx, "this"));
st.push("swapDepths");
V.callMethod(cx);
st.pop();
return;
}
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root.boy", "0", "_root.mianban"]);
V.stop(cx);
st.push("_root.boy", 7);
V.setProperty(cx, "0", st.pop(), st.pop());
st.push("_root.mianban", 7);
V.setProperty(cx, "0", st.pop(), st.pop());
return;
}],
[function (cx) {
const st = cx.st;
V.getUrl(cx, "http://s012534.stu.cdut.edu.cn/", "_blank");
return;
}],
[function (cx) {
const st = cx.st;
V.constantPool(cx, ["_root", "lu", "b", "_root.boy", "1", "_root.mianban", "_parent"]);
st.push(V.getVariable(cx, "_root"));
st.push(V.getMember(cx, "lu", st.pop()));
V.setTarget2(cx, V.getMember(cx, "b", st.pop()));
V.gotoFrame(cx, 0);
V.setTarget(cx, "");
st.push("_root.boy", 7);
V.setProperty(cx, "1", st.pop(), st.pop());
st.push("_root.mianban", 7);
V.setProperty(cx, "1", st.pop(), st.pop());
V.setTarget2(cx, V.getVariable(cx, "_parent"));
V.gotoFrame(cx, 20);
V.setTarget(cx, "");
return;
}],
[function (cx) {
const st = cx.st;
V.stop(cx);
return;
}],
];
}
