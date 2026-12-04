import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import HonoWorkerAdapter from "../src/class/HonoWorkerAdapter.mjs";
import nextinBackendModule from "../src/function/nextinBackendModule.mjs";

// Nextin 后端版：设备上只运行转发脚本，完整处理交给 iRingo 后端（src/Hono.js）。在 Nextin 上实测过：
// 网络扩展只有约 45 MiB，完整处理脚本会触发内存紧急；header 型 URL Rewrite 只编译不执行；
// 请求脚本改写 URL 后不再执行响应脚本；$httpClient 取回的二进制字节可以原样作为请求脚本的响应返回。
// Nextin backend module: only the forwarding script runs on the device and the iRingo backend (src/Hono.js) does the full processing.
// Verified on Nextin: the network extension has about 45 MiB, so the full handlers trigger a memory emergency; `header` URL rewrites are
// compiled but never applied; response scripts stop running once a request script rewrites the URL; and bytes fetched with $httpClient
// can be returned unchanged as a request script's response.
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const modulePath = "modules/iRingo.WeatherKit.Nextin.Backend.srmodule";
const scriptPath = "nextin/rewrite.js";
const nextinQuic = "AND,((DOMAIN,weatherkit.apple.com),(PROTOCOL,QUIC)),REJECT-DROP";
const appleHeaders = { ":authority": "weatherkit.apple.com", Host: "weatherkit.apple.com", Authorization: "Bearer token", Accept: "application/vnd.apple.flatbuffer" };

function section(module, name) {
    return module.split(`\n[${name}]\n`)[1].split("\n[")[0].split("\n").filter(line => line && !line.startsWith("#"));
}

function scripts(module) {
    return section(module, "Script").map(line => {
        const name = line.slice(0, line.indexOf(" = "));
        const options = Object.fromEntries(
            line
                .slice(line.indexOf(" = ") + 3)
                .split(", ")
                .map(option => [option.slice(0, option.indexOf("=")), option.slice(option.indexOf("=") + 1)]),
        );
        return { name, ...options };
    });
}

// 在 vm 中运行转发脚本；backend 决定 $httpClient 的回调参数，返回 $done 的值、发给后端的请求与状态记录。
// Run the forwarding script in a vm; `backend` decides the $httpClient callback and the helper returns $done's value, the backend request and the status record.
async function run(url, { argument = "endpoint=dev.weatherkit.pages.dev", headers = appleHeaders, method = "GET", backend = () => [null, { status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer", "Content-Length": "3", "Cache-Control": "max-age=60" } }, new Uint8Array([1, 2, 3])], store = {} } = {}) {
    const source = await read(scriptPath);
    const requests = [];
    let calls = 0;
    const result = await new Promise((resolve, reject) => {
        runInNewContext(source, {
            $request: { method, url, headers },
            $argument: argument,
            $persistentStore: { read: key => store[key] ?? null, write: (value, key) => ((store[key] = value), true) },
            $httpClient: {
                get(options, callback) {
                    requests.push(options);
                    setImmediate(() => callback(...backend(options)));
                },
            },
            $done: value => {
                calls++;
                resolve(value);
            },
            setImmediate,
        });
        setTimeout(() => reject(new Error("the script never finished")), 2000);
    });
    assert.equal(calls, 1, "the script must finish exactly once");
    return { result: JSON.parse(JSON.stringify(result, (key, value) => (value instanceof Uint8Array ? [...value] : value))), requests, store };
}

// 与上游 Rewrite 模块相同的接口必须转发，其他接口（如 airQualityScale）保持直连 Apple。
// The same endpoints as the upstream Rewrite modules are forwarded; others such as airQualityScale stay on Apple.
const forwarded = [
    "https://weatherkit.apple.com/api/v1/availability/31.23/121.47?country=CN",
    "https://weatherkit.apple.com/api/v2/weather/zh-Hans-CN/22.5431/114.0579?country=CN&dataSets=currentWeather,news",
    "https://weatherkit.apple.com/api/v3/weather/zh-Hans-CN/31.23/121.47?timezone=Asia%2FShanghai&country=CN&dataSets=airQuality,currentWeather,dataNotice,forecastDaily,forecastHourly,forecastNextHour,forecastPeriodic,news,historicalComparisons,weatherAlerts,weatherChanges",
    "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=32.115,118.814",
    "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=jianye-101190110",
];
const direct = [
    "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hans/EU.EAQI.2414",
    "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=4a2d4a8e-7f5b-4f6c-9d1f-0c7f6a7e2b11",
    "https://weatherkit.apple.com/iringo/air-quality/status",
];

test("the backend module forwards exactly the upstream Rewrite endpoints with one compact script", async () => {
    const [module, upstream] = await Promise.all([read(modulePath), read("modules/iRingo.WeatherKit.Rewrite.srmodule")]);
    assert.equal(module, nextinBackendModule(), "the module file is the generator output for the default backend");
    assert.match(module, /^hostname = weatherkit\.apple\.com$/m);
    assert.match(module, /^#!arguments = endpoint:dev\.weatherkit\.pages\.dev$/m);
    const entries = scripts(module);
    assert.deepEqual(entries.map(entry => entry.name), ["Availability", "Weather", "WeatherAlerts", "BackendStatus"]);
    for (const entry of entries) {
        assert.equal(entry.type, "http-request", entry.name);
        assert.equal(entry.argument, "endpoint={{{endpoint}}}", entry.name);
        assert.match(entry["script-path"], /^https:\/\/github\.com\/AvalonUltra\/WeatherKit\/releases\/download\/v4\.0\.0-beta4-nextin\.9\/rewrite\.nextin\.js$/, entry.name);
        assert.equal(entry["requires-body"], undefined, `${entry.name} must not buffer bodies`);
        assert.equal(entry.timeout, entry.name === "BackendStatus" ? "5" : "30", `${entry.name} waits longer than the 20 s backend timeout`);
    }
    const upstreamPatterns = section(upstream, "URL Rewrite").map(line => new RegExp(line.split(" ")[0]));
    const forwarding = entries.filter(entry => entry.name !== "BackendStatus");
    const matches = url => forwarding.some(entry => new RegExp(entry.pattern).test(url));
    for (const url of forwarded) {
        assert.ok(upstreamPatterns.some(pattern => pattern.test(url)), `upstream forwards ${url}`);
        assert.ok(matches(url), `Nextin forwards ${url}`);
    }
    for (const url of direct) assert.ok(!entries.some(entry => new RegExp(entry.pattern).test(url)), `Nextin leaves ${url} on Apple`);
    assert.ok(new RegExp(entries.at(-1).pattern).test("https://weatherkit.apple.com/iringo/backend/status"));
    assert.ok((await read(scriptPath)).length < 8192, "keep the forwarding script small for the Nextin extension");
});

test("the backend module keeps the upstream reject rules without IP rules", async () => {
    const module = await read(modulePath);
    assert.deepEqual(section(module, "Rule"), ["DOMAIN,weather-analytics-events.apple.com,REJECT-DROP", "DOMAIN,tether.edge.apple,REJECT", "DOMAIN-SUFFIX,tthr.apple.com,REJECT", nextinQuic]);
    assert.doesNotMatch(module, /^\[URL Rewrite\]|IP-CIDR|IP-ASN|GEOIP|AND,\(\(OR|NOT,/m);
});

test("backend responses reach the Weather app byte for byte and map back to the same Apple URL", async () => {
    for (const url of forwarded) {
        const { result, requests, store } = await run(url);
        assert.equal(requests.length, 1);
        const [request] = requests;
        const target = new URL(request.url);
        assert.equal(target.host, "dev.weatherkit.pages.dev");
        assert.equal(HonoWorkerAdapter.routeRewrite(target, target.pathname.slice(1)).toString(), new URL(url).toString(), url);
        assert.equal(request["binary-mode"], true);
        assert.equal(request.timeout, 20);
        assert.equal(request.headers.Host, "dev.weatherkit.pages.dev");
        assert.equal(request.headers.Authorization, "Bearer token");
        assert.equal(request.headers.Accept, "application/vnd.apple.flatbuffer");
        assert.ok(!Object.keys(request.headers).some(key => key.startsWith(":") || (key.toLowerCase() === "host" && key !== "Host")));
        assert.equal(result.response.status, 200);
        assert.deepEqual(result.response.body, [1, 2, 3]);
        assert.deepEqual(result.response.headers, { "Content-Type": "application/vnd.apple.flatbuffer", "Cache-Control": "max-age=60" });
        assert.equal(JSON.parse(store["iRingo.WeatherKit.Nextin.Backend"]).ok, true);
    }
});

test("backend failures fall back to Apple and are reported on the status page", async () => {
    const url = forwarded[2];
    const failures = [
        () => [null, { status: 500, headers: {} }, new Uint8Array([36])],
        () => [null, { statusCode: 503, headers: {} }, new Uint8Array()],
        () => ["timeout", undefined, undefined],
        () => [null, { status: 200, headers: {} }, undefined],
    ];
    for (const backend of failures) {
        const store = {};
        const { result } = await run(url, { backend, store });
        assert.equal(JSON.stringify(result), "{}", "the original request goes to Apple");
        assert.equal(JSON.parse(store["iRingo.WeatherKit.Nextin.Backend"]).ok, false);
        const status = await run("https://weatherkit.apple.com/iringo/backend/status", { store });
        assert.match(status.result.response.body, /后端：dev\.weatherkit\.pages\.dev/);
        assert.match(status.result.response.body, /最近一次后端失败，已改用 Apple 原始数据/);
        assert.equal(status.requests.length, 0);
    }
    const fresh = await run("https://weatherkit.apple.com/iringo/backend/status");
    assert.match(fresh.result.response.body, /尚未转发过天气请求/);
});

test("self-hosted backends use the prefixed route and invalid endpoints fall back to the default", async () => {
    const url = forwarded[2];
    const custom = (await run(url, { argument: "endpoint=my-weather.workers.dev" })).requests[0];
    const target = new URL(custom.url);
    assert.equal(target.host, "my-weather.workers.dev");
    assert.ok(target.pathname.startsWith("/weatherkit.apple.com/api/v3/weather/"));
    assert.equal(HonoWorkerAdapter.routeRewrite(target, target.pathname.slice(1)).toString(), url);
    assert.equal(custom.headers.Host, "my-weather.workers.dev");
    const own = (await run(url, { argument: "endpoint=weatherkit.someone.workers.dev" })).requests[0];
    assert.equal(new URL(own.url).pathname, new URL(url).pathname, "weatherkit.* workers take the original path");
    assert.equal(new URL((await run(url, { argument: 'endpoint="weatherkit.pages.dev"' })).requests[0].url).host, "weatherkit.pages.dev");
    for (const argument of ["", "endpoint=", "endpoint={{{endpoint}}}", "endpoint=evil.example/path", "endpoint=http://evil.example", "endpoint=%E0%A4%A"]) {
        assert.equal(new URL((await run(url, { argument })).requests[0].url).host, "dev.weatherkit.pages.dev", argument);
    }
});

test("non-WeatherKit and non-GET requests pass through unchanged", async () => {
    for (const [url, method] of [["https://example.com/api/v3/weather/x", "GET"], ["https://weatherkit.apple.com.evil.example/api/v3/weather/x", "GET"], [forwarded[2], "POST"]]) {
        const { result, requests } = await run(url, { method });
        assert.equal(JSON.stringify(result), "{}");
        assert.equal(requests.length, 0);
    }
});

test("a self-hosted Worker serves a Nextin module that points at itself", async () => {
    const { default: app } = await import("../src/Hono.js");
    const response = await app.request("https://weatherkit.someone.workers.dev/iringo/nextin.srmodule");
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.equal(text, nextinBackendModule("weatherkit.someone.workers.dev"));
    assert.match(text, /^#!arguments = endpoint:weatherkit\.someone\.workers\.dev$/m);
    assert.equal(nextinBackendModule("bad host/path"), nextinBackendModule());
});
