import { $app, Console, done } from "@nsnanocat/util";
import { Response } from "./process/Response.mjs";

// Fork 诊断入口：与 response.js 相同的处理，结束时发一条通知，说明脚本是否运行、输入输出形态与告警，便于在 Nextin 真机上定位。
// Fork diagnostic entry: same processing as response.js, plus a notification at the end describing whether the script ran, the input/output shapes and warnings.
const startedAt = Date.now();
const warnings = [];
const log = console.log;
console.log = (...items) => {
    const line = items.map(String).join(" ");
    if (/^(⚠️|❌)/.test(line) && warnings.length < 4) warnings.push(line.slice(0, 120));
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
const contentType = $response?.headers?.["Content-Type"] ?? $response?.headers?.["content-type"];
const inputBodyBytes = $response?.bodyBytes;
const inputBody = $response?.body;
const inputBytes = bytesOf(inputBodyBytes) ?? bytesOf(inputBody);
const inputCopy = inputBytes ? inputBytes.slice() : undefined;
let failure;

!(async () => {
    $response = await Response($request, $response);
})()
    .catch(error => {
        failure = error;
        Console.error(error);
    })
    .finally(() => {
        try {
            const output = $response?.bodyBytes ?? $response?.body;
            const outputBytes = bytesOf(output);
            const changed = inputCopy && outputBytes ? outputBytes.length !== inputCopy.length || outputBytes.some((byte, index) => byte !== inputCopy[index]) : "?";
            const subtitle = `平台 ${$app} · ${changed === true ? "已改写" : changed === false ? "未改写" : "未知"} · ${Date.now() - startedAt}ms`;
            const body = [
                `状态 ${$response?.status ?? $response?.statusCode} 类型 ${contentType}`,
                `输入 bodyBytes=${describe(inputBodyBytes)} body=${describe(inputBody)}`,
                `输出 bodyBytes=${describe($response?.bodyBytes)} body=${describe($response?.body)}`,
                failure ? `异常 ${failure?.name}: ${failure?.message}`.slice(0, 160) : "异常 无",
                ...warnings,
            ].join("\n");
            if (typeof $notify === "function") $notify("iRingo WK3 诊断", subtitle, body);
            else $notification?.post?.("iRingo WK3 诊断", subtitle, body);
        } catch (error) {
            log(`diag failed: ${error}`);
        }
        done($response);
    });
