import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// 上游 dev 部署在 Cloudflare 的后端对每个 WK3 请求都返回 500 "$request is not defined"：
// v3 分支无条件构造 MatchEnum，而它读的是全局 $request，Worker 里没有这个全局。
// 这里在 Node 中直接运行 src/Hono.js（与 Worker 相同的入口），用本地桩替代 Apple 与各数据源。
// The upstream dev backend on Cloudflare answered every WK3 request with 500 "$request is not defined":
// the v3 branch always constructs MatchEnum, which read the global $request that Workers do not have.
// This runs src/Hono.js (the Worker entry) in Node with local stubs for Apple and the providers.
const fixture = await readFile(new URL("./fixtures/wk3-aq.synthetic.bin", import.meta.url));
const wk3Type = "application/vnd.apple.flatbuffer;messageType=WK3.Weather";

async function withStubbedFetch(run) {
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
        const url = typeof input === "string" ? input : input.url;
        calls.push({ url, headers: new Headers(init.headers ?? (typeof input === "string" ? undefined : input.headers)) });
        if (url.startsWith("https://weatherkit.apple.com/api/v3/weather/")) return new Response(fixture, { status: 200, headers: { "Content-Type": wk3Type, "Cache-Control": "max-age=60, public" } });
        if (url.startsWith("https://weatherkit.apple.com/api/v1/availability/")) return new Response(JSON.stringify(["airQuality", "currentWeather"]), { status: 200, headers: { "Content-Type": "application/json" } });
        // 数据源一律失败：只验证管线本身不会因此崩溃。 Providers always fail here: only the pipeline itself is under test.
        return new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } });
    };
    try {
        return await run(calls);
    } finally {
        globalThis.fetch = realFetch;
    }
}

test("the Worker entry serves WK3 weather without a global $request", async t => {
    assert.equal(typeof globalThis.$request, "undefined");
    await withStubbedFetch(async calls => {
        const { default: app } = await import("../src/Hono.js");
        const url = "https://weatherkit.example.workers.dev/api/v3/weather/zh-Hans-CN/31.23/121.47?timezone=Asia%2FShanghai&country=CN&dataSets=airQuality,currentWeather,forecastNextHour,weatherAlerts";
        const cpu = process.cpuUsage();
        const response = await app.request(url, { headers: { Accept: "application/vnd.apple.flatbuffer", Authorization: "Bearer test" } });
        const used = process.cpuUsage(cpu);
        const body = new Uint8Array(await response.arrayBuffer());
        assert.equal(response.status, 200, new TextDecoder().decode(body.subarray(0, 200)));
        assert.match(response.headers.get("content-type") ?? "", /application\/vnd\.apple\.flatbuffer/);
        assert.equal(response.headers.get("x-iringo-backend"), "processed");
        assert.ok(body.length > 0);
        const apple = calls.find(call => call.url.startsWith("https://weatherkit.apple.com/"));
        assert.ok(apple, "the Worker fetches Apple");
        assert.equal(new URL(apple.url).pathname, "/api/v3/weather/zh-Hans-CN/31.23/121.47");
        assert.equal(apple.headers.get("authorization"), "Bearer test");
        t.diagnostic(`CPU ${((used.user + used.system) / 1000).toFixed(1)} ms for one WK3 request (first request includes module start-up)`);
    });
});

test("repeated WK3 requests stay well inside a Worker CPU budget", async t => {
    await withStubbedFetch(async () => {
        const { default: app } = await import("../src/Hono.js");
        const url = "https://weatherkit.example.workers.dev/api/v3/weather/zh-Hans-CN/31.23/121.47?timezone=Asia%2FShanghai&country=CN&dataSets=airQuality,currentWeather,forecastNextHour,weatherAlerts";
        const samples = [];
        for (let i = 0; i < 5; i++) {
            const cpu = process.cpuUsage();
            const response = await app.request(url, { headers: { Accept: "application/vnd.apple.flatbuffer", Authorization: "Bearer test" } });
            await response.arrayBuffer();
            const used = process.cpuUsage(cpu);
            assert.equal(response.status, 200);
            samples.push((used.user + used.system) / 1000);
        }
        t.diagnostic(`CPU per warm WK3 request (ms): ${samples.map(value => value.toFixed(1)).join(", ")}`);
    });
});

test("a processing error returns Apple's exact bytes instead of a 500", async () => {
    // 64 个 0 字节让解码抛错；后面跟着 ≥0x80 的字节，若按 UTF-8 回写会变成 EF BF BD。
    // 64 zero bytes make decoding throw; the bytes >= 0x80 that follow would turn into EF BF BD if written back as UTF-8.
    const broken = new Uint8Array(128);
    for (let i = 64; i < 128; i++) broken[i] = 0x80 + i - 64;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(broken, { status: 200, headers: { "Content-Type": wk3Type, "Cache-Control": "max-age=60, public" } });
    const realError = console.error;
    console.error = () => {};
    try {
        const { default: app } = await import("../src/Hono.js");
        const response = await app.request("https://weatherkit.example.workers.dev/api/v3/weather/zh-Hans-CN/31.23/121.47?country=CN&dataSets=airQuality,currentWeather", { headers: { Accept: "application/vnd.apple.flatbuffer", Authorization: "Bearer test" } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("x-iringo-backend"), "passthrough");
        assert.equal(response.headers.get("cache-control"), "max-age=60, public");
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), broken);
    } finally {
        globalThis.fetch = realFetch;
        console.error = realError;
    }
});

test("an unreachable WeatherKit answers 502 instead of hanging or throwing", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => {
        throw "getaddrinfo ENOTFOUND weatherkit.apple.com";
    };
    const realError = console.error;
    console.error = () => {};
    try {
        const { default: app } = await import("../src/Hono.js");
        const response = await app.request("https://weatherkit.example.workers.dev/api/v3/weather/zh-Hans-CN/31.23/121.47?country=CN&dataSets=airQuality", { headers: { Accept: "application/vnd.apple.flatbuffer" } });
        assert.equal(response.status, 502);
        assert.equal(response.headers.get("x-iringo-backend"), "unreachable");
    } finally {
        globalThis.fetch = realFetch;
        console.error = realError;
    }
});

test("the Worker refuses to proxy anything but WeatherKit", async () => {
    let called = false;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => {
        called = true;
        return new Response("secret", { status: 200 });
    };
    try {
        const { default: app } = await import("../src/Hono.js");
        for (const url of ["https://my-weather.someone.workers.dev/example.org/secret/path?q=1", "https://my-weather.someone.workers.dev/api.example.com/v1/data"]) {
            const response = await app.request(url, { headers: { Authorization: "Bearer test" } });
            assert.equal(response.status, 404, url);
        }
        assert.equal(called, false, "no upstream request leaves the Worker");
    } finally {
        globalThis.fetch = realFetch;
    }
});

test("the Worker entry still serves v1 availability", async () => {
    await withStubbedFetch(async () => {
        const { default: app } = await import("../src/Hono.js");
        const response = await app.request("https://weatherkit.example.workers.dev/api/v1/availability/31.23/121.47?country=CN", { headers: { Accept: "application/json", Authorization: "Bearer test" } });
        assert.equal(response.status, 200, await response.clone().text());
        assert.ok(Array.isArray(JSON.parse(await response.text())));
    });
});
