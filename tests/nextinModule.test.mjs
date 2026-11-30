import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Fork 专用的 Nextin 模块模板须与 surge.handlebars 保持一致，只允许以下差异：模块名、描述后缀、QUIC 规则与脚本下载地址。
// The fork-only Nextin template must match surge.handlebars except for the module name, description suffix, QUIC rule and script download base.
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const upstreamBase = "https://github.com/NSRingo/WeatherKit/releases/download/";
const forkBase = "https://github.com/AvalonUltra/WeatherKit/releases/download/";
const upstreamQuic = "AND,((OR,((IP-ASN,714,no-resolve),(IP-ASN,6185,no-resolve))),(PROTOCOL,QUIC),(NOT,((DOMAIN,mask-api.icloud.com,extended-matching)))),REJECT-DROP";
const nextinQuic = "AND,((DOMAIN,weatherkit.apple.com),(PROTOCOL,QUIC)),REJECT-DROP";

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
