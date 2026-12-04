import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { packNextin } from "../build-nextin.mjs";

// Fork 专用的 Nextin 模块模板须与 surge.handlebars 保持一致，只允许以下差异：模块名、描述后缀、QUIC 规则与脚本下载地址。
// The fork-only Nextin template must match surge.handlebars except for the module name, description suffix, QUIC rule and script download base.
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const upstreamBase = "https://github.com/NSRingo/WeatherKit/releases/download/";
const forkBase = "https://github.com/AvalonUltra/WeatherKit/releases/download/";
const upstreamQuic = "AND,((OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve))),(PROTOCOL,QUIC),(NOT,((DOMAIN,mask-api.icloud.com,extended-matching)))),REJECT-DROP";
const nextinQuic = "AND,((DOMAIN,weatherkit.apple.com),(PROTOCOL,QUIC)),REJECT-DROP";
// 系统天气会经 Apple Edge Tether 以 IP 直连的 QUIC 取数据，Nextin 的 MITM 看不到，所以两个模块都要按域名拦下它。
// 不能写 IP 规则：Nextin 会去掉 no-resolve，每条域名连接都会先解析一次。
// Weather reaches WeatherKit through Apple Edge Tether over IP-literal QUIC that Nextin's MITM never sees, so both modules block it by domain.
// IP rules are not an option: Nextin strips no-resolve, so every domain connection would be resolved first.
const nextinRules = ["DOMAIN,tether.edge.apple,REJECT", "DOMAIN-SUFFIX,tthr.apple.com,REJECT", nextinQuic];

test("both Nextin modules block Apple Edge Tether by domain before the WeatherKit QUIC rule", async () => {
    for (const path of ["modules/iRingo.WeatherKit.Nextin.srmodule", "modules/iRingo.WeatherKit.Nextin.AirQuality.srmodule"]) {
        const section = (await read(path)).split("\n[Rule]\n")[1].split("\n[")[0];
        assert.deepEqual(section.split("\n").filter(line => line && !line.startsWith("#")), nextinRules, path);
    }
});

test("the native Nextin subscription delivers WK2 and WK3 bytes to the response script", async () => {
    const module = await read("modules/iRingo.WeatherKit.Nextin.srmodule");
    const config = await read("arguments-builder.nextin.config.ts");
    assert.match(config, /template: "\.\/modules\/iRingo\.WeatherKit\.Nextin\.srmodule"/);
    assert.match(module, /^hostname = weatherkit\.apple\.com$/m);
    assert.ok(module.split("\n").includes(nextinQuic));
    assert.doesNotMatch(module, /\{\{\{|engine=webview|, argument=/);

    const scripts = module.split("[Script]")[1].trim().split("\n").filter(line => !line.startsWith("#")).map(line => {
        const options = line.slice(line.indexOf(" = ") + 3).split(", ");
        return Object.fromEntries(options.map(option => {
            const index = option.indexOf("=");
            return [option.slice(0, index), option.slice(index + 1)];
        }));
    });
    const matching = url => scripts.filter(script => new RegExp(script.pattern).test(url));
    const base = "https://weatherkit.apple.com/api/";
    for (const version of ["v2", "v3"]) {
        const matches = matching(base + version + "/weather/zh-Hans/30/120?country=CN&dataSets=airQuality%2CcurrentWeather");
        assert.equal(matches.length, 1);
        const [rule] = matches;
        assert.equal(rule.type, "http-response");
        assert.equal(rule["requires-body"], "true");
        assert.equal(rule["binary-body-mode"], "true");
        assert.match(rule["script-path"], /^https:\/\/github\.com\/AvalonUltra\/WeatherKit\/releases\/download\/v[\w.-]+\/response\.nextin\.js$/);
    }
    assert.equal(matching(base + "v1/availability/30/120")[0].type, "http-response");
    assert.equal(matching(base + "v1/airQualityScale/zh-Hans/EU.EAQI")[0].type, "http-request");
    for (const query of ["ids=30,120", "lang=zh&ids=30%2C120", "lang=zh&ids=warning-123456789"]) {
        assert.equal(matching(base + "v1/weatherAlerts?" + query)[0].type, "http-request");
    }
    assert.deepEqual(matching(base + "v1/weatherAlerts?ids=native-identifier"), []);
    assert.deepEqual(matching("https://example.com/api/v3/weather/zh-Hans/30/120"), []);
});

test("the compact Nextin bundle completes with reassigned script variables and binary output", async () => {
    const request = { url: "https://weatherkit.apple.com/api/v3/weather/en-US/30/120" };
    const response = { headers: { "Content-Type": "application/vnd.apple.flatbuffer" }, bodyBytes: new Uint8Array([1]) };
    const context = Object.create(null);
    Object.defineProperties(context, { $request: { value: request }, $response: { value: response } });
    const completion = new Promise(resolve => { context.$done = resolve; });
    const source = `Promise.resolve().then(() => {
        $response = { headers: $response.headers, bodyBytes: new Uint8Array([2, 3]) };
        $done($response);
    })`;
    runInNewContext(await packNextin(source), context);
    const result = await completion;
    assert.equal(result.headers["X-iRingo-WeatherKit"], "WK3");
    assert.equal(result.headers["Content-Type"], response.headers["Content-Type"]);
    assert.deepEqual([...result.bodyBytes], [2, 3]);
    assert.deepEqual([...response.bodyBytes], [1]);
});

test("WK3 keeps fast provider replies and completes stalled and late GETs only once", async () => {
    let now = 1000;
    const calls = [], timers = new Map(), replies = [];
    const client = Object.freeze({ get(options, callback) {
        assert.equal(this, client);
        calls.push({ options, callback });
    } });
    const context = {
        $request: { url: "https://weatherkit.apple.com/api/v3/weather/en-US/30/120" },
        $response: { headers: {} }, $done() {},
        Date: { now: () => now },
        setTimeout(fn, ms) { timers.set(fn, ms); return fn; },
        clearTimeout(fn) { timers.delete(fn); },
        reply: (...args) => replies.push(args),
    };
    Object.defineProperty(context, "$httpClient", { value: client });
    const source = [
        "globalThis.$argument = { enabled: true };",
        "if (!$argument.enabled) throw Error('Missing settings');",
        "globalThis.$httpClient.get('fast', (err, value) => {",
        "    reply('fast', err, value);",
        "    globalThis.$httpClient.get('stalled', err => {",
        "        reply('stalled', err);",
        "        globalThis.$httpClient.get('afterDeadline', err => reply('afterDeadline', err));",
        "    });",
        "});",
    ].join("\n");
    runInNewContext(await packNextin(source), context);
    assert.deepEqual([...timers.values()], [6000]);
    now += 2400;
    calls[0].callback(null, "provider value");
    assert.deepEqual([...timers.values()], [3600]);
    now += 3600;
    [...timers.keys()][0]();
    calls[1].callback(null, "late");
    assert.deepEqual(calls.map(call => call.options), ["fast", "stalled"]);
    assert.deepEqual(replies, [
        ["fast", null, "provider value"], ["stalled", "WeatherKit provider deadline exceeded"],
        ["afterDeadline", "WeatherKit provider deadline exceeded"],
    ]);
    assert.equal(timers.size, 0);
    assert.equal(context.$httpClient, client);
});

test("Nextin template only differs from the Surge template where intended", async () => {
    const [surge, nextin] = await Promise.all([read("template/surge.handlebars"), read("template/nextin.handlebars")]);
    const comparable = text =>
        text
            .split("\n")
            .filter(line => !line.startsWith("#!name") && !line.startsWith("#!desc") && !line.startsWith("# "))
            .join("\n");
    assert.equal(comparable(nextin).replaceAll(forkBase, upstreamBase).replace(nextinQuic, upstreamQuic), comparable(surge));
    assert.ok(!nextin.includes(upstreamBase));
    assert.equal(nextin.split(forkBase).length - 1, 6);
    assert.match(nextin, /^#!name = .* \(Nextin\)$/m);
    // Nextin 转换规则时会丢掉嵌套的 OR/NOT，模块里只能用两层的 AND。
    // Nextin drops nested OR/NOT when converting rules, so the module may only use a flat AND.
    assert.ok(!/AND,\(\(OR|NOT,/.test(nextin));
    assert.ok(nextin.includes(nextinQuic));
});

test("Nextin module config builds the Surge-format module from the Nextin template with the release arguments", async () => {
    const [config, release, packageJson] = await Promise.all([read("arguments-builder.nextin.config.ts"), read("arguments-builder.release.config.ts"), read("package.json")]);
    assert.match(config, /path: "\.\/dist\/iRingo\.WeatherKit\.Nextin\.sgmodule"/);
    assert.match(config, /template: "\.\/template\/nextin\.handlebars"/);
    const args = text => text.match(/args: \[([^\]]*)\]/)[1].replace(/\s+/g, "");
    assert.equal(args(config), args(release));
    for (const path of ["./dist/iRingo.WeatherKit.Nextin.plugin", "./dist/iRingo.WeatherKit.Nextin.boxjs.json"]) assert.ok(config.includes(path), path);
    assert.match(packageJson, /"build:args:nextin": "arguments-builder build -c arguments-builder\.nextin\.config\.ts"/);
});

test("Nextin Quantumult X template only differs from the Quantumult X template where intended", async () => {
    const [quantumultX, nextin, config] = await Promise.all([read("template/quantumultx.handlebars"), read("template/nextin.quantumultx.handlebars"), read("arguments-builder.nextin.config.ts")]);
    const comparable = text =>
        text
            .split("\n")
            .filter(line => !line.startsWith("#!name") && !line.startsWith("#!desc"))
            .join("\n");
    const cdnBase = "https://cdn.jsdelivr.net/gh/AvalonUltra/WeatherKit@cdn-{{@package 'version'}}/";
    const comparableQX = text =>
        comparable(text)
            .split("\n")
            .filter(line => !line.startsWith("# 脚本从 jsDelivr"))
            .join("\n");
    assert.equal(comparableQX(nextin).replaceAll(cdnBase, `${upstreamBase}v{{@package 'version'}}/`), comparableQX(quantumultX));
    assert.ok(!nextin.includes(upstreamBase));
    assert.equal(nextin.split(cdnBase).length - 1, 6);
    assert.match(nextin, /^#!name = .* \(Nextin\)$/m);
    assert.match(config, /path: "\.\/dist\/iRingo\.WeatherKit\.Nextin\.snippet", template: "\.\/template\/nextin\.quantumultx\.handlebars"/);
});
