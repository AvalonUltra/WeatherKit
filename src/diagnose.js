import { $app, done } from "@nsnanocat/util";
import { WK3 } from "@nsringo/weatherkit";
import { Builder, ByteBuffer } from "flatbuffers";
import { Response } from "./process/Response.mjs";

// Fork 诊断页：在 Safari 打开 https://weatherkit.apple.com/iringo/diagnose，被 MITM 后由本脚本直接返回 HTML 报告：
// 运行环境、以及在客户端真实 JS 运行时里用合成 WK3 样本跑一遍完整的 v3 处理（含空气质量替换）的结果。
// Fork diagnostic page: opening https://weatherkit.apple.com/iringo/diagnose in Safari returns an HTML report built by this script
// (runtime environment plus a full v3 run on a synthetic WK3 sample inside the client's real JS runtime).
const lines = [];
const add = (label, value) => lines.push([label, String(value)]);
const warnings = [];
const log = console.log;
console.log = (...items) => {
    const line = items.map(String).join(" ");
    if (/^(⚠️|❌)/.test(line) && warnings.length < 12) warnings.push(line.slice(0, 200));
    log(...items);
};
const describe = value => {
    if (value === undefined || value === null) return String(value);
    if (typeof value === "string") return `string(${value.length})`;
    return `${value?.constructor?.name ?? typeof value}(${value.byteLength ?? value.length ?? "?"})`;
};
const bytesOf = value => {
    if (!value || typeof value === "string") return undefined;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return undefined;
};

function sampleWeather() {
    const builder = new Builder(2048);
    const metadata = { providerName: "Apple synthetic", sourceType: "MODELED", temporarilyUnavailable: false, latitude: 22.54, longitude: 114.06, readTime: Math.trunc(Date.now() / 1000) };
    const pollutants = [
        { pollutantType: "PM2_5", amount: 35, units: "MICROGRAMS_PER_CUBIC_METER" },
        { pollutantType: "PM10", amount: 60, units: "MICROGRAMS_PER_CUBIC_METER" },
        { pollutantType: "OZONE", amount: 80, units: "MICROGRAMS_PER_CUBIC_METER" },
        { pollutantType: "NO2", amount: 30, units: "MICROGRAMS_PER_CUBIC_METER" },
        { pollutantType: "SO2", amount: 8, units: "MICROGRAMS_PER_CUBIC_METER" },
        { pollutantType: "CO", amount: 600, units: "MICROGRAMS_PER_CUBIC_METER" },
    ];
    const airQuality = WK3.Codec.encode("AirQuality", builder, { metadata: { ...metadata, providerName: "QWeather" }, categoryIndex: 2, index: 84, isSignificant: false, primaryPollutant: "PM10", pollutants, scale: "HJ6332012.2604" });
    const currentWeather = WK3.Codec.encode("CurrentWeatherData", builder, { metadata, temperature: 5, conditionCode: ["SNOW"], windDirection: 180 });
    WK3.Weather.startWeather(builder);
    WK3.Weather.addAirQuality(builder, airQuality);
    WK3.Weather.addCurrentWeather(builder, currentWeather);
    builder.finish(WK3.Weather.endWeather(builder));
    return builder.asUint8Array().slice();
}

async function selfTest() {
    const url = "https://weatherkit.apple.com/api/v3/weather/zh-Hans-CN/22.54/114.06?timezone=Asia%2FShanghai&country=CN&dataSets=airQuality,currentWeather";
    const source = sampleWeather();
    const request = { method: "GET", url, headers: { "User-Agent": "WeatherKit_Weather_iOS_Version 27.3 (iRingo diagnose)", Accept: "application/vnd.apple.flatbuffer;messageType=WK3.Weather" } };
    const response = { status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer;messageType=WK3.Weather" }, body: source.slice(), bodyBytes: source.buffer.slice(0) };
    const realRequest = globalThis.$request;
    const startedAt = Date.now();
    try {
        globalThis.$request = request;
        const output = await Response(request, response);
        const bytes = bytesOf(output.bodyBytes ?? output.body);
        add("自测 用时", `${Date.now() - startedAt}ms`);
        add("自测 输出", `bodyBytes=${describe(output.bodyBytes)} body=${describe(output.body)}`);
        if (!bytes) return add("自测 结果", "没有可解码的输出");
        const changed = bytes.length !== source.length || bytes.some((byte, index) => byte !== source[index]);
        add("自测 是否改写", changed);
        const body = WK3.Codec.decode("Weather", WK3.Weather.getRootAsWeather(new ByteBuffer(bytes)), { uuidStrings: true });
        add("自测 空气质量", `scale=${body.airQuality?.scale} index=${body.airQuality?.index} 来源=${body.airQuality?.metadata?.providerName?.split("\n")[0]}`);
        add("自测 当前天气", `来源=${body.currentWeather?.metadata?.providerName} 温度=${body.currentWeather?.temperature} 状况=${JSON.stringify(body.currentWeather?.conditionCode)}`);
    } catch (error) {
        add("自测 异常", `${error?.name}: ${error?.message}\n${String(error?.stack ?? "").slice(0, 600)}`);
    } finally {
        globalThis.$request = realRequest;
    }
}

const escapeHtml = text => text.replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);

!(async () => {
    add("脚本已运行", new Date().toISOString());
    add("识别平台 $app", $app);
    for (const name of ["$task", "$loon", "$rocket", "Egern", "$environment", "$httpClient", "$persistentStore", "$prefs", "$notification", "$notify", "$argument", "$script"]) add(`typeof ${name}`, typeof globalThis[name]);
    add("$environment", JSON.stringify(globalThis.$environment ?? null));
    add("$argument", typeof globalThis.$argument === "string" ? globalThis.$argument.slice(0, 200) : JSON.stringify(globalThis.$argument ?? null));
    add("页面请求", `${globalThis.$request?.method} ${globalThis.$request?.url}`);
    try {
        const probe = new URL("https://example.com/a?b=1");
        probe.searchParams.set("c", "2");
        add("URL 补丁行为", `searchParams.set 后 href=${probe.href}`);
    } catch (error) {
        add("URL 异常", error?.message);
    }
    await selfTest();
})()
    .catch(error => add("顶层异常", `${error?.name}: ${error?.message}`))
    .finally(() => {
        if (warnings.length) add("告警", warnings.join("\n"));
        const rows = lines.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td><pre>${escapeHtml(value)}</pre></td></tr>`).join("");
        const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>iRingo WeatherKit 诊断</title><style>body{font:14px -apple-system,sans-serif;margin:12px}th{text-align:left;vertical-align:top;padding:4px 8px 4px 0;white-space:nowrap}pre{margin:0;white-space:pre-wrap;word-break:break-all}td{padding:4px 0}</style><h3>iRingo WeatherKit 诊断</h3><table>${rows}</table>`;
        const response = { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, body: html };
        switch ($app) {
            case "Quantumult X":
                done(response);
                break;
            default:
                done({ response });
                break;
        }
    });
