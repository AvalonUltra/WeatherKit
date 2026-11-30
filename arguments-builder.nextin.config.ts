import { defineConfig } from "@iringo/arguments-builder";
import { airQuality, api, calculate, dataSets, logLevel, nextHour, storage, weather, weatherAlerts } from "./arguments-builder.full.config";

// Fork 专用：生成 Nextin 可导入的 Surge 格式模块，参数与正式版一致，脚本从 AvalonUltra/WeatherKit 的 Release 下载。
// Fork only: build a Surge-format module that Nextin can import, with the release arguments and scripts served from AvalonUltra/WeatherKit releases.
export default defineConfig({
    output: {
        surge: {
            path: "./dist/iRingo.WeatherKit.Nextin.sgmodule",
            template: "./template/nextin.handlebars",
        },
        // 生成器总会输出 Loon 插件与 BoxJs 设置；放进 dist，避免在仓库根目录留下文件。
        // The builder always emits a Loon plugin and BoxJs settings; keep them in dist instead of the repository root.
        loon: { path: "./dist/iRingo.WeatherKit.Nextin.plugin" },
        customItems: [
            { path: "./dist/iRingo.WeatherKit.Nextin.snippet", template: "./template/nextin.quantumultx.handlebars" },
            // The raw subscription and the release asset use the same native Nextin module.
            { path: "./dist/iRingo.WeatherKit.Nextin.srmodule", template: "./modules/iRingo.WeatherKit.Nextin.srmodule" },
        ],
        boxjsSettings: { path: "./dist/iRingo.WeatherKit.Nextin.boxjs.json", scope: "@iRingo.WeatherKit.Settings" },
    },
    args: [...dataSets, ...weather, ...weatherAlerts, ...nextHour, ...airQuality, ...calculate, ...api, ...storage, ...logLevel],
});
