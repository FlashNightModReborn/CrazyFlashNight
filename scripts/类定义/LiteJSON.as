import org.flashNight.gesh.number.NumberUtil;
class LiteJSON implements IJSON{
    private var parseFrameStates:Array;
    private var parseFrameRefs:Array;
    private var parseFrameAux:Array;
    private var parseDigitValues:Array;

    /**
     * 构造函数
     */
    public function LiteJSON() {
        this.parseFrameStates = new Array(64);
        this.parseFrameStates.length = 0;
        this.parseFrameRefs = new Array(64);
        this.parseFrameRefs.length = 0;
        this.parseFrameAux = new Array(64);
        this.parseFrameAux.length = 0;
        this.parseDigitValues = [];
        this.parseDigitValues["0"] = 0;
        this.parseDigitValues["1"] = 1;
        this.parseDigitValues["2"] = 2;
        this.parseDigitValues["3"] = 3;
        this.parseDigitValues["4"] = 4;
        this.parseDigitValues["5"] = 5;
        this.parseDigitValues["6"] = 6;
        this.parseDigitValues["7"] = 7;
        this.parseDigitValues["8"] = 8;
        this.parseDigitValues["9"] = 9;
    }


    /**
     * 将 AS2 对象序列化为 LiteJSON 字符串
     * @param arg 要序列化的对象
     * @return LiteJSON 字符串
     */
    public function stringify(arg):String {
        var tv:String = typeof arg;
        if (tv === "string") {
            // 不做任何转义：与 parse 的纯 indexOf('"') 扫描对齐
            // 含 " 的字符串不可表示（会破坏结构），\ 可透传（两端均不特殊处理）
            return "\"" + String(arg) + "\"";
        }
        if (tv === "number") {
            return NumberUtil.jsonNumber(arg);
        }
        if (tv === "boolean") {
            return arg ? "true" : "false";
        }
        if (tv !== "object" || arg == null) {
            return "null";
        }
        var r:String;
        var i:Number;
        if (arg instanceof Array) {
            i = arg.length;
            if (i === 0) return "[]";
            r = "[" + this.stringify(arg[0]);
            i = 1;
            while (i < arg.length) {
                r += "," + this.stringify(arg[i]);
                i++;
            }
            return r + "]";
        }
        // 对象：for..in 内联处理，无需收集 keys 数组
        var key:String;
        var first:Boolean = true;
        r = "{";
        for (key in arg) {
            tv = typeof arg[key];
            if (tv !== "undefined" && tv !== "function") {
                if (first) {
                    first = false;
                } else {
                    r += ",";
                }
                r += "\"" + key + "\":" + this.stringify(arg[key]);
            }
        }
        return r + "}";
    }

    /**
     * 带 RFC 8259 字符串转义的序列化。结构语义与 stringify 完全一致
     * （for..in 键序、undefined/function 跳过、非有限数字归 null），
     * 仅把字符串与键中的 "、\ 与控制字符（<0x20）转为标准转义序列。
     *
     * 边界：凡把用户可编辑文本（描述、摘要等自由文本）放上对 Host/Web 的
     * wire，必须用本方法；含 " 的文本在 stringify 下会产出畸形信封并被
     * 对端静默丢弃（材料详情曾因此整单无响应）。
     *
     * 注意：LiteJSON.parse 保持纯 indexOf('"') 扫描契约，不解析转义；
     * 本方法的输出只能交给支持标准转义的解析端（Host Newtonsoft / JSON /
     * FastJSON），不要用 LiteJSON.parse 做本地回读。
     */
    public function stringifySafe(arg):String {
        return writeSafe(arg, null);
    }

    /** Large snapshots and NPC previews reuse escaped text within one message.
     * Never cache a mutable object, an array, or a previous response. */
    public function stringifySafeCached(arg):String {
        var keys:Object = {};
        keys.__proto__ = null;
        return writeSafe(arg, keys);
    }

    private function writeSafe(arg, keys:Object):String {
        var tv:String = typeof arg;
        if (tv === "string") {
            if (keys === null) return "\"" + escapeJsonString(String(arg)) + "\"";
            // The public trade DTO repeats identities, icons, destinations and limiting reasons.
            // Cache only immutable text in this individual call, apart from its property-name entries.
            var raw:String = String(arg);
            var valueKey:String = "=" + raw;
            var escaped:String = keys[valueKey];
            if (escaped === undefined) {
                escaped = "\"" + escapeSafeRuns(raw) + "\"";
                keys[valueKey] = escaped;
            }
            return escaped;
        }
        if (tv === "number") {
            return NumberUtil.jsonNumber(arg);
        }
        if (tv === "boolean") {
            return arg ? "true" : "false";
        }
        if (tv !== "object" || arg == null) {
            return "null";
        }
        var r:String;
        var i:Number;
        if (arg instanceof Array) {
            i = arg.length;
            if (i === 0) return "[]";
            r = "[" + writeSafe(arg[0], keys);
            i = 1;
            while (i < arg.length) {
                r += "," + writeSafe(arg[i], keys);
                i++;
            }
            return r + "]";
        }
        var key:String;
        var first:Boolean = true;
        r = "{";
        for (key in arg) {
            if (keys !== null && !Object.prototype.hasOwnProperty.call(arg, key)) continue;
            tv = typeof arg[key];
            if (tv !== "undefined" && tv !== "function") {
                if (first) {
                    first = false;
                } else {
                    r += ",";
                }
                var quoted:String;
                if (keys === null) {
                    quoted = "\"" + escapeJsonString(key) + "\":";
                } else {
                    var code:String = "$" + key;
                    quoted = keys[code];
                    if (quoted === undefined) {
                        quoted = "\"" + escapeSafeRuns(key) + "\":";
                        keys[code] = quoted;
                    }
                }
                if (keys === null) {
                    r += quoted + writeSafe(arg[key], keys);
                } else {
                    var value = arg[key];
                    var valueType:String = typeof value;
                    if (valueType === "number") r += quoted + NumberUtil.jsonNumber(value);
                    else if (valueType === "boolean") r += quoted + (value ? "true" : "false");
                    else r += quoted + writeSafe(value, keys);
                }
            }
        }
        return r + "}";
    }

    private function escapeJsonString(value:String):String {
        var out:String = "";
        var len:Number = value.length;
        for (var i:Number = 0; i < len; i++) {
            var code:Number = value.charCodeAt(i);
            out += (code >= 32 && code != 34 && code != 92) ? value.charAt(i) : escapeControlCode(code);
        }
        return out;
    }

    private function escapeSafeRuns(value:String):String {
        var out:String = "";
        var start:Number = 0;
        var length:Number = value.length;
        for (var i:Number = 0; i < length; i++) {
            var code:Number = value.charCodeAt(i);
            if (code >= 32 && code != 34 && code != 92) continue;
            if (start < i) out += value.substring(start, i);
            out += escapeControlCode(code);
            start = i + 1;
        }
        return start == 0 ? value : out + value.substring(start);
    }

    private function escapeControlCode(code:Number):String {
        if (code == 34) {
            return "\\\"";
        } else if (code == 92) {
            return "\\\\";
        } else if (code == 9) {
            return "\\t";
        } else if (code == 10) {
            return "\\n";
        } else if (code == 13) {
            return "\\r";
        } else if (code == 8) {
            return "\\b";
        } else if (code == 12) {
            return "\\f";
        } else {
            var hex:String = code.toString(16);
            while (hex.length < 4) {
                hex = "0" + hex;
            }
            return "\\u" + hex;
        }
    }

    /**
     * Read the simple subset used by startup catalogs. Return undefined so the
     * caller can reparse the untouched source with JSON's original recovery,
     * number conversion, depth limit and UTF-16 behavior on other documents.
     */
    public function tryParseCatalog(text:String) {
        if (text.indexOf("\\") >= 0 || text.indexOf("\"__") >= 0) return undefined;
        // escape() runs in FP20 native code. Four-byte UTF-8 leads and replacement
        // characters identify strings whose legacy charAt behavior must be preserved.
        var encoded:String = escape(text);
        if (encoded.indexOf("%F0") >= 0 || encoded.indexOf("%F1") >= 0
                || encoded.indexOf("%F2") >= 0 || encoded.indexOf("%F3") >= 0
                || encoded.indexOf("%F4") >= 0 || encoded.indexOf("%EF%BF%") >= 0
                || encoded.indexOf("%00") >= 0) return undefined;
        return parseDocument(text, true);
    }

    /**
     * 解析 LiteJSON 文本
     * @param inputText 要解析的 LiteJSON 字符串
     * @return 解析后的 AS2 对象
     */
    public function parse(inputText:String) {
        return parseDocument(inputText, false);
    }

    private function parseDocument(inputText:String, catalog:Boolean) {
        var text:String = inputText;
        var textLength:Number = length(text);
        var chars:Array = text.split("");
        var at:Number = 0;

        // 帧状态: 1=OBJ_KEY_OR_END  2=OBJ_COMMA_OR_END  3=ARR_VALUE_OR_END  4=ARR_COMMA_OR_END
        // 3 组并行数组（原 5 组：types+states→states, keys+indices→aux）
        var stackStates:Array = this.parseFrameStates;
        var stackRefs:Array = this.parseFrameRefs;
        var stackAux:Array = this.parseFrameAux;
        var digitValues:Array = this.parseDigitValues;
        var stackPtr:Number = 0;

        // rootWrapper 统一写入：tRef[tKey] = value 覆盖 root/object/array 三路分支
        var rootWrapper:Object = {};
        var rootParsed:Boolean = false;
        var failed:Boolean = false;
        var tRef:Object = rootWrapper;
        var tKey = 0;

        var currentCh:String;
        var frameIndex:Number;
        var frameState:Number;
        var frameRef;
        var object:Object;
        var array:Array;

        var segmentStart:Number;
        var numberStart:Number;
        var numValue:Number;
        var isNegative:Boolean;
        var fractionDigits:Number;

        while (!failed) {
            // 跳过空白
            while (at < textLength) {
                currentCh = chars[at];
                if (currentCh > " ") {
                    break;
                }
                at++;
            }

            if (at < textLength) {
                currentCh = chars[at];
            } else {
                currentCh = "";
            }

            if (!rootParsed) {
                // tRef/tKey 已初始化为 rootWrapper/0
                rootParsed = true;
            } else if (stackPtr === 0) {
                break;
            } else {
                frameIndex = stackPtr - 1;
                frameState = stackStates[frameIndex];
                frameRef = stackRefs[frameIndex];

                if (frameState === 1) { // OBJ_KEY_OR_END
                    if (currentCh === "}") {
                        at++;
                        stackPtr--;
                        continue;
                    }
                    if (currentCh !== "\"") {
                        failed = true;
                        break;
                    }

                    // 解析 key — indexOf 原生扫描
                    at++;
                    segmentStart = at;
                    at = text.indexOf("\"", at);
                    if (at < 0) {
                        failed = true;
                        break;
                    }
                    stackAux[frameIndex] = text.substring(segmentStart, at);
                    at++;

                    // colon 内联：跳空白 → 消费 ':'
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh > " ") {
                            break;
                        }
                        at++;
                    }
                    if (at >= textLength || chars[at] !== ":") {
                        failed = true;
                        break;
                    }
                    at++;

                    // value setup：跳空白 → 设 target → 直落 value 解析
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh > " ") {
                            break;
                        }
                        at++;
                    }
                    if (at < textLength) {
                        currentCh = chars[at];
                    } else {
                        currentCh = "";
                    }
                    tRef = frameRef;
                    tKey = stackAux[frameIndex];
                    stackStates[frameIndex] = 2; // OBJ_COMMA_OR_END

                } else if (frameState === 2) { // OBJ_COMMA_OR_END
                    if (currentCh === "}") {
                        at++;
                        stackPtr--;
                        continue;
                    }
                    if (currentCh !== ",") {
                        failed = true;
                        break;
                    }
                    // 内联：吃逗号 → 跳空白 → 解析 key → 吃冒号 → 设 target → 直落 value
                    at++;
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh > " ") {
                            break;
                        }
                        at++;
                    }
                    if (at >= textLength || chars[at] !== "\"") {
                        failed = true;
                        break;
                    }
                    // 解析 key — indexOf 原生扫描
                    at++;
                    segmentStart = at;
                    at = text.indexOf("\"", at);
                    if (at < 0) {
                        failed = true;
                        break;
                    }
                    stackAux[frameIndex] = text.substring(segmentStart, at);
                    at++;
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh > " ") {
                            break;
                        }
                        at++;
                    }
                    if (at >= textLength || chars[at] !== ":") {
                        failed = true;
                        break;
                    }
                    at++;
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh > " ") {
                            break;
                        }
                        at++;
                    }
                    if (at < textLength) {
                        currentCh = chars[at];
                    } else {
                        currentCh = "";
                    }
                    tRef = frameRef;
                    tKey = stackAux[frameIndex];

                } else if (frameState === 3) { // ARR_VALUE_OR_END
                    if (currentCh === "]") {
                        at++;
                        stackPtr--;
                        continue;
                    }
                    tRef = frameRef;
                    stackAux[frameIndex] = (tKey = stackAux[frameIndex]) + 1;
                    stackStates[frameIndex] = 4; // ARR_COMMA_OR_END

                } else {
                    // 4: ARR_COMMA_OR_END
                    if (currentCh === ",") {
                        at++;
                        // 内联：跳空白 → 设 target → 直落 value 解析
                        while (at < textLength) {
                            currentCh = chars[at];
                            if (currentCh > " ") {
                                break;
                            }
                            at++;
                        }
                        if (at < textLength) {
                            currentCh = chars[at];
                        } else {
                            currentCh = "";
                        }
                        tRef = frameRef;
                        stackAux[frameIndex] = (tKey = stackAux[frameIndex]) + 1;
                        // 状态保持 4(ARR_COMMA_OR_END)，下轮直接判逗号/]
                    } else if (currentCh === "]") {
                        at++;
                        stackPtr--;
                        continue;
                    } else {
                        failed = true;
                        break;
                    }
                }
            }

            if (at >= textLength) {
                failed = true;
                break;
            }

            if (currentCh === "\"") {
                // value 字符串 — indexOf 原生扫描
                segmentStart = ++at;
                at = text.indexOf("\"", at);
                if (at < 0) {
                    failed = true;
                    break;
                }
                tRef[tKey] = text.substring(segmentStart, at++);
                continue;
            }

            if (currentCh === "{") {
                if (catalog && stackPtr >= 64) { failed = true; break; }
                // 保持普通 Object，避免把 proto-null 对象暴露给通用加载链。
                object = {};
                at++;
                tRef[tKey] = object;
                stackStates[stackPtr] = 1; // OBJ_KEY_OR_END
                stackRefs[stackPtr++] = object;
                continue;
            }

            if (currentCh === "[") {
                if (catalog && stackPtr >= 64) { failed = true; break; }
                array = [];
                at++;
                tRef[tKey] = array;
                stackStates[stackPtr] = 3; // ARR_VALUE_OR_END
                stackRefs[stackPtr] = array;
                stackAux[stackPtr++] = 0;
                continue;
            }

            if (currentCh === "t" && at + 3 < textLength && chars[at + 1] === "r" && chars[at + 2] === "u" && chars[at + 3] === "e") {
                at += 4;
                tRef[tKey] = true;
                continue;
            }

            if (currentCh === "f" && at + 4 < textLength && chars[at + 1] === "a" && chars[at + 2] === "l" && chars[at + 3] === "s" && chars[at + 4] === "e") {
                at += 5;
                tRef[tKey] = false;
                continue;
            }

            if (currentCh === "n" && at + 3 < textLength && chars[at + 1] === "u" && chars[at + 2] === "l" && chars[at + 3] === "l") {
                at += 4;
                tRef[tKey] = null;
                continue;
            }

            if (currentCh === "-" || (currentCh >= "0" && currentCh <= "9")) {
                numberStart = at;
                isNegative = false;

                if (currentCh === "-") {
                    isNegative = true;
                    at++;
                    if (at >= textLength) {
                        failed = true;
                        break;
                    }
                    currentCh = chars[at];
                }

                if (currentCh === "0") {
                    numValue = 0;
                    at++;
                } else if (currentCh >= "1" && currentCh <= "9") {
                    numValue = digitValues[currentCh];
                    at++;
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh < "0" || currentCh > "9") {
                            break;
                        }
                        numValue = numValue * 10 + digitValues[currentCh];
                        at++;
                    }
                } else {
                    failed = true;
                    break;
                }

                // 整数快速路径：仅当下一个字符是 '.' 时才进入浮点解析
                if (at < textLength && chars[at] === ".") {
                    at++;
                    fractionDigits = 0;
                    while (at < textLength) {
                        currentCh = chars[at];
                        if (currentCh < "0" || currentCh > "9") {
                            break;
                        }
                        fractionDigits++;
                        at++;
                    }
                    if (fractionDigits === 0) {
                        failed = true;
                        break;
                    }
                    numValue = Number(text.substring(numberStart, at));
                } else if (isNegative) {
                    numValue = -numValue;
                }

                // Long numeric tokens go through the legacy Number(string) implementation.
                if (catalog && at - numberStart > 15) { failed = true; break; }
                tRef[tKey] = numValue;
                continue;
            }

            failed = true;
            break;
        }

        if (!failed) {
            while (at < textLength) {
                currentCh = chars[at];
                if (currentCh > " ") {
                    failed = true;
                    break;
                }
                at++;
            }
        }

        if (stackRefs.length > 256) {
            this.parseFrameStates = new Array(64);
            this.parseFrameStates.length = 0;
            this.parseFrameRefs = new Array(64);
            this.parseFrameRefs.length = 0;
            this.parseFrameAux = new Array(64);
            this.parseFrameAux.length = 0;
        } else {
            stackStates.length = 0;
            stackRefs.length = 0;
            stackAux.length = 0;
        }

        if (failed || !rootParsed) {
            return undefined;
        }
        return rootWrapper[0];
    }
}


