import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import HonoWorkerAdapter from "../src/class/HonoWorkerAdapter.mjs";
import nextinBackendModule from "../src/function/nextinBackendModule.mjs";

// Nextin 后端版：设备上只运行转发脚本，完整处理交给 iRingo 后端（src/Hono.js）。在 Nextin 上实测过：
// 网络扩展只有约 45 MiB，完整处理脚本会触发内存紧急；header 型 URL Rewrite 只编译不执行；脚本引擎逐个执行脚本，
// 用 $httpClient 等后端会卡住所有 MITM 请求，且 $httpClient 直连出站；$done({ url, headers }) 则立即返回，由 MITM 经代理去取。
// Nextin backend module: only the forwarding script runs on the device and the iRingo backend (src/Hono.js) does the full processing.
// Verified on Nextin: the network extension has about 45 MiB, so the full handlers trigger a memory emergency; `header` URL rewrites are
// compiled but never applied; the script engine runs scripts one at a time, so waiting on $httpClient stalls every MITM request, and
// $httpClient goes out directly; $done({ url, headers }) returns at once and the MITM fetches through the proxy.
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

// 在 vm 中运行转发脚本，返回 $done 的值。脚本不得发起网络请求（不提供 $httpClient）。
// Run the forwarding script in a vm and return $done's value. The script must not make network requests ($httpClient is absent).
async function run(url, { argument = "endpoint=dev.weatherkit.pages.dev", headers = appleHeaders, method = "GET" } = {}) {
    const source = await read(scriptPath);
    let result;
    let calls = 0;
    runInNewContext(source, {
        $request: { method, url, headers },
        $argument: argument,
        $done: value => {
            calls++;
            result = value;
        },
    });
    assert.equal(calls, 1, "the script must finish exactly once and synchronously");
    return JSON.parse(JSON.stringify(result));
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

test("the backend module forwards the upstream Rewrite endpoints with one compact script", async () => {
    const [module, upstream] = await Promise.all([read(modulePath), read("modules/iRingo.WeatherKit.Rewrite.srmodule")]);
    assert.equal(module, nextinBackendModule(), "the module file is the generator output for the default backend");
    assert.match(module, /^hostname = weatherkit\.apple\.com$/m);
    assert.match(module, /^#!arguments = endpoint:$/m, "the generic module presets no backend");
    const entries = scripts(module);
    // Backend 前缀避免与旧整包模块（Availability、Weather、WeatherAlerts）同名：同 pattern 时 Nextin 只执行较早安装的那个。
    // The Backend prefix avoids the old full module's names: with equal patterns Nextin only runs the earlier-installed one.
    assert.deepEqual(entries.map(entry => entry.name), ["BackendAvailability", "BackendWeather", "BackendWeatherAlerts", "BackendStatus"]);
    for (const entry of entries) {
        assert.equal(entry.type, "http-request", entry.name);
        assert.equal(entry.argument, "endpoint={{{endpoint}}}", entry.name);
        assert.match(entry["script-path"], /^https:\/\/github\.com\/AvalonUltra\/WeatherKit\/releases\/download\/v4\.0\.0-beta4-nextin\.10\/rewrite\.nextin\.js$/, entry.name);
        assert.equal(entry["requires-body"], undefined, `${entry.name} must not buffer bodies`);
        assert.equal(entry.timeout, "5", `${entry.name} finishes at once`);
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
    // weatherAlerts 有意比上游宽：ids 可在首位，逗号可编码为 %2C（与旧整包模块一致）。
    // weatherAlerts is deliberately broader than upstream: ids may come first and the comma may be encoded as %2C (as in the old full module).
    for (const url of ["https://weatherkit.apple.com/api/v1/weatherAlerts?ids=32.115,118.814&lang=zh-CN", "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=32.115%2C118.814"]) {
        assert.ok(!upstreamPatterns.some(pattern => pattern.test(url)), `upstream skips ${url}`);
        assert.ok(matches(url), `Nextin forwards ${url}`);
    }
    assert.match(module, /^#!name = iRingo WeatherKit · Nextin 后端版（未配置，不生效）$/m, "the generic module says it does nothing");
    assert.match(nextinBackendModule("weatherkit.someone.workers.dev"), /^#!name = iRingo WeatherKit · Nextin 后端版$/m);
    assert.match(nextinBackendModule("weatherkit.someone.workers.dev"), /导入前请删除旧的 iRingo 天气分组/);
    assert.ok((await read(scriptPath)).length < 8192, "keep the forwarding script small for the Nextin extension");
});

test("the backend module keeps the upstream reject rules without IP rules", async () => {
    const module = await read(modulePath);
    assert.deepEqual(section(module, "Rule"), ["DOMAIN,weather-analytics-events.apple.com,REJECT-DROP", "DOMAIN,tether.edge.apple,REJECT", "DOMAIN-SUFFIX,tthr.apple.com,REJECT", nextinQuic]);
    assert.doesNotMatch(module, /^\[URL Rewrite\]|IP-CIDR|IP-ASN|GEOIP|AND,\(\(OR|NOT,/m);
});

test("forwarded requests reach the backend unchanged and map back to the same Apple URL", async () => {
    for (const url of forwarded) {
        const result = await run(url);
        const target = new URL(result.url);
        assert.equal(target.host, "dev.weatherkit.pages.dev");
        assert.equal(HonoWorkerAdapter.routeRewrite(target, target.pathname.slice(1)).toString(), new URL(url).toString(), url);
        assert.equal(result.headers.Host, "dev.weatherkit.pages.dev");
        assert.equal(result.headers.Authorization, "Bearer token");
        assert.equal(result.headers.Accept, "application/vnd.apple.flatbuffer");
        assert.ok(!Object.keys(result.headers).some(key => key.startsWith(":") || (key.toLowerCase() === "host" && key !== "Host")));
        assert.equal(result.response, undefined);
    }
});

test("without a configured backend the status page says so and Weather stays on Apple", async () => {
    const status = await run("https://weatherkit.apple.com/iringo/backend/status", { argument: "endpoint=" });
    assert.match(status.response.body, /尚未配置后端/);
    assert.equal(JSON.stringify(await run(forwarded[2], { argument: "endpoint=" })), "{}");
});

test("the status page names the backend without touching the network", async () => {
    const result = await run("https://weatherkit.apple.com/iringo/backend/status", { argument: "endpoint=weatherkit.someone.workers.dev" });
    assert.equal(result.response.status, 200);
    assert.match(result.response.body, /天气请求会转给：weatherkit\.someone\.workers\.dev/);
    assert.equal(result.url, undefined);
});

test("self-hosted backends use the prefixed route and invalid endpoints forward nothing", async () => {
    const url = forwarded[2];
    const custom = await run(url, { argument: "endpoint=my-weather.workers.dev" });
    const target = new URL(custom.url);
    assert.equal(target.host, "my-weather.workers.dev");
    assert.ok(target.pathname.startsWith("/weatherkit.apple.com/api/v3/weather/"));
    assert.equal(HonoWorkerAdapter.routeRewrite(target, target.pathname.slice(1)).toString(), url);
    assert.equal(custom.headers.Host, "my-weather.workers.dev");
    const own = await run(url, { argument: "endpoint=weatherkit.someone.workers.dev" });
    assert.equal(new URL(own.url).pathname, new URL(url).pathname, "weatherkit.* workers take the original path");
    assert.equal(new URL((await run(url, { argument: 'endpoint="weatherkit.pages.dev"' })).url).host, "weatherkit.pages.dev");
    // 未配置或非法的后端一律不转发，天气照常取自 Apple。 Unconfigured or invalid backends forward nothing, so Weather keeps reaching Apple.
    for (const argument of ["", "endpoint=", "endpoint={{{endpoint}}}", "endpoint=evil.example/path", "endpoint=http://evil.example", "endpoint=%E0%A4%A", "endpoint=a%0D%0Ab.example"]) {
        assert.equal(JSON.stringify(await run(url, { argument })), "{}", argument);
    }
});

test("the Worker deployment keeps no request logs or traces", async () => {
    // 请求路径里含经纬度，日志与追踪必须显式关闭（省略时 Cloudflare 可能对新 Worker 默认开启）。
    // Request paths carry coordinates, so logs and traces are switched off explicitly (Cloudflare may enable them for new Workers when omitted).
    const config = JSON.parse(await read("wrangler.workers.jsonc"));
    assert.equal(config.observability.enabled, false);
    assert.equal(config.observability.logs.enabled, false);
    assert.equal(config.observability.traces.enabled, false);
    assert.doesNotMatch(await read("src/class/HonoWorkerAdapter.mjs"), /console\.log\(url/);
});

test("non-WeatherKit requests pass through unchanged", async () => {
    for (const url of ["https://example.com/api/v3/weather/x", "https://weatherkit.apple.com.evil.example/api/v3/weather/x"]) {
        assert.equal(JSON.stringify(await run(url)), "{}");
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
    const invalid = await app.request("https://bad_host.example/iringo/nextin.srmodule");
    assert.equal(invalid.status, 400);
    // 模块地址只在 Workers 部署上提供；Pages 部署按上游设定只把天气 API 交给函数（见 tests/severeWeatherPage.test.mjs）。
    // The module route exists on Workers deployments only; Pages keeps upstream's API-only Functions routes (see tests/severeWeatherPage.test.mjs).
});
