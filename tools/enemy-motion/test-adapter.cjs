const assert=require('node:assert/strict');
const {closing,eraseTypes,compileStatic,loadEventBody}=require('./source-adapter.cjs');
let checks=0;
function eq(a,b){assert.deepEqual(a,b);checks++;}
eq(eraseTypes('value:Number, owner:Object'), 'value, owner');
eq(eraseTypes('var x:Number = 2; return ok ? "yes" : String(x);'),'var x = 2; return ok ? "yes" : String(x);');
eq(eraseTypes('var label:String="x: Number;"; // : Boolean;'),'var label="x: Number;"; // : Boolean;');
eq(closing('{"x":"}", /* } */ "y": {}}',0,'{','}'),25);
const source='class Demo { private static var n:Number=0; // public static function phantom():Void {}\n'
  +'public static function inc(v:Number):Number { n += v; return ok ? n : Number(v); } }';
const c=compileStatic(source,{ok:true},'Demo');eq(c.api.inc(3),3);eq(c.api.inc(4),7);eq(c.methods.length,1);
const xml='<script><![CDATA[onClipEvent(load){ var s="}"; Z轴坐标=2; 移动距离 = Math.abs(1); }]]></script>';
eq(loadEventBody(xml).count,1);eq(loadEventBody(xml).body.includes('var s="}";'),true);
assert.throws(()=>closing('{',0,'{','}'));checks++;
console.log(JSON.stringify({suite:'source-adapter',checks,status:'PASS',nativeExecuted:false}));
