/*
 * iRingo WeatherKit · Nextin 后端版转发脚本
 * Nextin 的网络扩展只有约 45 MiB 内存，跑不动完整处理脚本；header 型 URL Rewrite 只编译不执行，
 * 请求脚本改写 URL 后也不再执行响应脚本。所以这里用 $httpClient 把请求交给 iRingo 后端（src/Hono.js），
 * 把后端返回的字节原样交给系统天气；后端出错或超时就放行原请求，直接取 Apple 的数据。
 * Nextin's network extension has about 45 MiB, too little for the full handlers; `header` URL rewrites are compiled but never applied,
 * and response scripts no longer run once a request script rewrites the URL. This script therefore fetches the iRingo backend
 * (src/Hono.js) with $httpClient and returns its bytes unchanged; on any backend error or timeout the original request goes to Apple.
 */
const DEFAULT_ENDPOINT = "dev.weatherkit.pages.dev";
const STATUS_KEY = "iRingo.WeatherKit.Nextin.Backend";
const STATUS_PATH = "/iringo/backend/status";

// 只接受主机名（可带端口），避免模块参数把请求带到任意路径。
// Accept a bare host name (optionally with a port) so a module argument cannot redirect to an arbitrary path.
function readEndpoint(argument) {
    const match = /(?:^|&)endpoint=([^&]*)/.exec(typeof argument === "string" ? argument : "");
    let value = "";
    try {
        value = match ? decodeURIComponent(match[1]).trim().replace(/^"(.*)"$/, "$1") : "";
    } catch {}
    return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]{1,5})?$/i.test(value) ? value.toLowerCase() : DEFAULT_ENDPOINT;
}

// 以 weatherkit. 或 dev.weatherkit. 开头的后端直接按原路径转发，与上游 Rewrite 模块一致；
// 其他 *.pages.dev / *.workers.dev 部署用 /weatherkit.apple.com 前缀，由 HonoWorkerAdapter.routeRewrite 还原。
// Backends whose host starts with weatherkit. or dev.weatherkit. take the original path, like the upstream Rewrite modules;
// other *.pages.dev / *.workers.dev deployments take the /weatherkit.apple.com prefix that HonoWorkerAdapter.routeRewrite restores.
function backendURL(url, endpoint) {
    const prefix = /^(?:dev\.)?weatherkit\./.test(endpoint) ? "" : "/weatherkit.apple.com";
    return url.replace(/^https?:\/\/weatherkit\.apple\.com(?=[/?#]|$)/i, `https://${endpoint}${prefix}`);
}

function requestHeaders(headers, endpoint) {
    const result = {};
    for (const [name, value] of Object.entries(headers || {})) {
        const key = name.toLowerCase();
        if (key === "host" || key.startsWith(":") || key === "content-length" || key === "connection") continue;
        result[name] = value;
    }
    result.Host = endpoint;
    return result;
}

function responseHeaders(headers) {
    const result = {};
    for (const [name, value] of Object.entries(headers || {})) {
        if (!/^(content-length|content-encoding|transfer-encoding|connection)$/i.test(name)) result[name] = value;
    }
    return result;
}

function record(entry) {
    try {
        $persistentStore.write(JSON.stringify(entry), STATUS_KEY);
    } catch {}
}

function statusPage(endpoint) {
    let last;
    try {
        last = JSON.parse($persistentStore.read(STATUS_KEY) || "null");
    } catch {}
    const lines = [`Nextin 后端版已加载。后端：${endpoint}`];
    if (!last) lines.push("尚未转发过天气请求。打开系统天气后再刷新此页。");
    else if (last.ok) lines.push(`最近一次由后端处理成功：${last.time}（${last.path}）`);
    else lines.push(`最近一次后端失败，已改用 Apple 原始数据：${last.time}（${last.path}，${last.status ?? last.error}）`);
    return { response: { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }, body: lines.join("\n") + "\n" } };
}

function handle(request, argument, finish) {
    const endpoint = readEndpoint(argument);
    const path = request.url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
    if (path === STATUS_PATH) return finish(statusPage(endpoint));
    const url = backendURL(request.url, endpoint);
    if (url === request.url || (request.method && request.method !== "GET")) return finish({});
    $httpClient.get({ url, headers: requestHeaders(request.headers, endpoint), timeout: 20, "binary-mode": true }, (error, response, data) => {
        const status = response ? (response.status ?? response.statusCode) : undefined;
        const time = new Date().toISOString();
        if (error || status !== 200 || !data) {
            record({ ok: false, time, path, status, error: error ? String(error).slice(0, 160) : undefined });
            return finish({});
        }
        record({ ok: true, time, path, status });
        finish({ response: { status: 200, headers: responseHeaders(response.headers), body: data } });
    });
}

handle($request, typeof $argument === "undefined" ? "" : $argument, $done);
