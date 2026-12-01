import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import LZString from "lz-string";

const require = createRequire(import.meta.url);
// The 256 KiB control ran on Nextin 1.4.2 (242). Larger downloads can silently pass through.
const sizeBudget = 256 * 1024;

// Nextin runs the whole Weather rule for at most 20 seconds. All optional
// provider GETs share one deadline, even when a provider starts another lookup.
// The original handler already preserves Apple's data on provider errors.
function weatherEnvironment(host) {
    const client = host.$httpClient;
    if (typeof client?.get !== "function" || typeof setTimeout !== "function" || typeof clearTimeout !== "function") return host;
    const deadline = Date.now() + 6000;
    const timeoutError = "WeatherKit provider deadline exceeded";
    function get(options, callback) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return callback(timeoutError, null, null);
        let settled = false;
        function finish(...args) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            callback(...args);
        }
        const timer = setTimeout(() => finish(timeoutError, null, null), remaining);
        try {
            return client.get(options, finish);
        } catch (error) {
            clearTimeout(timer);
            settled = true;
            throw error;
        }
    }
    const scopedClient = Object.create(client, { get: { value: get } });
    // The shared settings library initializes globalThis.$argument and reads
    // the same binding as $argument. Keep writes on the real script global.
    const scope = Object.create(host, { $httpClient: { value: scopedClient } });
    return new Proxy(scope, { set: (_, key, value) => Reflect.set(host, key, value) });
}

export async function packNextin(source) {
    const [decoder, license] = await Promise.all([
        readFile(require.resolve("lz-string/libs/lz-string.min.js"), "utf8"),
        readFile(require.resolve("lz-string/LICENSE"), "utf8"),
    ]);
    const payload = LZString.compressToBase64(source);
    if (!source || LZString.decompressFromBase64(payload) !== source) throw new Error("Invalid WeatherKit bundle");
    const hash = createHash("sha256").update(source).digest("hex");
    // Direct eval preserves the script variables supplied by Nextin. Its only input is
    // the local bundle embedded at build time. The MIT notice travels with the decoder.
    const script = `/* WeatherKit bundle SHA-256 ${hash}
LZ-String
${license.trim()}
*/
(function ($request, $response, complete) {
    function unpack(module, define, angular) {
        ${decoder.trim()}
        return LZString.decompressFromBase64;
    }
    function $done(result) {
        if ($response && result && /^https:\\/\\/weatherkit\\.apple\\.com\\/api\\/v3\\/weather\\//.test($request.url)) {
            result.headers = Object.assign({}, result.headers || $response.headers, {"X-iRingo-WeatherKit": "WK3"});
        }
        complete(result);
    }
    const source = unpack()(${JSON.stringify(payload)});
    if (!source) return complete({});
    const scope = $response && /^https:\\/\\/weatherkit\\.apple\\.com\\/api\\/v3\\/weather\\//.test($request.url)
        ? (${weatherEnvironment.toString()})(globalThis) : globalThis;
    (function (globalThis) { eval(source); })(scope);
})($request, typeof $response === "undefined" ? undefined : $response, $done);
`;
    if (Buffer.byteLength(script) > sizeBudget) throw new Error("Nextin script exceeds the tested 256 KiB budget");
    return script;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [, , input = "dist", output = input] = process.argv;
    const files = await Promise.all(["request", "response"].map(async name => {
        const source = await readFile(join(input, name + ".bundle.js"), "utf8");
        return [name + ".nextin.js", await packNextin(source)];
    }));
    await mkdir(output, { recursive: true });
    for (const [name, content] of files) await writeFile(join(output, name), content);
}
