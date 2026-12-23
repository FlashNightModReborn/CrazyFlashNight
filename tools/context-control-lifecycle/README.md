# Context control lifecycle regression gate (#535)

The persistent entry is `tools/test-context-control-lifecycle.js`. It reads the
frozen baseline with `git show` and the candidate from the checkout. It executes
the actual AS2 method bodies through the repository's existing syntax/type erasure
adapters. It does not rewrite production methods as a JavaScript business model.

## Reproduce

From the repository root:

```bash
node tools/test-context-control-lifecycle.js \
  --baseline-ref 7ff12665d100a0a0f0a22fef9f8e30035bba9071 \
  --stage all \
  --out /tmp/cfn535-context-evidence

node tools/test-firearm-lifecycle.js
node tools/test-tooltip-input-projection.js
```

After #541, the current candidate uses the formal unwrapped skill entry. A shallow
checkout can run `--stage candidate` without any historical Git objects. The
retirement assertion requires the old `CfxSalvoPatch.as` source to be absent and
`CfxAncientBoot` to retain the independent turret entry. No candidate scenario
loads a legacy wrapper by default.

To reproduce the former compatibility experiment explicitly, add the frozen
restoration checkpoint (never a local production copy):

```bash
node tools/test-context-control-lifecycle.js --stage candidate \
  --historical-salvo-ref 18750bf6eb399d6aa5d4b982e82d984c2e31c8ec \
  --out /tmp/cfn541-historical-context-comparator
```

These rows are labeled `candidate-with-historical-wrapper`; the receipt records
the historical source hash and `historicalSalvoRef`. They compare compatibility
and do not claim the wrapper is reachable in the candidate. The independent
#541 q=1 / pose / resource differential and intentional mutations are in
`tools/issue541/test-transactions.cjs`.

The actual current XPML controller now requires the formal Factory shot receipt.
Reinjecting the frozen wrapper swallows that receipt, so the real XPML five-shot
assertion is deliberately **EXPECTED_FAIL**, tagged `historical-wrapper-negative`.
The current default has 148 PASS + the three existing mutation EXPECTED_FAIL;
the opt-in reinjection has 147 PASS + four EXPECTED_FAIL, with no unexpected
failures. This extra negative case demonstrates an invalid reinjection into the
current architecture; it is not a claim that the historical real version fired
only one rocket. Its own frozen q=1 comparator still records five rockets.

The entry also accepts `--repo /absolute/checkout`; it does not depend on the
invocation working directory. `--stage baseline`, `minimal`, and `candidate`
isolate the three routes. An unknown stage is an error. Node.js and a checkout
containing the frozen Git object are required; no package installation is needed.

Each case emits one JSON line. `--out` writes
`context-control-differential.json`, including the complete result list, source
digests, runner/adapter digests, counted observations and explicit native status.
Keep bulky receipts outside the repository. Exit code 0 requires every ordinary
case to pass and every registered negative case to fail by an assertion. A parser,
adapter or collaborator exception cannot count as a successful negative control.

## Evidence boundaries

| Route | Executed source | Scope |
| --- | --- | --- |
| Frozen baseline | AS2 bodies from the full baseline commit | Slot overwrite/restore counterexamples and ordinary input/resource/intent regression |
| Minimal A | Embedded isolated AS2 singleton capability implementation | Strong no-slot-write alternative with activation token, exact revoke, stable descriptor and read-only selection; only capability and fixed-slot-sequence experiments, not a production migration |
| B: bounded ability ownership | Current ContextControlService and consumers | Four-entry local collection, activation token, read-only shared resolution and deterministic priority |
| C: existing input/intent seam | Actual baseline and candidate input/intent bodies | Ordinary hold semantics, single-use short TTL, subweapon's existing minimal branch, selected identity pin and direct-entry mailbox admission |
| Selected B+C composition | Current AS2 production bodies | B owns durable capability/display selection; C admits and consumes one selected action; business owners handle resource/exit transactions |
| Mutation controls | Guarded edits to temporary source text only | Deliberate stale snapshot, late-token successor deletion and wrong `WeaponSkill` event; production files remain unchanged |

The same fixed sequence—activate, 60 reads, external replacement B, 60 reads,
revoke—runs against all three routes. Its oracle is simply that the current base
slot remains B. Additional oracles check exact event/transaction counts and that
late retirement of A leaves current activation B selected. The oracle does not
copy resolver priority or lifecycle algorithms.

The singleton alternative intentionally rejects a second concurrent contribution;
its multi-mode/priority experiment is an expected rejection, not evidence that a
single-control design is unfit for the current turret alone. The candidate's
four-entry behavior is a bounded extensibility experiment. Neither route receives
a native speedup claim from the logical operation counts.

C is evaluated separately from the frozen baseline: the baseline is a behavioral
reference, not an architecture option. Its executable probes are the real mailbox
TTL/cancel/mode/equipment tests and the current subweapon reload-intent branch.
They prove the mailbox admits a short-lived action and does not retain a durable
ability. The judgment that an input-private branch alone would leave HUD,
resource projection and direct release without one shared authority is a source
architecture assessment; no unimplemented fourth full solution is marked PASS.
The chosen composition keeps capability lifetime in B and action lifetime in C.

## Coverage

- **E1:** same-table B/undefined/null changes, table replacement, deterministic
  priority and same-priority order, invalid/inapplicable fallback, blocked-control
  non-fallthrough, base-slot identity and read-only queries.
- **E2:** real input service, intent mailbox and direct-release body; hold/rearm,
  pinned selection and release function, TTL/epoch/cancellation/mode/equipment
  invalidation, global admission and higher-priority intent. The real historical
  CfxSalvo wrapper is an explicitly requested comparator only.
- **E3:** ordinary atomic/non-atomic resource and dirty-mark contracts; context
  isolation; both turret exits; D12 deferred cooldown and subweapon reload intent;
  dedicated gauntlet/chest/shoe/UnifiedType61 event consumers. The actual
  EventListenerComponent body checks active timer refresh and detached callbacks.
- **E4:** GLB invalid cycle retirement followed by independent local owner
  retirement; world/dispatcher/version/equipment/activation identity;
  old callbacks and tokens; real equipment teardown loop; stamped visual and
  projectile ownership; errors and reentrant installation; explicit reference cuts.
- **E5:** both turret mode paths and manual/timeout/down/air/dead/ammo exits;
  real `tick`, `fireOnce`, `aimAt`, projectile tracking, WeaponAmmoRuntime consumption
  and ReloadManager magazine commit. The final shot pipeline and inventory API are
  counted external collaborators; native damage, art and persistence are not run.
- **E6:** actual PlayerHudService combat projection, SkillResourceService snapshot,
  shared selection, caching and stale tooltip branch; resource projection does not
  execute business permission callbacks. Outer native HUD transport/admission and
  rendering are explicit collaborators.
- **E7:** identical trace counts, repeated no-control and active queries, the
  four-entry bound, stable selection and registry identity, and reference cuts.
  Counts describe source-level plain-object operations, not AVM1 timings.

The candidate runs the formal unwrapped entry over ordinary skills and both
turrets, a copied guided descriptor with the XPML21 controller, and synchronous
exceptions including a callback's own sender replacement. It asserts that the
entry never installs a Sam4 sender wrapper. The optional historical comparator
runs the same scenarios with the frozen wrapper and checks its former ownership
rules explicitly. Both routes use the existing
`tools/tests/issue462-xpml-a24.cjs` fixture for the five-shot schedule.
Permission callbacks invalidate one input identity or admission condition at a time.
An expired selection must fail before payment, events, and cooldown. After
same-reference equipment rebinding, a fresh key may use the current base skill.
Replaying the old recall selection must still fail.

## Native acceptance still required

Every receipt sets `nativeCompile`, `nativeBehavior`, and `nativePerformance` to
`NOT_RUN`. Passing this gate does not establish a fresh CS6 build, MovieClip
same-path reference behavior, EventCoordinator watch/LIFO/unload ordering, actual
GC reachability, frame-script ordering, art/linkage availability, native HUD wire
delivery, real battle behavior or AVM1 frame percentiles.

The fixture supplies empty objects where AS2 safely reads a missing nested property
but JavaScript would throw (for example the initial turret registry and unused
GLB shot binding map). These are declared adapter boundaries. Native compilation
and the dedicated AS2 fixtures must resolve them on the developer machine.

Keep the ordinary firearm and tooltip gates alongside this entry. An unchanged
ordinary scenario failing, an unexpected negative-control pass, or an identity/
resource/event regression blocks the candidate regardless of aggregate counts.
