# 上游沟通草稿（未发送）

## AVM1 SharedObject storage provider: first read refusal is swallowed before a later successful flush

Tested with the published `@swf2es/player` and `@swf2es/codegen` 0.1.66 in Node 24.24.0. No game assets or player saves are involved.

A provider whose first `get` throws, but whose `set` is available, does not cause `SharedObject.getLocal` to fail. The returned object can be populated and `flush()` then returns `true`; in the isolated sample, `set` accepts a new 40-byte SOL. A provider whose `set` throws instead makes nonempty `flush` return `false`.

Reproduction: run the `headless.mjs` consumer qualification slice against the hash-locked public `09-stroke` synthetic SWF. The scripting API obtains `_global.SharedObject.getLocal("probe")`, writes `data.n=42`, and calls `flush`. The `read-denied` observation in `headless-final.json` is `get=1,set=1,flush=true,bytes=40`.

The safe embedder workaround tested here is to latch any storage read failure and reject subsequent writes/deletes for that storage session. A separate host error flag must remain visible: empty `flush` returns true without calling the provider, so it cannot clear that flag.

Question: is swallowing a provider read refusal intentional as distinct from missing/corrupt SOL data? If so, documenting the required provider failure latch would avoid accidentally treating an unreadable existing save as an empty new save. An explicit read-error channel would also let embedders fail closed without altering Flash's ordinary absent-save semantics.

This draft does not request an asynchronous bridge to masquerade as synchronous flush, and does not claim browser `setItem` or a RAM provider proves physical durability.

## Other narrowly scoped API notes

- AVM1 `Sound.loadSound` still returns undefined without fetching; an XML.load on the same supplied fetch host serves as the positive control. Confirm intended implementation scope before using old single-SWF games as external-MP3 qualification.
- Actual CLI 0.1.66 produces `manifest.compiler.version="0.0.0"`, with a stable compiler identity. Consumers bind npm integrity and that identity; confirm whether the placeholder version field is expected.
- Native MovieClip methods cannot be hooked through the SWF-own-function Hook API. The constraint is useful and should be explicit to instrumentation consumers.
