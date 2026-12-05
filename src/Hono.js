import { fetch } from "@nsnanocat/util";
import { Hono } from "hono/tiny";
import HonoWorkerAdapter from "./class/HonoWorkerAdapter.mjs";
import nextinBackendModule from "./function/nextinBackendModule.mjs";
import { Request } from "./process/Request.mjs";
import { Response } from "./process/Response.mjs";
/***************** Processing *****************/

export default new Hono()
    .get("/", c => c.text("OK"))
    // 自建后端为 Nextin 生成指向自身的模块。 A self-hosted backend serves a Nextin module that points at itself.
    .get("/iringo/nextin.srmodule", c => c.text(nextinBackendModule(new URL(c.req.url).host), 200, { "Cache-Control": "no-store" }))
    .all("/:rest{.*}", async c => {
        let $request = await HonoWorkerAdapter.buildRequest(c.req);
        $request = HonoWorkerAdapter.buildArgument($request);
        let $response;
        ({ $request, $response } = await Request($request));
        switch (typeof $response) {
            case "undefined": {
                $response = await fetch($request);
                // 处理出错时原样返回 Apple 的响应：Nextin 后端版的请求脚本拿不到回包，回退只能在这里做。
                // On a processing error return Apple's response unchanged: the Nextin request script never sees the reply, so the fallback lives here.
                const original = HonoWorkerAdapter.snapshotResponse($response);
                try {
                    $response = await Response($request, $response);
                    $response.headers = { ...($response.headers ?? {}), "X-iRingo-Backend": "processed" };
                } catch (error) {
                    console.error(error);
                    $response = { ...original, headers: { ...original.headers, "X-iRingo-Backend": "passthrough" } };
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
