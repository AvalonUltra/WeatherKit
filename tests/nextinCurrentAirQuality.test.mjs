import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { ByteBuffer } from "flatbuffers";
import { rollup } from "rollup";
import config from "../rollup.nextin-aq.config.mjs";

const bundle = await rollup(config);
const { output } = await bundle.generate(config.output);
await bundle.close();
const script = output[0].code;
const fixture = await readFile(new URL("./fixtures/wk3-aq.synthetic.bin", import.meta.url));
const type = "application/vnd.apple.flatbuffer;messageType=WK3.Weather";

test("the release module requests binary weather data with the compact, versioned script", async () => {
    const module = await readFile(new URL("../modules/iRingo.WeatherKit.Nextin.AirQuality.srmodule", import.meta.url), "utf8");
    const line = module.split("\n").find(row => row.startsWith("CurrentAirQuality ="));
    const pattern = new RegExp(/pattern=([^,]+)/.exec(line)[1]);
    assert.ok(pattern.test("https://weatherkit.apple.com/api/v3/weather/en/32.1/118.8"));
    assert.ok(!pattern.test("https://weatherkit.apple.com/api/v3/availability/32.1/118.8"));
    assert.match(line, /requires-body=true, binary-body-mode=true, max-size=98304/);
    assert.match(line, /\/releases\/download\/v4\.0\.0-beta4-nextin\.8\/air-quality\.nextin\.js$/);
    assert.ok(Buffer.byteLength(script) < 16 * 1024, "keep the response handler small for Nextin");
});

function execute(response, storage) {
    let result;
    runInNewContext(script, {
        $response: response, $done: value => { result = value; }, $persistentStore: storage,
        Uint8Array, DataView, ArrayBuffer,
    });
    return result;
}

function chineseSample(fields) {
    const bytes = Buffer.from(fixture);
    const name = "HJ6332012.2604";
    const at = bytes.indexOf("EPA_NowCast.2604");
    assert.ok(at > 4);
    bytes.fill(0, at, at + bytes.readUInt32LE(at - 4));
    bytes.write(name, at);
    bytes.writeUInt32LE(name.length, at - 4);
    const root = bytes.readUInt32LE(0);
    bytes.writeUInt16LE(4 + fields * 2, root - bytes.readInt32LE(root));
    return bytes;
}

function field(bb, table, slot) {
    return table + bb.__offset(table, 4 + slot * 2);
}

for (const fields of [15, 18]) {
    test("live AQ uses measured PM2.5 and preserves every other product in a " + fields + "-field WK3 root", () => {
        const original = chineseSample(fields);
        const before = Buffer.from(original);
        const headers = { "Content-Type": type, "Content-Length": String(original.length), ETag: "old" };
        const result = execute({ status: 200, headers, bodyBytes: original });
        assert.deepEqual(original, before);
        assert.equal(result.body, result.bodyBytes);
        assert.equal(result.headers["X-iRingo-WeatherKit"], "WK3-AQ.8");
        assert.equal(result.headers["Content-Length"], undefined);
        assert.equal(result.headers.ETag, undefined);
        const bb = new ByteBuffer(result.body), root = bb.readUint32(0);
        const aq = bb.__indirect(field(bb, root, 0));
        assert.equal(bb.__string(field(bb, aq, 7)), "EU.EAQI");
        assert.equal(bb.readUint16(field(bb, aq, 2)), 17);
        assert.equal(bb.readUint8(field(bb, aq, 1)), 2);
        const raw = new ByteBuffer(before), oldRoot = raw.readUint32(0);
        const arenaShift = result.body.length - before.length;
        assert.deepEqual(Buffer.from(result.body.subarray(arenaShift)), before);
        for (const slot of [1, 2, 3, 4, 5, 9, 14, ...(fields === 18 ? [17] : [])]) {
            const target = raw.__indirect(field(raw, oldRoot, slot));
            assert.equal(bb.__indirect(field(bb, root, slot)), fields === 18 ? target : target + arenaShift);
        }
        assert.equal(Object.keys(execute({ status: 200, headers, bodyBytes: result.body })).length, 0);
    });
}

test("foreign scales, malformed input, other formats and error responses pass through", () => {
    for (const [status, contentType, body] of [
        [200, type, fixture], [200, type, new Uint8Array(6)], [401, type, chineseSample(15)],
        [200, "application/json", chineseSample(15)], [200, type, Uint8Array.from({ length: 48 }, () => 255)],
    ]) assert.equal(Object.keys(execute({ status, headers: { "Content-Type": contentType }, body })).length, 0);
});

test("status records only the last completed conversion", () => {
    const store = new Map();
    const storage = { read: key => store.get(key), write: (value, key) => store.set(key, value) };
    assert.match(execute(undefined, storage).response.body, /尚未记录/);
    execute({ status: 200, headers: { "Content-Type": type }, body: chineseSample(15) }, storage);
    assert.equal(store.size, 1);
    assert.match(execute(undefined, storage).response.body, /\d{4}-\d{2}-\d{2}T/);
});
