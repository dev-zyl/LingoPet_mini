import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { once } from "node:events";

function compile(path) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("poller serializes reads and discards results after stop/restart", async () => {
  const timers = new Map();
  let id = 0;
  const context = {
    exports: {},
    setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    clearTimeout(key) { timers.delete(key); },
  };
  vm.runInNewContext(compile("../src/shared/async-poller.ts"), context);
  const reads = [], applied = [];
  const poller = context.exports.createAsyncPoller({
    read: () => { const next = deferred(); reads.push(next); return next.promise; },
    apply: (value) => applied.push(value), delay: () => 900, onError: assert.fail,
  });
  poller.start(); poller.start();
  assert.equal(reads.length, 1);
  assert.equal(timers.size, 0);
  poller.stop(); poller.start();
  assert.equal(reads.length, 1);
  reads[0].resolve("obsolete");
  await flush();
  assert.deepEqual(applied, []);
  const [key, timer] = timers.entries().next().value;
  assert.equal(timer.delay, 0);
  timers.delete(key); timer.fn();
  reads[1].resolve("current");
  await flush();
  assert.deepEqual(applied, ["current"]);
  assert.equal(timers.values().next().value.delay, 900);
  poller.stop();
  assert.equal(timers.size, 0);
});

test("frame-count cache keys ignore cache-busting query strings and validate revisions", () => {
  const context = { exports: {} };
  vm.runInNewContext(compile("../src/shared/frame-count-cache.ts"), context);
  const { frameCountCacheKey, readFrameCounts, serializeFrameCounts } = context.exports;
  const first = frameCountCacheKey({ source: "asset://pets/fox/sheet.webp?v=1", cellWidth: 192, cellHeight: 208, columns: 8, rows: 9 });
  const second = frameCountCacheKey({ source: "asset://pets/fox/sheet.webp?v=2", cellWidth: 192, cellHeight: 208, columns: 8, rows: 9 });
  assert.equal(first, second);

  const saved = serializeFrameCounts("revision-2", [6, 8, 8, 4, 5, 8, 6, 6, 6]);
  assert.equal(JSON.stringify(readFrameCounts(saved, "revision-2", 9, 8)), JSON.stringify([6, 8, 8, 4, 5, 8, 6, 6, 6]));
  assert.equal(readFrameCounts(saved, "revision-3", 9, 8), null);
  assert.equal(readFrameCounts(JSON.stringify({ revision: "revision-2", counts: [9] }), "revision-2", 1, 8), null);
});

test("poller stops cleanly during an error and retries live failures", async () => {
  const timers = new Map();
  let id = 0;
  const context = { exports: {}, setTimeout(fn) { timers.set(++id, fn); return id; }, clearTimeout(key) { timers.delete(key); } };
  vm.runInNewContext(compile("../src/shared/async-poller.ts"), context);
  let request = deferred();
  const errors = [];
  const poller = context.exports.createAsyncPoller({ read: () => request.promise, apply: assert.fail, delay: () => 1800, onError: (e) => errors.push(e) });
  poller.start(); request.reject("offline"); await flush();
  assert.deepEqual(errors, ["offline"]);
  assert.equal(timers.size, 1);
  poller.stop(); request = deferred(); poller.start(); poller.stop();
  request.reject("stale"); await flush();
  assert.deepEqual(errors, ["offline"]);
  assert.equal(timers.size, 0);
});

test("async cache deduplicates reads and evicts least recently used entries", async () => {
  const context = { exports: {} };
  vm.runInNewContext(compile("../src/shared/async-cache.ts"), context);
  const cache = new context.exports.AsyncCache(2);
  let calls = 0;
  const load = async () => ++calls;
  const first = cache.get("a", load);
  assert.equal(cache.get("a", load), first);
  await first; await cache.get("b", load);
  cache.get("a", load);
  await cache.get("c", load);
  assert.equal(await cache.get("a", load), 1);
  await cache.get("b", load);
  assert.equal(calls, 4);
});

test("old cache failures cannot remove newer requests after a refresh", async () => {
  const context = { exports: {} };
  vm.runInNewContext(compile("../src/shared/async-cache.ts"), context);
  const cache = new context.exports.AsyncCache(1);
  const old = deferred();
  const stale = cache.get("index", () => old.promise);
  const rejected = assert.rejects(stale, /old/);
  await flush();
  cache.clear();
  const fresh = cache.get("index", async () => "new");
  old.reject(new Error("old"));
  await rejected;
  assert.equal(cache.get("index", assert.fail), fresh);
  assert.equal(await fresh, "new");
  cache.clear();
  await assert.rejects(cache.get("index", async () => { throw new Error("offline"); }));
  assert.equal(await cache.get("index", async () => "retry"), "retry");
});

test("merit preview is created on demand and disposed on every close", () => {
  const source = readFileSync(new URL("../src/pet/pet.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("pet.ts", source, ts.ScriptTarget.Latest, true);
  const names = ["ensureMeritPreview", "disposeMeritPreview"];
  const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
  const code = ts.transpileModule(declarations.map((node) => `export ${node.getText(ast)}`).join("\n"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let created = 0, destroyed = 0;
  const visual = { style: { backgroundImage: "" } };
  const context = {
    exports: {}, document: { getElementById: () => visual },
    window: { __petEngine: { createPreview: () => {
      created++;
      return { hasState: () => true, applyState: (state) => assert.equal(state, "merit"), destroy: () => destroyed++ };
    } } },
  };
  vm.runInNewContext(code, context);
  assert.equal(created, 0);
  for (let i = 0; i < 100; i++) {
    context.exports.ensureMeritPreview(); context.exports.ensureMeritPreview();
    context.exports.disposeMeritPreview(); context.exports.disposeMeritPreview();
    assert.equal(context.window.__meritPanelEngine, undefined);
  }
  assert.equal(created, 100);
  assert.equal(destroyed, 100);
  assert.equal(visual.style.backgroundImage, "");
});

test("market refresh cannot be overwritten by an older index response", async () => {
  const source = readFileSync(new URL("../src/config/config.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("config.ts", source, ts.ScriptTarget.Latest, true);
  const declaration = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "fetchMarketPets");
  const code = ts.transpileModule(`export ${declaration.getText(ast)}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const cacheContext = { exports: {} };
  vm.runInNewContext(compile("../src/shared/async-cache.ts"), cacheContext);
  const state = { marketAllPets: [] };
  const requests = [];
  const context = {
    exports: {}, state, URL, marketRequestSeq: 0,
    marketIndexCache: new cacheContext.exports.AsyncCache(1),
    marketManifestCache: new cacheContext.exports.AsyncCache(64),
    MARKET_INDEX_ENDPOINTS: ["https://example.test/index"],
    fetch: () => { const next = deferred(); requests.push(next); return next.promise; },
    getMarketFilterKey: () => "", setStatus() {}, stopSpritePreviewTimers() {},
    els: { marketGrid: { replaceChildren() {} } },
    normalizeMarketPet: (pet) => pet, filteredMarketPets: () => state.marketAllPets,
    pageItems: (pets) => pets, renderMarket() {}, getMarketTotalCount: () => 1, console,
  };
  vm.runInNewContext(code, context);
  const old = context.exports.fetchMarketPets();
  const shared = context.exports.fetchMarketPets(2);
  await flush();
  assert.equal(requests.length, 1);
  const refresh = context.exports.fetchMarketPets(1, { forceRefresh: true });
  await flush();
  assert.equal(requests.length, 2);
  requests[1].resolve({ ok: true, json: async () => ({ pets: [{ id: "new" }] }) });
  await refresh;
  requests[0].resolve({ ok: true, json: async () => ({ pets: [{ id: "old" }] }) });
  await Promise.all([old, shared]);
  assert.equal(state.marketAllPets[0].id, "new");
  assert.equal(state.marketPets[0].id, "new");
});

function previewHarness() {
  const timers = new Map();
  let nextTimer = 0;
  let observer;
  let image;
  const document = new EventTarget();
  document.hidden = false;
  const element = new EventTarget();
  element.style = {};
  element.classList = { add() {}, remove() {} };
  element.isConnected = true;
  const context = {
    exports: {}, document,
    window: { setTimeout(fn) { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout(id) { timers.delete(id); } },
    Image: class { constructor() { image = this; } removeAttribute() { this.src = ""; } },
    IntersectionObserver: class {
      constructor(callback) { this.callback = callback; observer = this; }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
  };
  vm.runInNewContext(compile("../src/config/preview-lifecycle.ts"), context);
  const rendered = [];
  context.exports.managePreview(element, "sprite.webp", () => {}, (frame) => rendered.push(frame), [100, 100], 2);
  return {
    timers, document, element, rendered,
    image: () => image,
    observer: () => observer,
    visible(value) { observer.callback([{ isIntersecting: value }]); },
    tick() { const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); },
  };
}

test("preview loads on demand, pauses offscreen/hidden and resumes without duplicate timers", () => {
  const h = previewHarness();
  assert.equal(h.image().src, undefined);
  h.visible(true);
  h.image().onload();
  assert.equal(h.timers.size, 1);
  h.tick();
  assert.deepEqual(h.rendered, [0, 1]);
  h.visible(false);
  assert.equal(h.timers.size, 0);
  h.visible(true);
  h.visible(true);
  assert.equal(h.timers.size, 1);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.timers.size, 0);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.timers.size, 1);
  h.element.dispatchEvent(new Event("remove"));
  assert.equal(h.timers.size, 0);
  assert.equal(h.observer().disconnected, true);
});

test("late image completion cannot restart a removed preview", () => {
  const h = previewHarness();
  h.visible(true);
  const lateCallback = h.image().onload;
  h.element.dispatchEvent(new Event("remove"));
  lateCallback();
  assert.equal(h.timers.size, 0);
  assert.equal(h.rendered.length, 0);
  assert.equal(h.image().onload, null);
});

test("disposing an unloaded lazy preview disconnects its observer", () => {
  const h = previewHarness();
  h.element.dispatchEvent(new Event("remove"));
  h.visible(true);
  assert.equal(h.observer().disconnected, true);
  assert.equal(h.image().src, "");
  assert.equal(h.timers.size, 0);
});

test("100 preview open/close cycles leave no animation timers", () => {
  for (let i = 0; i < 100; i++) {
    const h = previewHarness();
    h.visible(true);
    h.image().onload();
    h.element.dispatchEvent(new Event("remove"));
    h.document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(h.timers.size, 0);
  }
});

test("share server survives malformed URLs and streams file contents", { timeout: 15000 }, async () => {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const cwd = await mkdtemp(join(tmpdir(), "lingopet-share-test-"));
  let child;
  try {
    const fixture = join(cwd, "tmp", "local-workshop", "handoffs");
    await mkdir(fixture, { recursive: true });
    const content = Buffer.alloc(1024 * 1024, 42);
    await writeFile(join(fixture, "test.webp"), content);
    child = spawn(process.execPath, [fileURLToPath(new URL("../tools/local-share-server.mjs", import.meta.url))], {
      cwd, env: { ...process.env, LOCAL_SHARE_PORT: String(port), LOCAL_SHARE_HOST: "127.0.0.1" }, windowsHide: true,
    });
    await once(child.stdout, "data");
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/%ZZ`)).status, 404);
    assert.equal((await fetch(`${base}/handoffs-fake/test.webp`)).status, 404);
    const response = await fetch(`${base}/handoffs/test.webp`);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
  } finally {
    if (child && child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    await rm(cwd, { recursive: true, force: true });
  }
});

test("pet frame scan uses one cell of scratch space and reuses counts across engines", () => {
  const source = readFileSync(new URL("../src/pet/pet.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("pet.ts", source, ts.ScriptTarget.Latest, true);
  const engineClass = ast.statements.find((node) => ts.isClassDeclaration(node) && node.name.text === "PetEngine");
  const code = ts.transpileModule(`export ${engineClass.getText(ast)}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const cacheContext = { exports: {} };
  vm.runInNewContext(compile("../src/shared/frame-count-cache.ts"), cacheContext);
  const frameCountCacheHelpers = cacheContext.exports;
  const cacheStorage = new Map();
  let reads = 0;
  let region;
  let scratchWidth;
  let scratchHeight;
  const canvas = {
    getContext: () => ({
      clearRect() {},
      drawImage(_image, x, y) { region = [x, y]; },
      getImageData(x, y, width, height) {
        reads++;
        assert.deepEqual([x, y, width, height], [0, 0, 2, 2]);
        scratchWidth = canvas.width;
        scratchHeight = canvas.height;
        return { data: new Uint8ClampedArray([0, 0, 0, region[0] === 2 && region[1] === 2 ? 0 : 255]) };
      },
    }),
  };
  const context = {
    exports: {},
    document: { createElement: () => canvas },
    console,
    LS_PET_ASSETS_VERSION: "pet_assets_version",
    ...frameCountCacheHelpers,
    localStorage: {
      getItem: (key) => cacheStorage.get(key) ?? null,
      setItem: (key, value) => cacheStorage.set(key, value),
    },
  };
  vm.runInNewContext(code, context);
  const { PetEngine } = context.exports;
  const engine = Object.create(PetEngine.prototype);
  engine.atlas = { columns: 2, cellWidth: 2, cellHeight: 2 };
  const image = { src: "test.webp", naturalWidth: 4, naturalHeight: 4 };
  assert.deepEqual(Array.from(engine.inferFrameCountsByRow(image, 2)), [2, 1]);
  assert.deepEqual([scratchWidth, scratchHeight], [2, 2]);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  const second = Object.create(PetEngine.prototype);
  second.atlas = engine.atlas;
  assert.deepEqual(Array.from(second.inferFrameCountsByRow(image, 2)), [2, 1]);
  assert.equal(reads, 4);
  for (let i = 0; i < 10; i++) engine.inferFrameCountsByRow({ ...image, src: `test-${i}.webp` }, 2);
  assert.equal(PetEngine.frameCountCache.size, 4);
});
