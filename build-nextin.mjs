import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import LZString from "lz-string";

const require = createRequire(import.meta.url);
// The 256 KiB control ran on Nextin 1.4.2 (242). Larger downloads can silently pass through.
const sizeBudget = 256 * 1024;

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
    eval(source);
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
