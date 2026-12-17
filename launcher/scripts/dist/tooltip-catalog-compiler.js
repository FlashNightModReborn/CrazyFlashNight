/*!
saxes 6.0.0
https://github.com/lddubeau/saxes

The ISC License

Copyright (c) Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

====

The following license is the one that governed sax, from which saxes
was forked. Isaac Schlueter is not *directly* involved with saxes so
don't go bugging him for saxes issues.

The ISC License

Copyright (c) Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

====

`String.fromCodePoint` by Mathias Bynens is no longer used, but it can
still be found in old commits. It was once used according to terms of
MIT License, as follows:

    Copyright Mathias Bynens <https://mathiasbynens.be/>

    Permission is hereby granted, free of charge, to any person obtaining
    a copy of this software and associated documentation files (the
    "Software"), to deal in the Software without restriction, including
    without limitation the rights to use, copy, modify, merge, publish,
    distribute, sublicense, and/or sell copies of the Software, and to
    permit persons to whom the Software is furnished to do so, subject to
    the following conditions:

    The above copyright notice and this permission notice shall be
    included in all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
    EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
    MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
    NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
    LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
    OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
    WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

xmlchars 2.2.0
https://github.com/lddubeau/xmlchars

Copyright Louis-Dominique Dubeau and contributors to xmlchars

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
var TooltipCatalog = (() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res) => function __init() {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  };
  var __commonJS = (cb, mod) => function __require() {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  };

  // <define:TOOLTIP_HTML_ENTITIES>
  var define_TOOLTIP_HTML_ENTITIES_default;
  var init_define_TOOLTIP_HTML_ENTITIES = __esm({
    "<define:TOOLTIP_HTML_ENTITIES>"() {
      define_TOOLTIP_HTML_ENTITIES_default = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", NewLine: "\n", copy: "\xA9", reg: "\xAE", trade: "\u2122", deg: "\xB0", plusmn: "\xB1", sup2: "\xB2", sup3: "\xB3", frac14: "\xBC", frac12: "\xBD", frac34: "\xBE", times: "\xD7", divide: "\xF7", iexcl: "\xA1", cent: "\xA2", pound: "\xA3", curren: "\xA4", yen: "\xA5", brvbar: "\xA6", sect: "\xA7", uml: "\xA8", ordf: "\xAA", laquo: "\xAB", not: "\xAC", shy: "\xAD", macr: "\xAF" };
    }
  });

  // <define:TOOLTIP_MAGIC_TYPES>
  var define_TOOLTIP_MAGIC_TYPES_default;
  var init_define_TOOLTIP_MAGIC_TYPES = __esm({
    "<define:TOOLTIP_MAGIC_TYPES>"() {
      define_TOOLTIP_MAGIC_TYPES_default = ["\u7535", "\u70ED", "\u51B7", "\u6CE2", "\u8680", "\u6BD2", "\u51B2", "\u57FA\u7840"];
    }
  });

  // ../scripts/node_modules/xmlchars/xml/1.0/ed5.js
  var require_ed5 = __commonJS({
    "../scripts/node_modules/xmlchars/xml/1.0/ed5.js"(exports) {
      "use strict";
      init_define_TOOLTIP_HTML_ENTITIES();
      init_define_TOOLTIP_MAGIC_TYPES();
      /**
       * Character classes and associated utilities for the 5th edition of XML 1.0.
       *
       * @author Louis-Dominique Dubeau
       * @license MIT
       * @copyright Louis-Dominique Dubeau
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.CHAR = "	\n\r -\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}";
      exports.S = " 	\r\n";
      exports.NAME_START_CHAR = ":A-Z_a-z\xC0-\xD6\xD8-\xF6\xF8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}";
      exports.NAME_CHAR = "-" + exports.NAME_START_CHAR + ".0-9\xB7\u0300-\u036F\u203F-\u2040";
      exports.CHAR_RE = new RegExp("^[" + exports.CHAR + "]$", "u");
      exports.S_RE = new RegExp("^[" + exports.S + "]+$", "u");
      exports.NAME_START_CHAR_RE = new RegExp("^[" + exports.NAME_START_CHAR + "]$", "u");
      exports.NAME_CHAR_RE = new RegExp("^[" + exports.NAME_CHAR + "]$", "u");
      exports.NAME_RE = new RegExp("^[" + exports.NAME_START_CHAR + "][" + exports.NAME_CHAR + "]*$", "u");
      exports.NMTOKEN_RE = new RegExp("^[" + exports.NAME_CHAR + "]+$", "u");
      var TAB = 9;
      var NL = 10;
      var CR = 13;
      var SPACE = 32;
      exports.S_LIST = [SPACE, NL, CR, TAB];
      function isChar(c) {
        return c >= SPACE && c <= 55295 || c === NL || c === CR || c === TAB || c >= 57344 && c <= 65533 || c >= 65536 && c <= 1114111;
      }
      exports.isChar = isChar;
      function isS(c) {
        return c === SPACE || c === NL || c === CR || c === TAB;
      }
      exports.isS = isS;
      function isNameStartChar(c) {
        return c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 58 || c === 95 || c === 8204 || c === 8205 || c >= 192 && c <= 214 || c >= 216 && c <= 246 || c >= 248 && c <= 767 || c >= 880 && c <= 893 || c >= 895 && c <= 8191 || c >= 8304 && c <= 8591 || c >= 11264 && c <= 12271 || c >= 12289 && c <= 55295 || c >= 63744 && c <= 64975 || c >= 65008 && c <= 65533 || c >= 65536 && c <= 983039;
      }
      exports.isNameStartChar = isNameStartChar;
      function isNameChar(c) {
        return isNameStartChar(c) || c >= 48 && c <= 57 || c === 45 || c === 46 || c === 183 || c >= 768 && c <= 879 || c >= 8255 && c <= 8256;
      }
      exports.isNameChar = isNameChar;
    }
  });

  // ../scripts/node_modules/xmlchars/xml/1.1/ed2.js
  var require_ed2 = __commonJS({
    "../scripts/node_modules/xmlchars/xml/1.1/ed2.js"(exports) {
      "use strict";
      init_define_TOOLTIP_HTML_ENTITIES();
      init_define_TOOLTIP_MAGIC_TYPES();
      /**
       * Character classes and associated utilities for the 2nd edition of XML 1.1.
       *
       * @author Louis-Dominique Dubeau
       * @license MIT
       * @copyright Louis-Dominique Dubeau
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.CHAR = "-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}";
      exports.RESTRICTED_CHAR = "-\b\v\f-\x7F-\x84\x86-\x9F";
      exports.S = " 	\r\n";
      exports.NAME_START_CHAR = ":A-Z_a-z\xC0-\xD6\xD8-\xF6\xF8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}";
      exports.NAME_CHAR = "-" + exports.NAME_START_CHAR + ".0-9\xB7\u0300-\u036F\u203F-\u2040";
      exports.CHAR_RE = new RegExp("^[" + exports.CHAR + "]$", "u");
      exports.RESTRICTED_CHAR_RE = new RegExp("^[" + exports.RESTRICTED_CHAR + "]$", "u");
      exports.S_RE = new RegExp("^[" + exports.S + "]+$", "u");
      exports.NAME_START_CHAR_RE = new RegExp("^[" + exports.NAME_START_CHAR + "]$", "u");
      exports.NAME_CHAR_RE = new RegExp("^[" + exports.NAME_CHAR + "]$", "u");
      exports.NAME_RE = new RegExp("^[" + exports.NAME_START_CHAR + "][" + exports.NAME_CHAR + "]*$", "u");
      exports.NMTOKEN_RE = new RegExp("^[" + exports.NAME_CHAR + "]+$", "u");
      var TAB = 9;
      var NL = 10;
      var CR = 13;
      var SPACE = 32;
      exports.S_LIST = [SPACE, NL, CR, TAB];
      function isChar(c) {
        return c >= 1 && c <= 55295 || c >= 57344 && c <= 65533 || c >= 65536 && c <= 1114111;
      }
      exports.isChar = isChar;
      function isRestrictedChar(c) {
        return c >= 1 && c <= 8 || c === 11 || c === 12 || c >= 14 && c <= 31 || c >= 127 && c <= 132 || c >= 134 && c <= 159;
      }
      exports.isRestrictedChar = isRestrictedChar;
      function isCharAndNotRestricted(c) {
        return c === 9 || c === 10 || c === 13 || c > 31 && c < 127 || c === 133 || c > 159 && c <= 55295 || c >= 57344 && c <= 65533 || c >= 65536 && c <= 1114111;
      }
      exports.isCharAndNotRestricted = isCharAndNotRestricted;
      function isS(c) {
        return c === SPACE || c === NL || c === CR || c === TAB;
      }
      exports.isS = isS;
      function isNameStartChar(c) {
        return c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 58 || c === 95 || c === 8204 || c === 8205 || c >= 192 && c <= 214 || c >= 216 && c <= 246 || c >= 248 && c <= 767 || c >= 880 && c <= 893 || c >= 895 && c <= 8191 || c >= 8304 && c <= 8591 || c >= 11264 && c <= 12271 || c >= 12289 && c <= 55295 || c >= 63744 && c <= 64975 || c >= 65008 && c <= 65533 || c >= 65536 && c <= 983039;
      }
      exports.isNameStartChar = isNameStartChar;
      function isNameChar(c) {
        return isNameStartChar(c) || c >= 48 && c <= 57 || c === 45 || c === 46 || c === 183 || c >= 768 && c <= 879 || c >= 8255 && c <= 8256;
      }
      exports.isNameChar = isNameChar;
    }
  });

  // ../scripts/node_modules/xmlchars/xmlns/1.0/ed3.js
  var require_ed3 = __commonJS({
    "../scripts/node_modules/xmlchars/xmlns/1.0/ed3.js"(exports) {
      "use strict";
      init_define_TOOLTIP_HTML_ENTITIES();
      init_define_TOOLTIP_MAGIC_TYPES();
      /**
       * Character class utilities for XML NS 1.0 edition 3.
       *
       * @author Louis-Dominique Dubeau
       * @license MIT
       * @copyright Louis-Dominique Dubeau
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.NC_NAME_START_CHAR = "A-Z_a-z\xC0-\xD6\xD8-\xF6\xF8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}";
      exports.NC_NAME_CHAR = "-" + exports.NC_NAME_START_CHAR + ".0-9\xB7\u0300-\u036F\u203F-\u2040";
      exports.NC_NAME_START_CHAR_RE = new RegExp("^[" + exports.NC_NAME_START_CHAR + "]$", "u");
      exports.NC_NAME_CHAR_RE = new RegExp("^[" + exports.NC_NAME_CHAR + "]$", "u");
      exports.NC_NAME_RE = new RegExp("^[" + exports.NC_NAME_START_CHAR + "][" + exports.NC_NAME_CHAR + "]*$", "u");
      function isNCNameStartChar(c) {
        return c >= 65 && c <= 90 || c === 95 || c >= 97 && c <= 122 || c >= 192 && c <= 214 || c >= 216 && c <= 246 || c >= 248 && c <= 767 || c >= 880 && c <= 893 || c >= 895 && c <= 8191 || c >= 8204 && c <= 8205 || c >= 8304 && c <= 8591 || c >= 11264 && c <= 12271 || c >= 12289 && c <= 55295 || c >= 63744 && c <= 64975 || c >= 65008 && c <= 65533 || c >= 65536 && c <= 983039;
      }
      exports.isNCNameStartChar = isNCNameStartChar;
      function isNCNameChar(c) {
        return isNCNameStartChar(c) || (c === 45 || c === 46 || c >= 48 && c <= 57 || c === 183 || c >= 768 && c <= 879 || c >= 8255 && c <= 8256);
      }
      exports.isNCNameChar = isNCNameChar;
    }
  });

  // ../scripts/node_modules/saxes/saxes.js
  var require_saxes = __commonJS({
    "../scripts/node_modules/saxes/saxes.js"(exports) {
      "use strict";
      init_define_TOOLTIP_HTML_ENTITIES();
      init_define_TOOLTIP_MAGIC_TYPES();
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.SaxesParser = exports.EVENTS = void 0;
      var ed5 = require_ed5();
      var ed2 = require_ed2();
      var NSed3 = require_ed3();
      var isS = ed5.isS;
      var isChar10 = ed5.isChar;
      var isNameStartChar = ed5.isNameStartChar;
      var isNameChar = ed5.isNameChar;
      var S_LIST = ed5.S_LIST;
      var NAME_RE = ed5.NAME_RE;
      var isChar11 = ed2.isChar;
      var isNCNameStartChar = NSed3.isNCNameStartChar;
      var isNCNameChar = NSed3.isNCNameChar;
      var NC_NAME_RE = NSed3.NC_NAME_RE;
      var XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
      var XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";
      var rootNS = {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment
        __proto__: null,
        xml: XML_NAMESPACE,
        xmlns: XMLNS_NAMESPACE
      };
      var XML_ENTITIES = {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment
        __proto__: null,
        amp: "&",
        gt: ">",
        lt: "<",
        quot: '"',
        apos: "'"
      };
      var EOC = -1;
      var NL_LIKE = -2;
      var S_BEGIN = 0;
      var S_BEGIN_WHITESPACE = 1;
      var S_DOCTYPE = 2;
      var S_DOCTYPE_QUOTE = 3;
      var S_DTD = 4;
      var S_DTD_QUOTED = 5;
      var S_DTD_OPEN_WAKA = 6;
      var S_DTD_OPEN_WAKA_BANG = 7;
      var S_DTD_COMMENT = 8;
      var S_DTD_COMMENT_ENDING = 9;
      var S_DTD_COMMENT_ENDED = 10;
      var S_DTD_PI = 11;
      var S_DTD_PI_ENDING = 12;
      var S_TEXT = 13;
      var S_ENTITY = 14;
      var S_OPEN_WAKA = 15;
      var S_OPEN_WAKA_BANG = 16;
      var S_COMMENT = 17;
      var S_COMMENT_ENDING = 18;
      var S_COMMENT_ENDED = 19;
      var S_CDATA = 20;
      var S_CDATA_ENDING = 21;
      var S_CDATA_ENDING_2 = 22;
      var S_PI_FIRST_CHAR = 23;
      var S_PI_REST = 24;
      var S_PI_BODY = 25;
      var S_PI_ENDING = 26;
      var S_XML_DECL_NAME_START = 27;
      var S_XML_DECL_NAME = 28;
      var S_XML_DECL_EQ = 29;
      var S_XML_DECL_VALUE_START = 30;
      var S_XML_DECL_VALUE = 31;
      var S_XML_DECL_SEPARATOR = 32;
      var S_XML_DECL_ENDING = 33;
      var S_OPEN_TAG = 34;
      var S_OPEN_TAG_SLASH = 35;
      var S_ATTRIB = 36;
      var S_ATTRIB_NAME = 37;
      var S_ATTRIB_NAME_SAW_WHITE = 38;
      var S_ATTRIB_VALUE = 39;
      var S_ATTRIB_VALUE_QUOTED = 40;
      var S_ATTRIB_VALUE_CLOSED = 41;
      var S_ATTRIB_VALUE_UNQUOTED = 42;
      var S_CLOSE_TAG = 43;
      var S_CLOSE_TAG_SAW_WHITE = 44;
      var TAB = 9;
      var NL = 10;
      var CR = 13;
      var SPACE = 32;
      var BANG = 33;
      var DQUOTE = 34;
      var AMP = 38;
      var SQUOTE = 39;
      var MINUS = 45;
      var FORWARD_SLASH = 47;
      var SEMICOLON = 59;
      var LESS = 60;
      var EQUAL = 61;
      var GREATER = 62;
      var QUESTION = 63;
      var OPEN_BRACKET = 91;
      var CLOSE_BRACKET = 93;
      var NEL = 133;
      var LS = 8232;
      var isQuote = (c) => c === DQUOTE || c === SQUOTE;
      var QUOTES = [DQUOTE, SQUOTE];
      var DOCTYPE_TERMINATOR = [...QUOTES, OPEN_BRACKET, GREATER];
      var DTD_TERMINATOR = [...QUOTES, LESS, CLOSE_BRACKET];
      var XML_DECL_NAME_TERMINATOR = [EQUAL, QUESTION, ...S_LIST];
      var ATTRIB_VALUE_UNQUOTED_TERMINATOR = [...S_LIST, GREATER, AMP, LESS];
      function nsPairCheck(parser, prefix, uri) {
        switch (prefix) {
          case "xml":
            if (uri !== XML_NAMESPACE) {
              parser.fail(`xml prefix must be bound to ${XML_NAMESPACE}.`);
            }
            break;
          case "xmlns":
            if (uri !== XMLNS_NAMESPACE) {
              parser.fail(`xmlns prefix must be bound to ${XMLNS_NAMESPACE}.`);
            }
            break;
          default:
        }
        switch (uri) {
          case XMLNS_NAMESPACE:
            parser.fail(prefix === "" ? `the default namespace may not be set to ${uri}.` : `may not assign a prefix (even "xmlns") to the URI ${XMLNS_NAMESPACE}.`);
            break;
          case XML_NAMESPACE:
            switch (prefix) {
              case "xml":
                break;
              case "":
                parser.fail(`the default namespace may not be set to ${uri}.`);
                break;
              default:
                parser.fail("may not assign the xml namespace to another prefix.");
            }
            break;
          default:
        }
      }
      function nsMappingCheck(parser, mapping) {
        for (const local of Object.keys(mapping)) {
          nsPairCheck(parser, local, mapping[local]);
        }
      }
      var isNCName = (name) => NC_NAME_RE.test(name);
      var isName = (name) => NAME_RE.test(name);
      var FORBIDDEN_START = 0;
      var FORBIDDEN_BRACKET = 1;
      var FORBIDDEN_BRACKET_BRACKET = 2;
      exports.EVENTS = [
        "xmldecl",
        "text",
        "processinginstruction",
        "doctype",
        "comment",
        "opentagstart",
        "attribute",
        "opentag",
        "closetag",
        "cdata",
        "error",
        "end",
        "ready"
      ];
      var EVENT_NAME_TO_HANDLER_NAME = {
        xmldecl: "xmldeclHandler",
        text: "textHandler",
        processinginstruction: "piHandler",
        doctype: "doctypeHandler",
        comment: "commentHandler",
        opentagstart: "openTagStartHandler",
        attribute: "attributeHandler",
        opentag: "openTagHandler",
        closetag: "closeTagHandler",
        cdata: "cdataHandler",
        error: "errorHandler",
        end: "endHandler",
        ready: "readyHandler"
      };
      var SaxesParser = class {
        /**
         * @param opt The parser options.
         */
        constructor(opt) {
          this.opt = opt !== null && opt !== void 0 ? opt : {};
          this.fragmentOpt = !!this.opt.fragment;
          const xmlnsOpt = this.xmlnsOpt = !!this.opt.xmlns;
          this.trackPosition = this.opt.position !== false;
          this.fileName = this.opt.fileName;
          if (xmlnsOpt) {
            this.nameStartCheck = isNCNameStartChar;
            this.nameCheck = isNCNameChar;
            this.isName = isNCName;
            this.processAttribs = this.processAttribsNS;
            this.pushAttrib = this.pushAttribNS;
            this.ns = Object.assign({ __proto__: null }, rootNS);
            const additional = this.opt.additionalNamespaces;
            if (additional != null) {
              nsMappingCheck(this, additional);
              Object.assign(this.ns, additional);
            }
          } else {
            this.nameStartCheck = isNameStartChar;
            this.nameCheck = isNameChar;
            this.isName = isName;
            this.processAttribs = this.processAttribsPlain;
            this.pushAttrib = this.pushAttribPlain;
          }
          this.stateTable = [
            /* eslint-disable @typescript-eslint/unbound-method */
            this.sBegin,
            this.sBeginWhitespace,
            this.sDoctype,
            this.sDoctypeQuote,
            this.sDTD,
            this.sDTDQuoted,
            this.sDTDOpenWaka,
            this.sDTDOpenWakaBang,
            this.sDTDComment,
            this.sDTDCommentEnding,
            this.sDTDCommentEnded,
            this.sDTDPI,
            this.sDTDPIEnding,
            this.sText,
            this.sEntity,
            this.sOpenWaka,
            this.sOpenWakaBang,
            this.sComment,
            this.sCommentEnding,
            this.sCommentEnded,
            this.sCData,
            this.sCDataEnding,
            this.sCDataEnding2,
            this.sPIFirstChar,
            this.sPIRest,
            this.sPIBody,
            this.sPIEnding,
            this.sXMLDeclNameStart,
            this.sXMLDeclName,
            this.sXMLDeclEq,
            this.sXMLDeclValueStart,
            this.sXMLDeclValue,
            this.sXMLDeclSeparator,
            this.sXMLDeclEnding,
            this.sOpenTag,
            this.sOpenTagSlash,
            this.sAttrib,
            this.sAttribName,
            this.sAttribNameSawWhite,
            this.sAttribValue,
            this.sAttribValueQuoted,
            this.sAttribValueClosed,
            this.sAttribValueUnquoted,
            this.sCloseTag,
            this.sCloseTagSawWhite
            /* eslint-enable @typescript-eslint/unbound-method */
          ];
          this._init();
        }
        /**
         * Indicates whether or not the parser is closed. If ``true``, wait for
         * the ``ready`` event to write again.
         */
        get closed() {
          return this._closed;
        }
        _init() {
          var _a;
          this.openWakaBang = "";
          this.text = "";
          this.name = "";
          this.piTarget = "";
          this.entity = "";
          this.q = null;
          this.tags = [];
          this.tag = null;
          this.topNS = null;
          this.chunk = "";
          this.chunkPosition = 0;
          this.i = 0;
          this.prevI = 0;
          this.carriedFromPrevious = void 0;
          this.forbiddenState = FORBIDDEN_START;
          this.attribList = [];
          const { fragmentOpt } = this;
          this.state = fragmentOpt ? S_TEXT : S_BEGIN;
          this.reportedTextBeforeRoot = this.reportedTextAfterRoot = this.closedRoot = this.sawRoot = fragmentOpt;
          this.xmlDeclPossible = !fragmentOpt;
          this.xmlDeclExpects = ["version"];
          this.entityReturnState = void 0;
          let { defaultXMLVersion } = this.opt;
          if (defaultXMLVersion === void 0) {
            if (this.opt.forceXMLVersion === true) {
              throw new Error("forceXMLVersion set but defaultXMLVersion is not set");
            }
            defaultXMLVersion = "1.0";
          }
          this.setXMLVersion(defaultXMLVersion);
          this.positionAtNewLine = 0;
          this.doctype = false;
          this._closed = false;
          this.xmlDecl = {
            version: void 0,
            encoding: void 0,
            standalone: void 0
          };
          this.line = 1;
          this.column = 0;
          this.ENTITIES = Object.create(XML_ENTITIES);
          (_a = this.readyHandler) === null || _a === void 0 ? void 0 : _a.call(this);
        }
        /**
         * The stream position the parser is currently looking at. This field is
         * zero-based.
         *
         * This field is not based on counting Unicode characters but is to be
         * interpreted as a plain index into a JavaScript string.
         */
        get position() {
          return this.chunkPosition + this.i;
        }
        /**
         * The column number of the next character to be read by the parser.  *
         * This field is zero-based. (The first column in a line is 0.)
         *
         * This field reports the index at which the next character would be in the
         * line if the line were represented as a JavaScript string.  Note that this
         * *can* be different to a count based on the number of *Unicode characters*
         * due to how JavaScript handles astral plane characters.
         *
         * See [[column]] for a number that corresponds to a count of Unicode
         * characters.
         */
        get columnIndex() {
          return this.position - this.positionAtNewLine;
        }
        /**
         * Set an event listener on an event. The parser supports one handler per
         * event type. If you try to set an event handler over an existing handler,
         * the old handler is silently overwritten.
         *
         * @param name The event to listen to.
         *
         * @param handler The handler to set.
         */
        on(name, handler) {
          this[EVENT_NAME_TO_HANDLER_NAME[name]] = handler;
        }
        /**
         * Unset an event handler.
         *
         * @parma name The event to stop listening to.
         */
        off(name) {
          this[EVENT_NAME_TO_HANDLER_NAME[name]] = void 0;
        }
        /**
         * Make an error object. The error object will have a message that contains
         * the ``fileName`` option passed at the creation of the parser. If position
         * tracking was turned on, it will also have line and column number
         * information.
         *
         * @param message The message describing the error to report.
         *
         * @returns An error object with a properly formatted message.
         */
        makeError(message) {
          var _a;
          let msg = (_a = this.fileName) !== null && _a !== void 0 ? _a : "";
          if (this.trackPosition) {
            if (msg.length > 0) {
              msg += ":";
            }
            msg += `${this.line}:${this.column}`;
          }
          if (msg.length > 0) {
            msg += ": ";
          }
          return new Error(msg + message);
        }
        /**
         * Report a parsing error. This method is made public so that client code may
         * check for issues that are outside the scope of this project and can report
         * errors.
         *
         * @param message The error to report.
         *
         * @returns this
         */
        fail(message) {
          const err = this.makeError(message);
          const handler = this.errorHandler;
          if (handler === void 0) {
            throw err;
          } else {
            handler(err);
          }
          return this;
        }
        /**
         * Write a XML data to the parser.
         *
         * @param chunk The XML data to write.
         *
         * @returns this
         */
        // We do need object for the type here. Yes, it often causes problems
        // but not in this case.
        write(chunk) {
          if (this.closed) {
            return this.fail("cannot write after close; assign an onready handler.");
          }
          let end = false;
          if (chunk === null) {
            end = true;
            chunk = "";
          } else if (typeof chunk === "object") {
            chunk = chunk.toString();
          }
          if (this.carriedFromPrevious !== void 0) {
            chunk = `${this.carriedFromPrevious}${chunk}`;
            this.carriedFromPrevious = void 0;
          }
          let limit = chunk.length;
          const lastCode = chunk.charCodeAt(limit - 1);
          if (!end && // A trailing CR or surrogate must be carried over to the next
          // chunk.
          (lastCode === CR || lastCode >= 55296 && lastCode <= 56319)) {
            this.carriedFromPrevious = chunk[limit - 1];
            limit--;
            chunk = chunk.slice(0, limit);
          }
          const { stateTable } = this;
          this.chunk = chunk;
          this.i = 0;
          while (this.i < limit) {
            stateTable[this.state].call(this);
          }
          this.chunkPosition += limit;
          return end ? this.end() : this;
        }
        /**
         * Close the current stream. Perform final well-formedness checks and reset
         * the parser tstate.
         *
         * @returns this
         */
        close() {
          return this.write(null);
        }
        /**
         * Get a single code point out of the current chunk. This updates the current
         * position if we do position tracking.
         *
         * This is the algorithm to use for XML 1.0.
         *
         * @returns The character read.
         */
        getCode10() {
          const { chunk, i } = this;
          this.prevI = i;
          this.i = i + 1;
          if (i >= chunk.length) {
            return EOC;
          }
          const code = chunk.charCodeAt(i);
          this.column++;
          if (code < 55296) {
            if (code >= SPACE || code === TAB) {
              return code;
            }
            switch (code) {
              case NL:
                this.line++;
                this.column = 0;
                this.positionAtNewLine = this.position;
                return NL;
              case CR:
                if (chunk.charCodeAt(i + 1) === NL) {
                  this.i = i + 2;
                }
                this.line++;
                this.column = 0;
                this.positionAtNewLine = this.position;
                return NL_LIKE;
              default:
                this.fail("disallowed character.");
                return code;
            }
          }
          if (code > 56319) {
            if (!(code >= 57344 && code <= 65533)) {
              this.fail("disallowed character.");
            }
            return code;
          }
          const final = 65536 + (code - 55296) * 1024 + (chunk.charCodeAt(i + 1) - 56320);
          this.i = i + 2;
          if (final > 1114111) {
            this.fail("disallowed character.");
          }
          return final;
        }
        /**
         * Get a single code point out of the current chunk. This updates the current
         * position if we do position tracking.
         *
         * This is the algorithm to use for XML 1.1.
         *
         * @returns {number} The character read.
         */
        getCode11() {
          const { chunk, i } = this;
          this.prevI = i;
          this.i = i + 1;
          if (i >= chunk.length) {
            return EOC;
          }
          const code = chunk.charCodeAt(i);
          this.column++;
          if (code < 55296) {
            if (code > 31 && code < 127 || code > 159 && code !== LS || code === TAB) {
              return code;
            }
            switch (code) {
              case NL:
                this.line++;
                this.column = 0;
                this.positionAtNewLine = this.position;
                return NL;
              case CR: {
                const next = chunk.charCodeAt(i + 1);
                if (next === NL || next === NEL) {
                  this.i = i + 2;
                }
              }
              /* yes, fall through */
              case NEL:
              // 0x85
              case LS:
                this.line++;
                this.column = 0;
                this.positionAtNewLine = this.position;
                return NL_LIKE;
              default:
                this.fail("disallowed character.");
                return code;
            }
          }
          if (code > 56319) {
            if (!(code >= 57344 && code <= 65533)) {
              this.fail("disallowed character.");
            }
            return code;
          }
          const final = 65536 + (code - 55296) * 1024 + (chunk.charCodeAt(i + 1) - 56320);
          this.i = i + 2;
          if (final > 1114111) {
            this.fail("disallowed character.");
          }
          return final;
        }
        /**
         * Like ``getCode`` but with the return value normalized so that ``NL`` is
         * returned for ``NL_LIKE``.
         */
        getCodeNorm() {
          const c = this.getCode();
          return c === NL_LIKE ? NL : c;
        }
        unget() {
          this.i = this.prevI;
          this.column--;
        }
        /**
         * Capture characters into a buffer until encountering one of a set of
         * characters.
         *
         * @param chars An array of codepoints. Encountering a character in the array
         * ends the capture. (``chars`` may safely contain ``NL``.)
         *
         * @return The character code that made the capture end, or ``EOC`` if we hit
         * the end of the chunk. The return value cannot be NL_LIKE: NL is returned
         * instead.
         */
        captureTo(chars) {
          let { i: start } = this;
          const { chunk } = this;
          while (true) {
            const c = this.getCode();
            const isNLLike = c === NL_LIKE;
            const final = isNLLike ? NL : c;
            if (final === EOC || chars.includes(final)) {
              this.text += chunk.slice(start, this.prevI);
              return final;
            }
            if (isNLLike) {
              this.text += `${chunk.slice(start, this.prevI)}
`;
              start = this.i;
            }
          }
        }
        /**
         * Capture characters into a buffer until encountering a character.
         *
         * @param char The codepoint that ends the capture. **NOTE ``char`` MAY NOT
         * CONTAIN ``NL``.** Passing ``NL`` will result in buggy behavior.
         *
         * @return ``true`` if we ran into the character. Otherwise, we ran into the
         * end of the current chunk.
         */
        captureToChar(char) {
          let { i: start } = this;
          const { chunk } = this;
          while (true) {
            let c = this.getCode();
            switch (c) {
              case NL_LIKE:
                this.text += `${chunk.slice(start, this.prevI)}
`;
                start = this.i;
                c = NL;
                break;
              case EOC:
                this.text += chunk.slice(start);
                return false;
              default:
            }
            if (c === char) {
              this.text += chunk.slice(start, this.prevI);
              return true;
            }
          }
        }
        /**
         * Capture characters that satisfy ``isNameChar`` into the ``name`` field of
         * this parser.
         *
         * @return The character code that made the test fail, or ``EOC`` if we hit
         * the end of the chunk. The return value cannot be NL_LIKE: NL is returned
         * instead.
         */
        captureNameChars() {
          const { chunk, i: start } = this;
          while (true) {
            const c = this.getCode();
            if (c === EOC) {
              this.name += chunk.slice(start);
              return EOC;
            }
            if (!isNameChar(c)) {
              this.name += chunk.slice(start, this.prevI);
              return c === NL_LIKE ? NL : c;
            }
          }
        }
        /**
         * Skip white spaces.
         *
         * @return The character that ended the skip, or ``EOC`` if we hit
         * the end of the chunk. The return value cannot be NL_LIKE: NL is returned
         * instead.
         */
        skipSpaces() {
          while (true) {
            const c = this.getCodeNorm();
            if (c === EOC || !isS(c)) {
              return c;
            }
          }
        }
        setXMLVersion(version) {
          this.currentXMLVersion = version;
          if (version === "1.0") {
            this.isChar = isChar10;
            this.getCode = this.getCode10;
          } else {
            this.isChar = isChar11;
            this.getCode = this.getCode11;
          }
        }
        // STATE ENGINE METHODS
        // This needs to be a state separate from S_BEGIN_WHITESPACE because we want
        // to be sure never to come back to this state later.
        sBegin() {
          if (this.chunk.charCodeAt(0) === 65279) {
            this.i++;
            this.column++;
          }
          this.state = S_BEGIN_WHITESPACE;
        }
        sBeginWhitespace() {
          const iBefore = this.i;
          const c = this.skipSpaces();
          if (this.prevI !== iBefore) {
            this.xmlDeclPossible = false;
          }
          switch (c) {
            case LESS:
              this.state = S_OPEN_WAKA;
              if (this.text.length !== 0) {
                throw new Error("no-empty text at start");
              }
              break;
            case EOC:
              break;
            default:
              this.unget();
              this.state = S_TEXT;
              this.xmlDeclPossible = false;
          }
        }
        sDoctype() {
          var _a;
          const c = this.captureTo(DOCTYPE_TERMINATOR);
          switch (c) {
            case GREATER: {
              (_a = this.doctypeHandler) === null || _a === void 0 ? void 0 : _a.call(this, this.text);
              this.text = "";
              this.state = S_TEXT;
              this.doctype = true;
              break;
            }
            case EOC:
              break;
            default:
              this.text += String.fromCodePoint(c);
              if (c === OPEN_BRACKET) {
                this.state = S_DTD;
              } else if (isQuote(c)) {
                this.state = S_DOCTYPE_QUOTE;
                this.q = c;
              }
          }
        }
        sDoctypeQuote() {
          const q = this.q;
          if (this.captureToChar(q)) {
            this.text += String.fromCodePoint(q);
            this.q = null;
            this.state = S_DOCTYPE;
          }
        }
        sDTD() {
          const c = this.captureTo(DTD_TERMINATOR);
          if (c === EOC) {
            return;
          }
          this.text += String.fromCodePoint(c);
          if (c === CLOSE_BRACKET) {
            this.state = S_DOCTYPE;
          } else if (c === LESS) {
            this.state = S_DTD_OPEN_WAKA;
          } else if (isQuote(c)) {
            this.state = S_DTD_QUOTED;
            this.q = c;
          }
        }
        sDTDQuoted() {
          const q = this.q;
          if (this.captureToChar(q)) {
            this.text += String.fromCodePoint(q);
            this.state = S_DTD;
            this.q = null;
          }
        }
        sDTDOpenWaka() {
          const c = this.getCodeNorm();
          this.text += String.fromCodePoint(c);
          switch (c) {
            case BANG:
              this.state = S_DTD_OPEN_WAKA_BANG;
              this.openWakaBang = "";
              break;
            case QUESTION:
              this.state = S_DTD_PI;
              break;
            default:
              this.state = S_DTD;
          }
        }
        sDTDOpenWakaBang() {
          const char = String.fromCodePoint(this.getCodeNorm());
          const owb = this.openWakaBang += char;
          this.text += char;
          if (owb !== "-") {
            this.state = owb === "--" ? S_DTD_COMMENT : S_DTD;
            this.openWakaBang = "";
          }
        }
        sDTDComment() {
          if (this.captureToChar(MINUS)) {
            this.text += "-";
            this.state = S_DTD_COMMENT_ENDING;
          }
        }
        sDTDCommentEnding() {
          const c = this.getCodeNorm();
          this.text += String.fromCodePoint(c);
          this.state = c === MINUS ? S_DTD_COMMENT_ENDED : S_DTD_COMMENT;
        }
        sDTDCommentEnded() {
          const c = this.getCodeNorm();
          this.text += String.fromCodePoint(c);
          if (c === GREATER) {
            this.state = S_DTD;
          } else {
            this.fail("malformed comment.");
            this.state = S_DTD_COMMENT;
          }
        }
        sDTDPI() {
          if (this.captureToChar(QUESTION)) {
            this.text += "?";
            this.state = S_DTD_PI_ENDING;
          }
        }
        sDTDPIEnding() {
          const c = this.getCodeNorm();
          this.text += String.fromCodePoint(c);
          if (c === GREATER) {
            this.state = S_DTD;
          }
        }
        sText() {
          if (this.tags.length !== 0) {
            this.handleTextInRoot();
          } else {
            this.handleTextOutsideRoot();
          }
        }
        sEntity() {
          let { i: start } = this;
          const { chunk } = this;
          loop:
            while (true) {
              switch (this.getCode()) {
                case NL_LIKE:
                  this.entity += `${chunk.slice(start, this.prevI)}
`;
                  start = this.i;
                  break;
                case SEMICOLON: {
                  const { entityReturnState } = this;
                  const entity = this.entity + chunk.slice(start, this.prevI);
                  this.state = entityReturnState;
                  let parsed;
                  if (entity === "") {
                    this.fail("empty entity name.");
                    parsed = "&;";
                  } else {
                    parsed = this.parseEntity(entity);
                    this.entity = "";
                  }
                  if (entityReturnState !== S_TEXT || this.textHandler !== void 0) {
                    this.text += parsed;
                  }
                  break loop;
                }
                case EOC:
                  this.entity += chunk.slice(start);
                  break loop;
                default:
              }
            }
        }
        sOpenWaka() {
          const c = this.getCode();
          if (isNameStartChar(c)) {
            this.state = S_OPEN_TAG;
            this.unget();
            this.xmlDeclPossible = false;
          } else {
            switch (c) {
              case FORWARD_SLASH:
                this.state = S_CLOSE_TAG;
                this.xmlDeclPossible = false;
                break;
              case BANG:
                this.state = S_OPEN_WAKA_BANG;
                this.openWakaBang = "";
                this.xmlDeclPossible = false;
                break;
              case QUESTION:
                this.state = S_PI_FIRST_CHAR;
                break;
              default:
                this.fail("disallowed character in tag name");
                this.state = S_TEXT;
                this.xmlDeclPossible = false;
            }
          }
        }
        sOpenWakaBang() {
          this.openWakaBang += String.fromCodePoint(this.getCodeNorm());
          switch (this.openWakaBang) {
            case "[CDATA[":
              if (!this.sawRoot && !this.reportedTextBeforeRoot) {
                this.fail("text data outside of root node.");
                this.reportedTextBeforeRoot = true;
              }
              if (this.closedRoot && !this.reportedTextAfterRoot) {
                this.fail("text data outside of root node.");
                this.reportedTextAfterRoot = true;
              }
              this.state = S_CDATA;
              this.openWakaBang = "";
              break;
            case "--":
              this.state = S_COMMENT;
              this.openWakaBang = "";
              break;
            case "DOCTYPE":
              this.state = S_DOCTYPE;
              if (this.doctype || this.sawRoot) {
                this.fail("inappropriately located doctype declaration.");
              }
              this.openWakaBang = "";
              break;
            default:
              if (this.openWakaBang.length >= 7) {
                this.fail("incorrect syntax.");
              }
          }
        }
        sComment() {
          if (this.captureToChar(MINUS)) {
            this.state = S_COMMENT_ENDING;
          }
        }
        sCommentEnding() {
          var _a;
          const c = this.getCodeNorm();
          if (c === MINUS) {
            this.state = S_COMMENT_ENDED;
            (_a = this.commentHandler) === null || _a === void 0 ? void 0 : _a.call(this, this.text);
            this.text = "";
          } else {
            this.text += `-${String.fromCodePoint(c)}`;
            this.state = S_COMMENT;
          }
        }
        sCommentEnded() {
          const c = this.getCodeNorm();
          if (c !== GREATER) {
            this.fail("malformed comment.");
            this.text += `--${String.fromCodePoint(c)}`;
            this.state = S_COMMENT;
          } else {
            this.state = S_TEXT;
          }
        }
        sCData() {
          if (this.captureToChar(CLOSE_BRACKET)) {
            this.state = S_CDATA_ENDING;
          }
        }
        sCDataEnding() {
          const c = this.getCodeNorm();
          if (c === CLOSE_BRACKET) {
            this.state = S_CDATA_ENDING_2;
          } else {
            this.text += `]${String.fromCodePoint(c)}`;
            this.state = S_CDATA;
          }
        }
        sCDataEnding2() {
          var _a;
          const c = this.getCodeNorm();
          switch (c) {
            case GREATER: {
              (_a = this.cdataHandler) === null || _a === void 0 ? void 0 : _a.call(this, this.text);
              this.text = "";
              this.state = S_TEXT;
              break;
            }
            case CLOSE_BRACKET:
              this.text += "]";
              break;
            default:
              this.text += `]]${String.fromCodePoint(c)}`;
              this.state = S_CDATA;
          }
        }
        // We need this separate state to check the first character fo the pi target
        // with this.nameStartCheck which allows less characters than this.nameCheck.
        sPIFirstChar() {
          const c = this.getCodeNorm();
          if (this.nameStartCheck(c)) {
            this.piTarget += String.fromCodePoint(c);
            this.state = S_PI_REST;
          } else if (c === QUESTION || isS(c)) {
            this.fail("processing instruction without a target.");
            this.state = c === QUESTION ? S_PI_ENDING : S_PI_BODY;
          } else {
            this.fail("disallowed character in processing instruction name.");
            this.piTarget += String.fromCodePoint(c);
            this.state = S_PI_REST;
          }
        }
        sPIRest() {
          const { chunk, i: start } = this;
          while (true) {
            const c = this.getCodeNorm();
            if (c === EOC) {
              this.piTarget += chunk.slice(start);
              return;
            }
            if (!this.nameCheck(c)) {
              this.piTarget += chunk.slice(start, this.prevI);
              const isQuestion = c === QUESTION;
              if (isQuestion || isS(c)) {
                if (this.piTarget === "xml") {
                  if (!this.xmlDeclPossible) {
                    this.fail("an XML declaration must be at the start of the document.");
                  }
                  this.state = isQuestion ? S_XML_DECL_ENDING : S_XML_DECL_NAME_START;
                } else {
                  this.state = isQuestion ? S_PI_ENDING : S_PI_BODY;
                }
              } else {
                this.fail("disallowed character in processing instruction name.");
                this.piTarget += String.fromCodePoint(c);
              }
              break;
            }
          }
        }
        sPIBody() {
          if (this.text.length === 0) {
            const c = this.getCodeNorm();
            if (c === QUESTION) {
              this.state = S_PI_ENDING;
            } else if (!isS(c)) {
              this.text = String.fromCodePoint(c);
            }
          } else if (this.captureToChar(QUESTION)) {
            this.state = S_PI_ENDING;
          }
        }
        sPIEnding() {
          var _a;
          const c = this.getCodeNorm();
          if (c === GREATER) {
            const { piTarget } = this;
            if (piTarget.toLowerCase() === "xml") {
              this.fail("the XML declaration must appear at the start of the document.");
            }
            (_a = this.piHandler) === null || _a === void 0 ? void 0 : _a.call(this, {
              target: piTarget,
              body: this.text
            });
            this.piTarget = this.text = "";
            this.state = S_TEXT;
          } else if (c === QUESTION) {
            this.text += "?";
          } else {
            this.text += `?${String.fromCodePoint(c)}`;
            this.state = S_PI_BODY;
          }
          this.xmlDeclPossible = false;
        }
        sXMLDeclNameStart() {
          const c = this.skipSpaces();
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            return;
          }
          if (c !== EOC) {
            this.state = S_XML_DECL_NAME;
            this.name = String.fromCodePoint(c);
          }
        }
        sXMLDeclName() {
          const c = this.captureTo(XML_DECL_NAME_TERMINATOR);
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            this.name += this.text;
            this.text = "";
            this.fail("XML declaration is incomplete.");
            return;
          }
          if (!(isS(c) || c === EQUAL)) {
            return;
          }
          this.name += this.text;
          this.text = "";
          if (!this.xmlDeclExpects.includes(this.name)) {
            switch (this.name.length) {
              case 0:
                this.fail("did not expect any more name/value pairs.");
                break;
              case 1:
                this.fail(`expected the name ${this.xmlDeclExpects[0]}.`);
                break;
              default:
                this.fail(`expected one of ${this.xmlDeclExpects.join(", ")}`);
            }
          }
          this.state = c === EQUAL ? S_XML_DECL_VALUE_START : S_XML_DECL_EQ;
        }
        sXMLDeclEq() {
          const c = this.getCodeNorm();
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            this.fail("XML declaration is incomplete.");
            return;
          }
          if (isS(c)) {
            return;
          }
          if (c !== EQUAL) {
            this.fail("value required.");
          }
          this.state = S_XML_DECL_VALUE_START;
        }
        sXMLDeclValueStart() {
          const c = this.getCodeNorm();
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            this.fail("XML declaration is incomplete.");
            return;
          }
          if (isS(c)) {
            return;
          }
          if (!isQuote(c)) {
            this.fail("value must be quoted.");
            this.q = SPACE;
          } else {
            this.q = c;
          }
          this.state = S_XML_DECL_VALUE;
        }
        sXMLDeclValue() {
          const c = this.captureTo([this.q, QUESTION]);
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            this.text = "";
            this.fail("XML declaration is incomplete.");
            return;
          }
          if (c === EOC) {
            return;
          }
          const value = this.text;
          this.text = "";
          switch (this.name) {
            case "version": {
              this.xmlDeclExpects = ["encoding", "standalone"];
              const version = value;
              this.xmlDecl.version = version;
              if (!/^1\.[0-9]+$/.test(version)) {
                this.fail("version number must match /^1\\.[0-9]+$/.");
              } else if (!this.opt.forceXMLVersion) {
                this.setXMLVersion(version);
              }
              break;
            }
            case "encoding":
              if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(value)) {
                this.fail("encoding value must match /^[A-Za-z0-9][A-Za-z0-9._-]*$/.");
              }
              this.xmlDeclExpects = ["standalone"];
              this.xmlDecl.encoding = value;
              break;
            case "standalone":
              if (value !== "yes" && value !== "no") {
                this.fail('standalone value must match "yes" or "no".');
              }
              this.xmlDeclExpects = [];
              this.xmlDecl.standalone = value;
              break;
            default:
          }
          this.name = "";
          this.state = S_XML_DECL_SEPARATOR;
        }
        sXMLDeclSeparator() {
          const c = this.getCodeNorm();
          if (c === QUESTION) {
            this.state = S_XML_DECL_ENDING;
            return;
          }
          if (!isS(c)) {
            this.fail("whitespace required.");
            this.unget();
          }
          this.state = S_XML_DECL_NAME_START;
        }
        sXMLDeclEnding() {
          var _a;
          const c = this.getCodeNorm();
          if (c === GREATER) {
            if (this.piTarget !== "xml") {
              this.fail("processing instructions are not allowed before root.");
            } else if (this.name !== "version" && this.xmlDeclExpects.includes("version")) {
              this.fail("XML declaration must contain a version.");
            }
            (_a = this.xmldeclHandler) === null || _a === void 0 ? void 0 : _a.call(this, this.xmlDecl);
            this.name = "";
            this.piTarget = this.text = "";
            this.state = S_TEXT;
          } else {
            this.fail("The character ? is disallowed anywhere in XML declarations.");
          }
          this.xmlDeclPossible = false;
        }
        sOpenTag() {
          var _a;
          const c = this.captureNameChars();
          if (c === EOC) {
            return;
          }
          const tag = this.tag = {
            name: this.name,
            attributes: /* @__PURE__ */ Object.create(null)
          };
          this.name = "";
          if (this.xmlnsOpt) {
            this.topNS = tag.ns = /* @__PURE__ */ Object.create(null);
          }
          (_a = this.openTagStartHandler) === null || _a === void 0 ? void 0 : _a.call(this, tag);
          this.sawRoot = true;
          if (!this.fragmentOpt && this.closedRoot) {
            this.fail("documents may contain only one root.");
          }
          switch (c) {
            case GREATER:
              this.openTag();
              break;
            case FORWARD_SLASH:
              this.state = S_OPEN_TAG_SLASH;
              break;
            default:
              if (!isS(c)) {
                this.fail("disallowed character in tag name.");
              }
              this.state = S_ATTRIB;
          }
        }
        sOpenTagSlash() {
          if (this.getCode() === GREATER) {
            this.openSelfClosingTag();
          } else {
            this.fail("forward-slash in opening tag not followed by >.");
            this.state = S_ATTRIB;
          }
        }
        sAttrib() {
          const c = this.skipSpaces();
          if (c === EOC) {
            return;
          }
          if (isNameStartChar(c)) {
            this.unget();
            this.state = S_ATTRIB_NAME;
          } else if (c === GREATER) {
            this.openTag();
          } else if (c === FORWARD_SLASH) {
            this.state = S_OPEN_TAG_SLASH;
          } else {
            this.fail("disallowed character in attribute name.");
          }
        }
        sAttribName() {
          const c = this.captureNameChars();
          if (c === EQUAL) {
            this.state = S_ATTRIB_VALUE;
          } else if (isS(c)) {
            this.state = S_ATTRIB_NAME_SAW_WHITE;
          } else if (c === GREATER) {
            this.fail("attribute without value.");
            this.pushAttrib(this.name, this.name);
            this.name = this.text = "";
            this.openTag();
          } else if (c !== EOC) {
            this.fail("disallowed character in attribute name.");
          }
        }
        sAttribNameSawWhite() {
          const c = this.skipSpaces();
          switch (c) {
            case EOC:
              return;
            case EQUAL:
              this.state = S_ATTRIB_VALUE;
              break;
            default:
              this.fail("attribute without value.");
              this.text = "";
              this.name = "";
              if (c === GREATER) {
                this.openTag();
              } else if (isNameStartChar(c)) {
                this.unget();
                this.state = S_ATTRIB_NAME;
              } else {
                this.fail("disallowed character in attribute name.");
                this.state = S_ATTRIB;
              }
          }
        }
        sAttribValue() {
          const c = this.getCodeNorm();
          if (isQuote(c)) {
            this.q = c;
            this.state = S_ATTRIB_VALUE_QUOTED;
          } else if (!isS(c)) {
            this.fail("unquoted attribute value.");
            this.state = S_ATTRIB_VALUE_UNQUOTED;
            this.unget();
          }
        }
        sAttribValueQuoted() {
          const { q, chunk } = this;
          let { i: start } = this;
          while (true) {
            switch (this.getCode()) {
              case q:
                this.pushAttrib(this.name, this.text + chunk.slice(start, this.prevI));
                this.name = this.text = "";
                this.q = null;
                this.state = S_ATTRIB_VALUE_CLOSED;
                return;
              case AMP:
                this.text += chunk.slice(start, this.prevI);
                this.state = S_ENTITY;
                this.entityReturnState = S_ATTRIB_VALUE_QUOTED;
                return;
              case NL:
              case NL_LIKE:
              case TAB:
                this.text += `${chunk.slice(start, this.prevI)} `;
                start = this.i;
                break;
              case LESS:
                this.text += chunk.slice(start, this.prevI);
                this.fail("disallowed character.");
                return;
              case EOC:
                this.text += chunk.slice(start);
                return;
              default:
            }
          }
        }
        sAttribValueClosed() {
          const c = this.getCodeNorm();
          if (isS(c)) {
            this.state = S_ATTRIB;
          } else if (c === GREATER) {
            this.openTag();
          } else if (c === FORWARD_SLASH) {
            this.state = S_OPEN_TAG_SLASH;
          } else if (isNameStartChar(c)) {
            this.fail("no whitespace between attributes.");
            this.unget();
            this.state = S_ATTRIB_NAME;
          } else {
            this.fail("disallowed character in attribute name.");
          }
        }
        sAttribValueUnquoted() {
          const c = this.captureTo(ATTRIB_VALUE_UNQUOTED_TERMINATOR);
          switch (c) {
            case AMP:
              this.state = S_ENTITY;
              this.entityReturnState = S_ATTRIB_VALUE_UNQUOTED;
              break;
            case LESS:
              this.fail("disallowed character.");
              break;
            case EOC:
              break;
            default:
              if (this.text.includes("]]>")) {
                this.fail('the string "]]>" is disallowed in char data.');
              }
              this.pushAttrib(this.name, this.text);
              this.name = this.text = "";
              if (c === GREATER) {
                this.openTag();
              } else {
                this.state = S_ATTRIB;
              }
          }
        }
        sCloseTag() {
          const c = this.captureNameChars();
          if (c === GREATER) {
            this.closeTag();
          } else if (isS(c)) {
            this.state = S_CLOSE_TAG_SAW_WHITE;
          } else if (c !== EOC) {
            this.fail("disallowed character in closing tag.");
          }
        }
        sCloseTagSawWhite() {
          switch (this.skipSpaces()) {
            case GREATER:
              this.closeTag();
              break;
            case EOC:
              break;
            default:
              this.fail("disallowed character in closing tag.");
          }
        }
        // END OF STATE ENGINE METHODS
        handleTextInRoot() {
          let { i: start, forbiddenState } = this;
          const { chunk, textHandler: handler } = this;
          scanLoop:
            while (true) {
              switch (this.getCode()) {
                case LESS: {
                  this.state = S_OPEN_WAKA;
                  if (handler !== void 0) {
                    const { text } = this;
                    const slice = chunk.slice(start, this.prevI);
                    if (text.length !== 0) {
                      handler(text + slice);
                      this.text = "";
                    } else if (slice.length !== 0) {
                      handler(slice);
                    }
                  }
                  forbiddenState = FORBIDDEN_START;
                  break scanLoop;
                }
                case AMP:
                  this.state = S_ENTITY;
                  this.entityReturnState = S_TEXT;
                  if (handler !== void 0) {
                    this.text += chunk.slice(start, this.prevI);
                  }
                  forbiddenState = FORBIDDEN_START;
                  break scanLoop;
                case CLOSE_BRACKET:
                  switch (forbiddenState) {
                    case FORBIDDEN_START:
                      forbiddenState = FORBIDDEN_BRACKET;
                      break;
                    case FORBIDDEN_BRACKET:
                      forbiddenState = FORBIDDEN_BRACKET_BRACKET;
                      break;
                    case FORBIDDEN_BRACKET_BRACKET:
                      break;
                    default:
                      throw new Error("impossible state");
                  }
                  break;
                case GREATER:
                  if (forbiddenState === FORBIDDEN_BRACKET_BRACKET) {
                    this.fail('the string "]]>" is disallowed in char data.');
                  }
                  forbiddenState = FORBIDDEN_START;
                  break;
                case NL_LIKE:
                  if (handler !== void 0) {
                    this.text += `${chunk.slice(start, this.prevI)}
`;
                  }
                  start = this.i;
                  forbiddenState = FORBIDDEN_START;
                  break;
                case EOC:
                  if (handler !== void 0) {
                    this.text += chunk.slice(start);
                  }
                  break scanLoop;
                default:
                  forbiddenState = FORBIDDEN_START;
              }
            }
          this.forbiddenState = forbiddenState;
        }
        handleTextOutsideRoot() {
          let { i: start } = this;
          const { chunk, textHandler: handler } = this;
          let nonSpace = false;
          outRootLoop:
            while (true) {
              const code = this.getCode();
              switch (code) {
                case LESS: {
                  this.state = S_OPEN_WAKA;
                  if (handler !== void 0) {
                    const { text } = this;
                    const slice = chunk.slice(start, this.prevI);
                    if (text.length !== 0) {
                      handler(text + slice);
                      this.text = "";
                    } else if (slice.length !== 0) {
                      handler(slice);
                    }
                  }
                  break outRootLoop;
                }
                case AMP:
                  this.state = S_ENTITY;
                  this.entityReturnState = S_TEXT;
                  if (handler !== void 0) {
                    this.text += chunk.slice(start, this.prevI);
                  }
                  nonSpace = true;
                  break outRootLoop;
                case NL_LIKE:
                  if (handler !== void 0) {
                    this.text += `${chunk.slice(start, this.prevI)}
`;
                  }
                  start = this.i;
                  break;
                case EOC:
                  if (handler !== void 0) {
                    this.text += chunk.slice(start);
                  }
                  break outRootLoop;
                default:
                  if (!isS(code)) {
                    nonSpace = true;
                  }
              }
            }
          if (!nonSpace) {
            return;
          }
          if (!this.sawRoot && !this.reportedTextBeforeRoot) {
            this.fail("text data outside of root node.");
            this.reportedTextBeforeRoot = true;
          }
          if (this.closedRoot && !this.reportedTextAfterRoot) {
            this.fail("text data outside of root node.");
            this.reportedTextAfterRoot = true;
          }
        }
        pushAttribNS(name, value) {
          var _a;
          const { prefix, local } = this.qname(name);
          const attr = { name, prefix, local, value };
          this.attribList.push(attr);
          (_a = this.attributeHandler) === null || _a === void 0 ? void 0 : _a.call(this, attr);
          if (prefix === "xmlns") {
            const trimmed = value.trim();
            if (this.currentXMLVersion === "1.0" && trimmed === "") {
              this.fail("invalid attempt to undefine prefix in XML 1.0");
            }
            this.topNS[local] = trimmed;
            nsPairCheck(this, local, trimmed);
          } else if (name === "xmlns") {
            const trimmed = value.trim();
            this.topNS[""] = trimmed;
            nsPairCheck(this, "", trimmed);
          }
        }
        pushAttribPlain(name, value) {
          var _a;
          const attr = { name, value };
          this.attribList.push(attr);
          (_a = this.attributeHandler) === null || _a === void 0 ? void 0 : _a.call(this, attr);
        }
        /**
         * End parsing. This performs final well-formedness checks and resets the
         * parser to a clean state.
         *
         * @returns this
         */
        end() {
          var _a, _b;
          if (!this.sawRoot) {
            this.fail("document must contain a root element.");
          }
          const { tags } = this;
          while (tags.length > 0) {
            const tag = tags.pop();
            this.fail(`unclosed tag: ${tag.name}`);
          }
          if (this.state !== S_BEGIN && this.state !== S_TEXT) {
            this.fail("unexpected end.");
          }
          const { text } = this;
          if (text.length !== 0) {
            (_a = this.textHandler) === null || _a === void 0 ? void 0 : _a.call(this, text);
            this.text = "";
          }
          this._closed = true;
          (_b = this.endHandler) === null || _b === void 0 ? void 0 : _b.call(this);
          this._init();
          return this;
        }
        /**
         * Resolve a namespace prefix.
         *
         * @param prefix The prefix to resolve.
         *
         * @returns The namespace URI or ``undefined`` if the prefix is not defined.
         */
        resolve(prefix) {
          var _a, _b;
          let uri = this.topNS[prefix];
          if (uri !== void 0) {
            return uri;
          }
          const { tags } = this;
          for (let index = tags.length - 1; index >= 0; index--) {
            uri = tags[index].ns[prefix];
            if (uri !== void 0) {
              return uri;
            }
          }
          uri = this.ns[prefix];
          if (uri !== void 0) {
            return uri;
          }
          return (_b = (_a = this.opt).resolvePrefix) === null || _b === void 0 ? void 0 : _b.call(_a, prefix);
        }
        /**
         * Parse a qname into its prefix and local name parts.
         *
         * @param name The name to parse
         *
         * @returns
         */
        qname(name) {
          const colon = name.indexOf(":");
          if (colon === -1) {
            return { prefix: "", local: name };
          }
          const local = name.slice(colon + 1);
          const prefix = name.slice(0, colon);
          if (prefix === "" || local === "" || local.includes(":")) {
            this.fail(`malformed name: ${name}.`);
          }
          return { prefix, local };
        }
        processAttribsNS() {
          var _a;
          const { attribList } = this;
          const tag = this.tag;
          {
            const { prefix, local } = this.qname(tag.name);
            tag.prefix = prefix;
            tag.local = local;
            const uri = tag.uri = (_a = this.resolve(prefix)) !== null && _a !== void 0 ? _a : "";
            if (prefix !== "") {
              if (prefix === "xmlns") {
                this.fail('tags may not have "xmlns" as prefix.');
              }
              if (uri === "") {
                this.fail(`unbound namespace prefix: ${JSON.stringify(prefix)}.`);
                tag.uri = prefix;
              }
            }
          }
          if (attribList.length === 0) {
            return;
          }
          const { attributes } = tag;
          const seen = /* @__PURE__ */ new Set();
          for (const attr of attribList) {
            const { name, prefix, local } = attr;
            let uri;
            let eqname;
            if (prefix === "") {
              uri = name === "xmlns" ? XMLNS_NAMESPACE : "";
              eqname = name;
            } else {
              uri = this.resolve(prefix);
              if (uri === void 0) {
                this.fail(`unbound namespace prefix: ${JSON.stringify(prefix)}.`);
                uri = prefix;
              }
              eqname = `{${uri}}${local}`;
            }
            if (seen.has(eqname)) {
              this.fail(`duplicate attribute: ${eqname}.`);
            }
            seen.add(eqname);
            attr.uri = uri;
            attributes[name] = attr;
          }
          this.attribList = [];
        }
        processAttribsPlain() {
          const { attribList } = this;
          const attributes = this.tag.attributes;
          for (const { name, value } of attribList) {
            if (attributes[name] !== void 0) {
              this.fail(`duplicate attribute: ${name}.`);
            }
            attributes[name] = value;
          }
          this.attribList = [];
        }
        /**
         * Handle a complete open tag. This parser code calls this once it has seen
         * the whole tag. This method checks for well-formeness and then emits
         * ``onopentag``.
         */
        openTag() {
          var _a;
          this.processAttribs();
          const { tags } = this;
          const tag = this.tag;
          tag.isSelfClosing = false;
          (_a = this.openTagHandler) === null || _a === void 0 ? void 0 : _a.call(this, tag);
          tags.push(tag);
          this.state = S_TEXT;
          this.name = "";
        }
        /**
         * Handle a complete self-closing tag. This parser code calls this once it has
         * seen the whole tag. This method checks for well-formeness and then emits
         * ``onopentag`` and ``onclosetag``.
         */
        openSelfClosingTag() {
          var _a, _b, _c;
          this.processAttribs();
          const { tags } = this;
          const tag = this.tag;
          tag.isSelfClosing = true;
          (_a = this.openTagHandler) === null || _a === void 0 ? void 0 : _a.call(this, tag);
          (_b = this.closeTagHandler) === null || _b === void 0 ? void 0 : _b.call(this, tag);
          const top = this.tag = (_c = tags[tags.length - 1]) !== null && _c !== void 0 ? _c : null;
          if (top === null) {
            this.closedRoot = true;
          }
          this.state = S_TEXT;
          this.name = "";
        }
        /**
         * Handle a complete close tag. This parser code calls this once it has seen
         * the whole tag. This method checks for well-formeness and then emits
         * ``onclosetag``.
         */
        closeTag() {
          const { tags, name } = this;
          this.state = S_TEXT;
          this.name = "";
          if (name === "") {
            this.fail("weird empty close tag.");
            this.text += "</>";
            return;
          }
          const handler = this.closeTagHandler;
          let l = tags.length;
          while (l-- > 0) {
            const tag = this.tag = tags.pop();
            this.topNS = tag.ns;
            handler === null || handler === void 0 ? void 0 : handler(tag);
            if (tag.name === name) {
              break;
            }
            this.fail("unexpected close tag.");
          }
          if (l === 0) {
            this.closedRoot = true;
          } else if (l < 0) {
            this.fail(`unmatched closing tag: ${name}.`);
            this.text += `</${name}>`;
          }
        }
        /**
         * Resolves an entity. Makes any necessary well-formedness checks.
         *
         * @param entity The entity to resolve.
         *
         * @returns The parsed entity.
         */
        parseEntity(entity) {
          if (entity[0] !== "#") {
            const defined = this.ENTITIES[entity];
            if (defined !== void 0) {
              return defined;
            }
            this.fail(this.isName(entity) ? "undefined entity." : "disallowed character in entity name.");
            return `&${entity};`;
          }
          let num = NaN;
          if (entity[1] === "x" && /^#x[0-9a-f]+$/i.test(entity)) {
            num = parseInt(entity.slice(2), 16);
          } else if (/^#[0-9]+$/.test(entity)) {
            num = parseInt(entity.slice(1), 10);
          }
          if (!this.isChar(num)) {
            this.fail("malformed character entity.");
            return `&${entity};`;
          }
          return String.fromCodePoint(num);
        }
      };
      exports.SaxesParser = SaxesParser;
    }
  });

  // catalog/compiler.cjs
  var require_compiler = __commonJS({
    "catalog/compiler.cjs"(exports, module) {
      init_define_TOOLTIP_HTML_ENTITIES();
      init_define_TOOLTIP_MAGIC_TYPES();
      var { SaxesParser } = require_saxes();
      var directories = ["data/items", "data/items/equipment_mods", "data/crafting", "data/enemy_properties"];
      var lists = directories.map((dir) => dir + "/list.xml");
      var equipment = "data/equipment/equipment_config.xml";
      var bullets = "data/items/bullets_cases.xml";
      var dict = () => /* @__PURE__ */ Object.create(null);
      var asArray = (value) => Array.isArray(value) ? value : value == null ? [] : [value];
      var isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
      function xml(text, file) {
        const parser = new SaxesParser();
        const stack = [];
        let root;
        const appendText = (value) => {
          if (!stack.length) return;
          const content = stack[stack.length - 1].content;
          if (typeof content[content.length - 1] === "string") content[content.length - 1] += value;
          else content.push(value);
        };
        parser.on("doctype", () => {
          throw Error("DTD/entities are not catalog inputs");
        });
        parser.on("opentag", ({ name, attributes }) => {
          if (stack.length >= 128) throw Error("XML nesting exceeds 128");
          const node = { name, attributes, content: [] };
          if (stack.length) stack[stack.length - 1].content.push(node);
          else root = node;
          stack.push(node);
        });
        parser.on("closetag", () => stack.pop());
        parser.on("text", appendText);
        parser.on("cdata", appendText);
        try {
          parser.write(text).close();
        } catch (error) {
          throw Error(file + ": " + error.message);
        }
        return root;
      }
      function children(node, tag) {
        return node.content.filter((child) => typeof child !== "string" && (!tag || child.name === tag));
      }
      function directText(node) {
        return node.content.filter((value) => typeof value === "string").join("");
      }
      function scalar(value) {
        if (/^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?\s*$/i.test(value)) {
          const number = Number(value);
          if (!Number.isFinite(number)) throw Error("Non-finite number in static Tooltip data");
          return number;
        }
        if (/^\s*[-+]?0x[\da-f]+\s*$/i.test(value)) return parseInt(value, 16);
        if (["true", "True", "TRUE"].includes(value)) return true;
        if (["false", "False", "FALSE"].includes(value)) return false;
        return value;
      }
      function decodeHtml(value) {
        return value.replace(/&([^&;]{0,10});/g, (whole, name) => {
          if (Object.hasOwn(define_TOOLTIP_HTML_ENTITIES_default, name)) return define_TOOLTIP_HTML_ENTITIES_default[name];
          const hex = /^#[xX]([\da-fA-F]+)$/.exec(name);
          if (!hex && !/^#\d+$/.test(name)) return whole;
          const code = parseInt(hex ? hex[1] : name.slice(1), hex ? 16 : 10) & 65535;
          return code ? String.fromCharCode(code) : "";
        });
      }
      function xmlValue(node) {
        const attributes = dict();
        for (const [key, value] of Object.entries(node.attributes)) attributes[key] = scalar(value);
        if (!children(node).length) {
          const text = directText(node);
          return text.trim() ? scalar(text) : Object.keys(attributes).length ? attributes : "";
        }
        for (const child of node.content) {
          let key, value;
          if (typeof child === "string") {
            if (!child.trim()) continue;
            key = "null";
            value = scalar(child);
          } else {
            key = child.name;
            if (key === "CaseSwitch") throw Error("Runtime CaseSwitch cannot be baked into Tooltip catalog");
            value = key === "Description" || key === "MaterialDetail" ? decodeHtml(directText(child)) : xmlValue(child);
          }
          if (Object.hasOwn(attributes, key)) attributes[key] = asArray(attributes[key]).concat([value]);
          else attributes[key] = value;
        }
        return attributes;
      }
      function itemView(value) {
        if (Array.isArray(value)) return value.map(itemView);
        if (!isMap(value)) return value;
        const out = dict();
        for (const key of Object.keys(value).reverse()) if (!key.startsWith("__")) out[key] = itemView(value[key]);
        return out;
      }
      function words(value) {
        const out = dict();
        for (const word of String(value).split(",")) if (word.trim()) out[word.trim()] = true;
        return out;
      }
      function normalizeRifleConversion(mod) {
        const conversion = mod.damageConversion;
        if (conversion === void 0) return;
        const barrel = mod.name === "\u5F3A\u5316\u91D1\u5C5E\u7BA1";
        const target = mod.name === "\u900F\u955C" ? "\u7CBE\u82F1" : mod.name === "\u7A81\u51FB\u578B\u5149\u5B66\u7784\u5177" ? "\u9996\u9886" : "";
        const when = conversion && conversion.when;
        const conditions = when ? asArray(when.cond) : [];
        const keys = Object.keys(conversion || {}).sort().join(",");
        const expected = [{ op: "oneOf", path: "weapontype", value: "\u6218\u6597\u6B65\u67AA,\u72D9\u51FB\u6B65\u67AA" }];
        if (!barrel) expected.push({ op: "is", path: "data.criticalhit", value: "\u6EE1\u8840\u66B4\u51FB" });
        if (!barrel && !target || !isMap(conversion) || keys !== (barrel ? "contract,kind,when" : "contract,kind,target,when") || conversion.contract !== "rifle-native-v1" || conversion.kind !== (barrel ? "physical" : "specialize") || !barrel && conversion.target !== target || !isMap(when) || Object.keys(when).sort().join(",") !== "cond,mode" || when.mode !== "all" || conditions.length !== expected.length || conditions.some((row, index) => !isMap(row) || Object.keys(row).sort().join(",") !== "op,path,value" || row.op !== expected[index].op || row.path !== expected[index].path || row.value !== expected[index].value)) {
          throw Error("Unsupported damageConversion: " + mod.name);
        }
        when.cond = conditions;
      }
      function normalizeMod(mod) {
        for (const key of [
          "weapontype",
          "excludeWeapontype",
          "grantsWeapontype",
          "grantsUse",
          "provideTags",
          "requireTags",
          "excludeBulletTypes",
          "requireBulletTypes"
        ]) {
          if (mod[key]) mod[key.replace(/s$/, "") + "Dict"] = words(mod[key]);
        }
        if (!mod.detachPolicy) mod.detachPolicy = "single";
        if (mod.tag) mod.tagValue = mod.tag;
        function ratios(block) {
          for (const kind of ["percentage", "multiplier"]) {
            for (const [key, value] of Object.entries(block[kind] || {})) {
              if (typeof value !== "number") throw Error("Non-numeric " + mod.name + "." + kind + "." + key);
              block[kind][key] = value * 0.01;
            }
          }
        }
        function cases(branch, field, useTags, convertRatios) {
          const entries = asArray(branch[field]);
          for (const row of entries) {
            if (convertRatios) ratios(row);
            if (row.name) row.lookupDict = words(row.name);
            else row._isDefault = true;
            if (useTags) {
              for (const key of ["provideTags", "requireTags"])
                if (row[key]) row[key.slice(0, -1) + "Dict"] = words(row[key]);
            }
          }
          delete branch[field];
          branch[field + "Cases"] = entries;
        }
        const stats = mod.stats || {};
        if (!isMap(stats)) throw Error("Invalid stats: " + mod.name);
        ratios(stats);
        for (const [key, field] of [
          ["baseSwitch", "value"],
          ["useSwitch", "use"],
          ["tagSwitch", "tag"],
          ["bulletSwitch", "bullet"]
        ]) {
          if (!stats[key]) continue;
          cases(stats[key], field, key === "useSwitch", true);
          if (key === "baseSwitch" && !stats[key].path) stats[key].path = "data.damagetype";
        }
        if (mod.skillSwitch) cases(mod.skillSwitch, "use", false, false);
        normalizeRifleConversion(mod);
        return mod;
      }
      function layout(sources, tolerateRecipeList = false) {
        function entries(dir, tag, suffix = "") {
          const file = dir + "/list.xml";
          return children(xml(sources[file], file), tag).map((node) => {
            const name = directText(node);
            if (!name || name.trim() !== name || /[\\:\x00-\x1f]/.test(name) || name.split("/").some((part) => !part || part === "." || part === ".."))
              throw Error(file + ": invalid entry " + name);
            return dir + "/" + name + suffix;
          });
        }
        const plan = {
          sets: entries(directories[0], "itemSets"),
          items: entries(directories[0], "items"),
          mods: entries(directories[1], "items"),
          recipes: [],
          enemies: entries(directories[3], "items")
        };
        try {
          plan.recipes = entries(directories[2], "list", ".json");
        } catch (error) {
          if (!tolerateRecipeList) throw error;
          plan.recipeListError = error.message;
        }
        return plan;
      }
      function sourcePaths(sources, tolerateRecipeList = false) {
        const plan = layout(sources, tolerateRecipeList);
        return [
          .../* @__PURE__ */ new Set([
            ...lists,
            equipment,
            bullets,
            ...plan.sets,
            ...plan.items,
            ...plan.mods,
            ...plan.recipes,
            ...plan.enemies
          ])
        ];
      }
      function compile(sources, checkout = false) {
        const paths = layout(sources, checkout);
        const parse = (file) => xml(sources[file], file);
        const sets = dict(), items = dict(), mods = dict(), recipesUsing = dict(), enemyNames = dict(), bulletDisplayNames = dict();
        const duplicateItems = [];
        for (const file of paths.sets)
          for (const node of children(parse(file), "set")) {
            const row = xmlValue(node);
            sets[row.id] = row;
          }
        for (const file of paths.items)
          for (const node of children(parse(file), "item")) {
            const item = xmlValue(node);
            if (typeof item.name !== "string" || !item.name) throw Error(file + ": item is missing its name");
            delete item.id;
            delete item.balance;
            if (Object.hasOwn(sets, item.setId)) {
              const meta = sets[item.setId];
              item.setName = meta.name || "";
              item.setOrder = meta.order || 0;
            }
            const view = itemView(item);
            if (Object.hasOwn(items, item.name))
              duplicateItems.push({
                name: item.name,
                same: JSON.stringify(items[item.name]) === JSON.stringify(view)
              });
            else items[item.name] = view;
          }
        for (const file of paths.mods) {
          const doc = xmlValue(parse(file));
          for (const row of asArray(doc.mod)) {
            if (typeof row.name !== "string" || !row.name) throw Error(file + ": mod is missing its name");
            if (Object.hasOwn(mods, row.name)) throw Error(file + ": duplicate mod " + row.name);
            row.modGrade = doc.modGrade ?? null;
            row.catalogScope = doc.catalogScope ?? null;
            mods[row.name] = normalizeMod(row);
          }
        }
        const levelStatList = [];
        for (const cfg of children(parse(equipment), "EquipmentConfig"))
          for (const group of children(cfg, "LevelStatList"))
            for (const level of children(group, "Level")) {
              if (Number(level.attributes.index) !== levelStatList.length)
                throw Error(equipment + ": invalid level index");
              levelStatList.push(scalar(directText(level)));
            }
        let recipes = dict();
        let diagnostic = paths.recipeListError;
        let recipeTargets;
        try {
          recipes = compileRecipes(sources, paths.recipes, items);
        } catch (error) {
          if (!checkout) throw error;
          diagnostic = error.message;
          if (!paths.recipeListError) recipeTargets = scanRecipeTargets(sources, paths.recipes);
        }
        for (const [product, recipe] of Object.entries(recipes))
          for (const name of new Set(recipe.materials.map((row) => row.name)))
            (recipesUsing[name] || (recipesUsing[name] = [])).push(product);
        for (const names of Object.values(recipesUsing)) names.sort();
        for (const file of paths.enemies)
          for (const node of children(parse(file))) {
            const name = children(node, "displayname")[0];
            enemyNames[node.name] = name && directText(name) || node.name;
          }
        const bulletDoc = parse(bullets);
        const chainPrefixes = [];
        for (const node of children(bulletDoc, "chainTemplate")) {
          const prefixNode = children(node, "prefix")[0];
          const prefix = prefixNode ? directText(prefixNode).trim() : "";
          if (prefix) chainPrefixes.push(prefix);
        }
        const chainUnits = [];
        for (const node of children(bulletDoc, "bullet")) {
          const nameNode = children(node, "name")[0];
          const name = nameNode ? directText(nameNode).trim() : "";
          if (!name) continue;
          const displayNode = children(node, "displayname")[0];
          const display = displayNode ? directText(displayNode).trim() : "";
          if (display) {
            if (Object.hasOwn(bulletDisplayNames, name) && bulletDisplayNames[name] !== display) {
              throw Error(bullets + ": conflicting displayname for bullet " + name);
            }
            bulletDisplayNames[name] = display;
            if (children(node, "chainUnit").length) chainUnits.push({ name, display });
          }
        }
        for (const prefix of chainPrefixes) {
          for (const unit of chainUnits) {
            const combo = prefix + "-" + unit.name;
            if (!Object.hasOwn(bulletDisplayNames, combo)) bulletDisplayNames[combo] = unit.display;
          }
        }
        const magicDamageTypes = Object.fromEntries(define_TOOLTIP_MAGIC_TYPES_default.map((name) => [name, true]));
        const payload = {
          items,
          mods,
          levelStatList,
          recipes,
          recipesUsing,
          obtainRecords: {},
          enemyNames,
          bulletDisplayNames,
          magicDamageTypes
        };
        if (diagnostic) {
          payload.recipesUnavailable = true;
          if (recipeTargets) payload.recipeTargets = recipeTargets;
        }
        return { payload, duplicateItems, diagnostic };
      }
      function scanRecipeTargets(sources, paths) {
        if (!paths.length) return void 0;
        const targets = dict();
        for (const file of paths) {
          let rows;
          try {
            rows = JSON.parse(sources[file].replace(/^\uFEFF/, ""));
          } catch {
            return void 0;
          }
          if (!Array.isArray(rows)) return void 0;
          for (const row of rows) {
            if (!row || typeof row !== "object") return void 0;
            if (typeof row.name === "string" && row.name) targets[row.name] = true;
            if (Array.isArray(row.materials)) {
              for (const encoded of row.materials) {
                if (typeof encoded !== "string") continue;
                const mat = encoded.split("#")[0];
                if (mat) targets[mat] = true;
              }
            }
          }
        }
        return targets;
      }
      function compileRecipes(sources, paths, items) {
        const recipes = dict();
        for (const file of paths.slice().reverse()) {
          let rows;
          try {
            rows = JSON.parse(sources[file].replace(/^\uFEFF/, ""));
          } catch (error) {
            throw Error(file + ": " + error.message);
          }
          if (!Array.isArray(rows)) throw Error(file + ": expected recipe array");
          for (const row of rows) {
            const where = file + " / " + (row?.recipeId || row?.name || "?");
            if (!row || typeof row.name !== "string" || !Object.hasOwn(items, row.name))
              throw Error(where + " / name: unknown product " + row?.name);
            const entries = row.materials === void 0 ? [] : row.materials;
            if (!Array.isArray(entries)) throw Error(where + " / materials: expected array");
            const materials = entries.map((encoded, i) => {
              const quantity = typeof encoded === "string" && encoded.includes("##");
              const parts = typeof encoded === "string" ? encoded.split(quantity ? "##" : "#") : [];
              const value = parts.length >= 2 ? scalar(parts[1]) : null;
              if (!Object.hasOwn(items, parts[0]) || !Number.isSafeInteger(value) || value < 0 || parts.length > 3)
                throw Error(where + " / materials[" + i + "]: invalid material or amount " + encoded);
              const req = { name: parts[0], value, isQuantity: quantity };
              if (parts[2]) req.tier = parts[2];
              return req;
            });
            recipes[row.name] = { materials };
          }
        }
        return recipes;
      }
      function archive(items) {
        const records = [];
        for (const [name, item] of Object.entries(items)) {
          if (item.type !== "\u6B66\u5668" && item.type !== "\u9632\u5177" && item.use !== "\u624B\u96F7") continue;
          const record = { icon: item.icon, use: item.use };
          if (item.displayname && item.displayname !== name) record.label = item.displayname;
          if (item.setName) record.set = item.setName;
          if (typeof item.description === "string") record.description = item.description.trim();
          for (const key of ["level", "power", "defence", "damage", "hp", "mp"])
            if (Number.isFinite(item.data?.[key])) record[key] = item.data[key];
          records.push("  " + JSON.stringify(name) + ":" + JSON.stringify(record));
        }
        return '{"version":1,"items":{\n' + records.join(",\n") + "\n}}\n";
      }
      function serialize(payloadJson, digest) {
        return '{"version":1,"contentVersion":"sha256:' + digest + '",' + payloadJson.slice(1) + "\n";
      }
      module.exports = {
        lists,
        sourcePaths,
        compile,
        archive,
        serialize,
        listJson: JSON.stringify(lists),
        pathsJson: (sources) => JSON.stringify(sourcePaths(JSON.parse(sources), true)),
        checkout: (sources) => {
          const { payload, diagnostic } = compile(JSON.parse(sources), true);
          return { payload: JSON.stringify(payload), diagnostic: diagnostic || "" };
        },
        archiveJson: (payload) => archive(JSON.parse(payload).items)
      };
    }
  });
  return require_compiler();
})();
