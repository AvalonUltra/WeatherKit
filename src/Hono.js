import { fetch } from "@nsnanocat/util";
import { Hono } from "hono/tiny";
import HonoWorkerAdapter from "./class/HonoWorkerAdapter.mjs";
import nextinBackendModule, { isEndpoint } from "./function/nextinBackendModule.mjs";
import { Request } from "./process/Request.mjs";
import { Response } from "./process/Response.mjs";
/***************** Processing *****************/

export default new Hono()
    .get("/", c => c.text("OK"))
    // 自建后端为 Nextin 生成指向自身的模块。 A self-hosted backend serves a Nextin module that points at itself.
    .get("/iringo/nextin.srmodule", c => {
        const host = new URL(c.req.url).host;
        if (!isEndpoint(host)) return c.text("Invalid backend host", 400);
        return c.text(nextinBackendModule(host), 200, { "Cache-Control": "no-store" });
    })
    .all("/:rest{.*}", async c => {
        let $request = await HonoWorkerAdapter.buildRequest(c.req);
        // 只转发到 WeatherKit：其他主机名的部署会把路径第一段当作目标主机，不加限制就成了开放代理。
        // Only forward to WeatherKit: deployments under other host names treat the first path segment as the target, which would make an open proxy.
        if (new URL($request.url).hostname !== "weatherkit.apple.com") return c.text("Not Found", 404);
        $request = HonoWorkerAdapter.buildArgument($request);
        let $response;
        ({ $request, $response } = await Request($request));
        switch (typeof $response) {
            case "undefined": {
                try {
                    $response = await fetch($request);
                } catch (error) {
                    // util 的 fetch 以字符串 reject 网络错误，Hono 不会把非 Error 交给 onError，所以在这里回 502。
                    // util's fetch rejects network errors with a string, which Hono never hands to onError, so answer 502 here.
                    console.error(error);
                    return c.body(`WeatherKit unreachable: ${error?.message ?? error}`, 502, { "X-iRingo-Backend": "unreachable" });
                }
                // 处理出错时原样返回 Apple 的响应：Nextin 后端版的请求脚本拿不到回包，回退只能在这里做。
                // On a processing error return Apple's response unchanged: the Nextin request script never sees the reply, so the fallback lives here.
                const original = HonoWorkerAdapter.snapshotResponse($response);
                try {
                    $response = await Response($request, $response);
                    $response.headers = { ...($response.headers ?? {}), "X-iRingo-Backend": "processed" };
                } catch (error) {
                    console.error(error);
                    $response = HonoWorkerAdapter.passthroughResponse(original);
                }
                break;
            }
            case "object":
                break;
            default:
                throw new TypeError(`Invalid response type: ${typeof $response}`);
        }
        return HonoWorkerAdapter.writeResponse(c, $response);
    })
    .onError((e, c) => {
        console.error(e);
        return c.body(e.message, 500);
    });
