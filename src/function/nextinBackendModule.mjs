/**
 * 生成 Nextin 后端版模块。自建后端在 /iringo/nextin.srmodule 用自己的域名生成它，
 * Nextin 没有修改模块参数的界面，这样导入即可指向自己的后端，域名也不必写进公开仓库。
 * modules/iRingo.WeatherKit.Nextin.Backend.srmodule 就是以默认后端生成的同一份内容（由测试保证）。
 * Build the Nextin backend module. A self-hosted backend serves it at /iringo/nextin.srmodule with its own host name,
 * because Nextin has no UI for module arguments; importing it points Nextin at that backend without publishing the host.
 * modules/iRingo.WeatherKit.Nextin.Backend.srmodule is the same text built for the default backend (enforced by tests).
 */
// 通用模块不预设后端：未配置时转发脚本直接放行，天气照常取自 Apple。
// The generic module presets no backend: unconfigured, the forwarding script lets requests reach Apple.
export const DEFAULT_ENDPOINT = "";
export const SCRIPT_URL = "https://github.com/AvalonUltra/WeatherKit/releases/download/v4.0.0-beta4-nextin.9/rewrite.nextin.js";

const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]{1,5})?$/i;

export default function nextinBackendModule(endpoint = DEFAULT_ENDPOINT) {
    const host = HOST.test(endpoint ?? "") ? endpoint.toLowerCase() : DEFAULT_ENDPOINT;
    const script = (name, pattern, timeout) => `${name} = type=http-request, pattern=${pattern}, timeout=${timeout}, script-path=${SCRIPT_URL}, argument=endpoint={{{endpoint}}}`;
    return [
        "#!name = iRingo WeatherKit · Nextin 后端版",
        "#!desc = 把系统天气的 WeatherKit 请求交给 iRingo 后端处理，获得上游完整功能：空气质量、下一小时降水、天气数据与预警。后端处理出错时原样返回 Apple 的数据。导入后请重连 Nextin，转发脚本在重连后才会下载；用 Safari 打开 https://weatherkit.apple.com/iringo/backend/status 可查看后端地址。",
        "#!homepage = https://github.com/AvalonUltra/WeatherKit",
        `#!arguments = endpoint:${host}`,
        "#!arguments-desc = endpoint: 自建后端的域名，如 weatherkit.<子域>.workers.dev；留空则不转发",
        "",
        "[MITM]",
        "hostname = weatherkit.apple.com",
        "",
        "[Rule]",
        "DOMAIN,weather-analytics-events.apple.com,REJECT-DROP",
        "# 系统天气会经 Apple Edge Tether 以 IP 直连的 QUIC 取 WeatherKit，绕过 MITM。拦下 Tether 后它会回落到可 MITM 的 TCP。",
        "# 只按域名匹配（Nextin 会嗅探 QUIC 的 SNI）；不写 IP 规则，因为 Nextin 会去掉 no-resolve，让每条域名连接都去解析一次。",
        "DOMAIN,tether.edge.apple,REJECT",
        "DOMAIN-SUFFIX,tthr.apple.com,REJECT",
        "AND,((DOMAIN,weatherkit.apple.com),(PROTOCOL,QUIC)),REJECT-DROP",
        "",
        "[Script]",
        "# 转发与上游 Rewrite 模块相同的接口；脚本只改写目标地址，立即结束，不占用 Nextin 的脚本引擎。",
        script("Availability", String.raw`^https://weatherkit\.apple\.com/api/v1/availability/`, 5),
        script("Weather", String.raw`^https://weatherkit\.apple\.com/api/v[23]/weather/`, 5),
        script("WeatherAlerts", String.raw`^https://weatherkit\.apple\.com/api/v1/weatherAlerts\?(?:[^#]*&)?ids=(?:[^&#]*-[0-9]{9}|-?[0-9]+(?:\.[0-9]+)?(?:\x2C|%2[Cc])-?[0-9]+(?:\.[0-9]+)?)(?:&|$)`, 5),
        script("BackendStatus", String.raw`^https://weatherkit\.apple\.com/iringo/backend/status$`, 5),
        "",
    ].join("\n");
}
