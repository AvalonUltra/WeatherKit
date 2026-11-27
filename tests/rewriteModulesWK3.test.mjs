import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import HonoWorkerAdapter from "../src/class/HonoWorkerAdapter.mjs";

// iOS / macOS 27.3 起天气 App 改用 /api/v3/weather/（WK3）获取天气数据，Rewrite 模块需要像 WK2 一样把它转发到服务端点。
// Since iOS / macOS 27.3 the Weather app fetches weather via /api/v3/weather/ (WK3); Rewrite modules must forward it to the endpoint like WK2.
const v2Pattern = String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v2\/weather\/`;
const v3Pattern = String.raw`^https?:\/\/weatherkit\.apple\.com\/api\/v3\/weather\/`;

// [file, v3 rewrite target, rewrite type]
const lineBasedRewrites = [
    ["modules/iRingo.WeatherKit.Rewrite.sgmodule", "https://{{{endpoint}}}/api/v3/weather/", "header"],
    ["modules/iRingo.WeatherKit.Rewrite.srmodule", "https://{{{endpoint}}}/api/v3/weather/", "header"],
    ["modules/iRingo.WeatherKit.Rewrite.lpx", "https://weatherkit.pages.dev/api/v3/weather/", "header"],
    ["modules/iRingo.WeatherKit.Rewrite.stoverride", "https://weatherkit.pages.dev/api/v3/weather/", "transparent"],
    ["template/surge.rewrite.handlebars", "https://\\{{{endpoint}}}/api/v3/weather/", "header"],
    ["template/shadowrocket.rewrite.handlebars", "https://\\{{{endpoint}}}/api/v3/weather/", "header"],
    ["template/loon.rewrite.handlebars", "https://weatherkit.pages.dev/api/v3/weather/", "header"],
    ["template/stash.rewrite.handlebars", "https://weatherkit.pages.dev/api/v3/weather/", "transparent"],
];

const wk3Requests = [
    "https://weatherkit.apple.com/api/v3/weather/zh-Hans-CN/31.23/121.47?timezone=Asia%2FShanghai&country=CN&dataSets=airQuality,currentWeather,forecastDaily,forecastHourly,forecastNextHour,weatherAlerts",
    "https://weatherkit.apple.com/api/v3/weather/en-US/22.54/114.06?country=CN&dataSets=currentWeather",
];
const otherRequests = [
    "https://weatherkit.apple.com/api/v2/weather/zh-Hans-CN/22.5431/114.0579?country=CN&dataSets=currentWeather,news",
    "https://weatherkit.apple.com/api/v1/availability/31.23/121.47?country=CN",
    "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=32.115,118.814",
    "https://weatherkit.apple.com/api/v1/airQualityScale/zh-Hans/HJ6332012.2604",
];
const endpoints = ["weatherkit.pages.dev", "dev.weatherkit.pages.dev"];

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("Rewrite modules and templates forward WK3 weather exactly like WK2", async () => {
    for (const [path, target, type] of lineBasedRewrites) {
        const lines = (await read(path)).split("\n");
        const v2Index = lines.findIndex(line => line.includes(v2Pattern));
        const v3Indexes = lines.flatMap((line, index) => (line.includes(v3Pattern) ? [index] : []));
        assert.notEqual(v2Index, -1, path);
        assert.equal(v3Indexes.length, 1, path);
        const [v3Index] = v3Indexes;
        assert.ok(lines[v3Index].endsWith(`${v3Pattern} ${target} ${type}`), `${path}: ${lines[v3Index]}`);
        assert.equal(lines[v3Index], lines[v2Index].replaceAll("v2", "v3"), path);
        assert.match(lines[v3Index - 1], /^\s*# .*WeatherKit\.api\.v3\.weather\.response$/, path);
        assert.equal(lines[v3Index - 1], lines[v2Index - 1].replace("api.v2.weather", "api.v3.weather"), path);
    }
});

test("Egern Rewrite module forwards WK3 weather exactly like WK2", async () => {
    const lines = (await read("modules/iRingo.WeatherKit.Rewrite.yaml")).split("\n");
    const v2Index = lines.indexOf(`- match: ${v2Pattern}`);
    assert.notEqual(v2Index, -1);
    let v2End = v2Index + 1;
    while (lines[v2End]?.startsWith("  ")) v2End++;
    const v2Entry = lines.slice(v2Index, v2End);
    const v3Entry = lines.slice(v2End, v2End + v2Entry.length);
    assert.deepEqual(
        v3Entry,
        v2Entry.map(line => line.replaceAll("v2", "v3")),
    );
    assert.ok(v3Entry.includes("  location: https://{{{endpoint}}}/api/v3/weather/"));
    assert.equal(lines.filter(line => line.includes(v3Pattern)).length, 1);
});

test("WK3 rewrite keeps the request path and query and does not overlap other rules", () => {
    const v3Regex = new RegExp(v3Pattern);
    for (const url of wk3Requests) {
        for (const endpoint of endpoints) {
            assert.equal(url.replace(v3Regex, `https://${endpoint}/api/v3/weather/`), url.replace("https://weatherkit.apple.com/", `https://${endpoint}/`));
        }
        assert.doesNotMatch(url, new RegExp(v2Pattern));
    }
    for (const url of otherRequests) assert.doesNotMatch(url, v3Regex);
});

test("Rewrite endpoints route WK3 weather back to Apple", () => {
    for (const url of wk3Requests) {
        for (const endpoint of endpoints) {
            const rewritten = new URL(url.replace("https://weatherkit.apple.com/", `https://${endpoint}/`));
            const routed = HonoWorkerAdapter.routeRewrite(rewritten, rewritten.pathname.slice(1));
            assert.equal(routed.toString(), new URL(url).toString(), `${endpoint}: ${url}`);
        }
    }
});
