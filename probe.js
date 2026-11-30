// Fork 诊断用的 1 KB 探测脚本：被 echo-response / http-request 规则调用时直接返回一张 HTML，证明「脚本已下载并运行」。
// 1 KB probe used by fork diagnostics: when invoked by an echo-response / http-request rule it returns an HTML page proving the script was downloaded and ran.
(() => {
    const platform = typeof $task !== "undefined" ? "Quantumult X" : typeof $loon !== "undefined" ? "Loon" : typeof $rocket !== "undefined" ? "Shadowrocket" : typeof $environment !== "undefined" ? "Surge" : "unknown";
    const escapeHtml = text => String(text).replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);
    const url = typeof $request !== "undefined" ? $request.url : "";
    const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>iRingo 探测</title><h3>iRingo 小脚本运行成功</h3><p>请求：${escapeHtml(url)}</p><p>平台：${escapeHtml(platform)}</p><p>时间：${new Date().toISOString()}</p>`;
    const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
    if (typeof $task !== "undefined") $done({ status: "HTTP/1.1 200 OK", headers, body: html });
    else $done({ response: { status: 200, headers, body: html } });
})();
