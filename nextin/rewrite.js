/*
 * iRingo WeatherKit · Nextin 后端版转发脚本
 * 在 Nextin 上实测：网络扩展只有约 45 MiB，跑不动完整处理脚本；header 型 URL Rewrite 只编译不执行；
 * 脚本引擎逐个执行脚本，用 $httpClient 等待后端会卡住所有 MITM 请求，而且 $httpClient 直连出站，被墙的 workers.dev 连不上。
 * 所以这里只用 $done({ url, headers }) 把请求透明转给 iRingo 后端（src/Hono.js），脚本立即结束，由 MITM 经代理去取；
 * 后端处理出错时会原样返回 Apple 的数据（响应头 X-iRingo-Backend: passthrough）；后端连不上或超出额度时，设备上无法回退。
 * Verified on Nextin: the network extension has about 45 MiB, too little for the full handlers; `header` URL rewrites are compiled but never
 * applied; the script engine runs scripts one at a time, so waiting on $httpClient stalls every MITM request, and $httpClient goes out
 * directly, which cannot reach a blocked workers.dev. This script therefore only hands the request to the iRingo backend (src/Hono.js) with
 * $done({ url, headers }) and returns at once; the MITM fetches it through the proxy. On a processing error the backend returns Apple's
 * response unchanged (response header X-iRingo-Backend: passthrough); if the backend is unreachable or over quota, the device cannot fall back.
 * 写法刻意保守：整体包在立即执行函数里、直接调用 $done、不用 ??。
 * Deliberately conservative style: wrapped in an IIFE, calls $done directly and avoids nullish coalescing.
 */
(() => {
    // 未配置后端时不转发：Nextin 无法在设备上回退，转给不可用的后端会让天气直接失败。
    // Without a configured backend nothing is forwarded: Nextin cannot fall back on the device, so an unusable backend would break Weather.
    const DEFAULT_ENDPOINT = "";
    const STATUS_PATH = "/iringo/backend/status";

    // 只接受主机名（可带端口），避免模块参数把请求带到任意路径。
    // Accept a bare host name (optionally with a port) so a module argument cannot redirect to an arbitrary path.
    function readEndpoint(argument) {
        const match = /(?:^|&)endpoint=([^&]*)/.exec(typeof argument === "string" ? argument : "");
        let value = "";
        try {
            value = match ? decodeURIComponent(match[1]).trim().replace(/^"(.*)"$/, "$1") : "";
        } catch (error) {}
        return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]{1,5})?$/i.test(value) ? value.toLowerCase() : DEFAULT_ENDPOINT;
    }

    // 以 weatherkit. 或 dev.weatherkit. 开头的后端直接按原路径转发，与上游 Rewrite 模块一致；
    // 其他 *.pages.dev / *.workers.dev 部署用 /weatherkit.apple.com 前缀，由 HonoWorkerAdapter.routeRewrite 还原。
    // Backends whose host starts with weatherkit. or dev.weatherkit. take the original path, like the upstream Rewrite modules;
    // other *.pages.dev / *.workers.dev deployments take the /weatherkit.apple.com prefix that HonoWorkerAdapter.routeRewrite restores.
    function backendURL(url, endpoint) {
        const prefix = /^(?:dev\.)?weatherkit\./.test(endpoint) ? "" : "/weatherkit.apple.com";
        return url.replace(/^https?:\/\/weatherkit\.apple\.com(?=[/?#]|$)/i, "https://" + endpoint + prefix);
    }

    function requestHeaders(headers, endpoint) {
        const result = {};
        for (const name of Object.keys(headers || {})) {
            const key = name.toLowerCase();
            if (key === "host" || key.charAt(0) === ":" || key === "content-length" || key === "connection") continue;
            result[name] = headers[name];
        }
        result.Host = endpoint;
        return result;
    }

    const endpoint = readEndpoint(typeof $argument === "undefined" ? "" : $argument);
    const path = $request.url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
    if (path === STATUS_PATH) {
        $done({
            response: {
                status: 200,
                headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
                body: endpoint
                    ? "Nextin 后端版已加载。天气请求会转给：" + endpoint + "\n用浏览器打开 https://" + endpoint + "/ 显示 OK 即后端在线；后端处理过的天气响应带有 X-iRingo-Backend: processed。\n"
                    : "Nextin 后端版已加载，但尚未配置后端，天气请求直接发往 Apple。\n请删除此分组，再从自建后端的 /iringo/nextin.srmodule 导入模块。\n",
            },
        });
        return;
    }
    if (!endpoint) {
        $done({});
        return;
    }
    const url = backendURL($request.url, endpoint);
    if (url === $request.url) {
        $done({});
        return;
    }
    $done({ url: url, headers: requestHeaders($request.headers, endpoint) });
})();
