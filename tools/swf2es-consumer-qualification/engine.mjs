/** Shared manual-step engine. It exposes no page/host bridge and does no networking itself. */
export async function execute({ Avm1, Player, codegen, read, name, frames = 100, drawer = null, observe = true }) {
  const result = { GET: [], lines: [], errors: [], frameCount: 0, timing: {}, logicalMs: [] };
  const url = `https://fixture.test/${name}/main.swf`;
  const clock = () => performance.now();
  const fetchFixture = async abs => {
    const before = clock(), answer = await read(abs);
    result.GET.push(new URL(abs).pathname.slice(name.length + 1));
    if (observe) result.timing.fetchMs = (result.timing.fetchMs || 0) + clock() - before;
    return answer;
  };
  const storage = { get: () => null, set: () => { throw new Error('Corpus does not grant persistence'); }, remove: () => { throw new Error('Corpus does not grant persistence'); } };
  const avm = new Avm1(codegen, {
    url, base: url, realTime: null, print: s => result.lines.push(String(s)), onUncaught: e => result.errors.push(String(e)),
    fetch: req => fetchFixture(req.url), fileHost: null, navigate: null, audio: null, capture: null, storage,
  });
  if (drawer) avm.drawer = drawer;
  let player;
  try {
    const bytes = (await fetchFixture(url)).bytes;
    const beforeConstruct = clock();
    player = new Player(bytes, null, avm);
    result.timing.decodeConstructMs = clock() - beforeConstruct;
    const beforeStart = clock();
    await player.start();
    result.timing.startMs = clock() - beforeStart;
    result.frameCount = 1;
    for (let frame = 2; frame <= frames; frame++) {
      await avm.settled();
      const before = observe ? clock() : 0;
      player.tick();
      if (observe) result.logicalMs.push(clock() - before);
      result.frameCount = frame;
    }
    if (drawer) {
      const before = clock(), image = drawer.render(player);
      result.timing.cpuRenderMs = clock() - before;
      result.render = image ? { width: image.width, height: image.height, missingDeviceText: image.missingDeviceText, unsupported: drawer.unsupported, refused: drawer.refused } : { unavailable: true, unsupported: drawer.unsupported, refused: drawer.refused };
    }
    if (observe && typeof codegen.heldActions === 'function') result.compilerBeforeDestroy = { ...codegen.heldActions(), memoryBytes: codegen.memoryBytes() };
  } catch (e) { result.errors.push(String(e)); }
  finally {
    const before = clock();
    try { if (player) player.destroy(); else avm.destroy(); }
    catch (e) { result.errors.push(`destroy: ${e}`); }
    result.timing.destroyMs = clock() - before;
    result.destroyed = player?.destroyed ?? avm.closed;
    if (observe && typeof codegen.heldActions === 'function') result.compilerAfterDestroy = { ...codegen.heldActions(), memoryBytes: codegen.memoryBytes() };
  }
  return result;
}
