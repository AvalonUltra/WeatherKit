import AirQuality from "../src/class/AirQuality.mjs";

// WK3.Schema.tables.Weather contains 15 optional product-table offsets. Preserve
// the original arena so that every unmodified product, vector and timestamp is exact.
const WEATHER_FIELDS = 15;
const AQ_FIELDS = 8;
const SCALE = "EU.EAQI";
const TYPES = { 6: "NO2", 8: "OZONE", 9: "PM2_5", 10: "SO2", 11: "PM10" };
const UNITS = { 1: "PARTS_PER_BILLION", 2: "MICROGRAMS_PER_CUBIC_METER" };

function readTable(view, pos) {
    const vt = pos - view.getInt32(pos, true);
    const size = view.getUint16(vt, true);
    const objectSize = view.getUint16(vt + 2, true);
    if (size < 4 || size % 2 || vt + size > view.byteLength || objectSize < 4 || pos + objectSize > view.byteLength) throw new RangeError("Invalid table");
    return {
        count: (size - 4) / 2,
        field(slot, width = 4) {
            const offset = 4 + 2 * slot < size ? view.getUint16(vt + 4 + 2 * slot, true) : 0;
            if (offset && (offset < 4 || offset + width > objectSize)) throw new RangeError("Invalid field");
            return offset ? pos + offset : 0;
        },
    };
}

function target(view, field) {
    if (!field) return 0;
    const offset = view.getUint32(field, true);
    if (offset < 4 || field + offset + 4 > view.byteLength) throw new RangeError("Invalid offset");
    return field + offset;
}

function readings(view, vector) {
    const result = [];
    const count = view.getUint32(vector, true);
    if (count > 64 || vector + 4 + 4 * count > view.byteLength) return result;
    for (let i = 0; i < count; i++) {
        const table = readTable(view, target(view, vector + 4 + 4 * i));
        const type = table.field(0, 1);
        const unit = table.field(2, 1);
        const amountPos = table.field(1);
        const pollutantType = type && TYPES[view.getUint8(type)];
        const units = unit && UNITS[view.getUint8(unit)];
        const amount = amountPos ? view.getFloat32(amountPos, true) : 0;
        if (pollutantType && units && Number.isFinite(amount) && amount >= 0 && (view.getUint8(unit) === 2 || AirQuality.Config.STP_ConversionFactors.US[pollutantType] > 0)) {
            result.push({ pollutantType, units, amount });
        }
    }
    return result;
}

const align = (n, alignment) => Math.ceil(n / alignment) * alignment;

// Put two small tables before the original packet. Each field is four-byte
// aligned. Forward offsets can reference the original metadata and readings
// directly, including fields added to those products by future system versions.
function layout(start, count) {
    const vsize = 4 + 2 * count;
    const pos = align(start + vsize, 4);
    return { start, count, vsize, pos, end: pos + 4 + 4 * count };
}

function writeTable(view, { start, count, vsize, pos, end }) {
    view.setUint16(start, vsize, true);
    view.setUint16(start + 2, end - pos, true);
    view.setInt32(pos, pos - start, true);
    const field = slot => {
        if (slot >= count) throw new RangeError("Unknown field");
        const offset = 4 + 4 * slot;
        view.setUint16(start + 4 + 2 * slot, offset, true);
        return pos + offset;
    };
    return {
        pointer(slot, to) { const at = field(slot); view.setUint32(at, to - at, true); },
        byte(slot, value) { view.setUint8(field(slot), value); },
        short(slot, value) { view.setUint16(field(slot), value, true); },
    };
}

function convertCurrentAQ(bytes) {
    const source = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const root = readTable(source, source.getUint32(0, true));
    if (!root.count) return;
    const aqPos = target(source, root.field(0));
    if (!aqPos) return;
    const original = readTable(source, aqPos);
    if (original.count > AQ_FIELDS) return;
    const metadata = target(source, original.field(0));
    const vector = target(source, original.field(4));
    const name = target(source, original.field(7));
    if (!metadata || !vector || !name) return;
    const unavailable = readTable(source, metadata).field(9, 1);
    if (unavailable && source.getUint8(unavailable)) return;
    const length = source.getUint32(name, true);
    if (length > 64 || name + 4 + length > bytes.length) return;
    const scale = String.fromCharCode(...bytes.subarray(name + 4, name + 4 + length));
    if (!AirQuality.ScaleMatches(scale, "HJ6332012")) return;
    const pollutants = readings(source, vector);
    if (!pollutants.length) return;
    const result = AirQuality.EuropeanIndex(pollutants);
    const primary = Object.keys(TYPES).find(key => TYPES[key] === result.primaryPollutant);
    if (!primary || result.scale !== SCALE || !Number.isInteger(result.index) || result.index < 0 || result.index > 65535) return;
    if (!Number.isInteger(result.categoryIndex) || result.categoryIndex < 1 || result.categoryIndex > 6) return;

    const rootLayout = root.count <= WEATHER_FIELDS ? layout(8, root.count) : null;
    const aqLayout = layout(rootLayout ? rootLayout.end : align(bytes.length, 8), AQ_FIELDS);
    const stringPos = aqLayout.end;
    const prefixSize = align(stringPos + 4 + SCALE.length + 1, 8);
    const output = new Uint8Array(prefixSize + bytes.length);
    output.set(bytes, prefixSize);
    const view = new DataView(output.buffer);
    if (rootLayout) {
        output.set(bytes.subarray(4, 8), 4);
        view.setUint32(0, rootLayout.pos, true);
        const newRoot = writeTable(view, rootLayout);
        newRoot.pointer(0, aqLayout.pos);
        for (let slot = 1; slot < root.count; slot++) {
            const product = target(source, root.field(slot));
            if (product) newRoot.pointer(slot, prefixSize + product);
        }
    } else {
        // Future roots may contain scalars as well as offsets. Keep the root and
        // all its targets in place, redirecting only the known AQ field.
        output.set(bytes);
        const at = root.field(0);
        view.setUint32(at, aqLayout.pos - at, true);
    }
    const aq = writeTable(view, aqLayout);
    aq.pointer(0, prefixSize + metadata);
    aq.byte(1, result.categoryIndex);
    aq.short(2, result.index);
    aq.byte(3, Number(result.isSignificant));
    aq.pointer(4, prefixSize + vector);
    // Previous-day comparison uses the original index and has no EAQI observation.
    aq.byte(6, Number(primary));
    aq.pointer(7, stringPos);
    view.setUint32(stringPos, SCALE.length, true);
    for (let i = 0; i < SCALE.length; i++) output[stringPos + 4 + i] = SCALE.charCodeAt(i);
    return output;
}

function rewrite(response) {
    try {
        const type = Object.entries(response.headers || {}).find(([key]) => key.toLowerCase() === "content-type")?.[1] || "";
        if (!/application\/vnd\.apple\.flatbuffer\b/i.test(type) || !/\bWK3\.Weather\b/i.test(type)) return {};
        const status = response.statusCode ?? response.status;
        if (status != null && !/^(?:HTTP\/[\d.]+\s+)?200\b/.test(String(status))) return {};
        const raw = response.bodyBytes ?? response.body;
        const bytes = ArrayBuffer.isView(raw) ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) : raw instanceof ArrayBuffer || Array.isArray(raw) ? new Uint8Array(raw) : null;
        if (!bytes || bytes.length < 12) return {};
        const body = convertCurrentAQ(bytes);
        if (!body) return {};
        const headers = {};
        for (const [key, value] of Object.entries(response.headers || {})) {
            if (!/^(content-length|content-encoding|transfer-encoding|etag|last-modified|content-md5|content-digest|digest)$/i.test(key)) headers[key] = value;
        }
        headers["X-iRingo-WeatherKit"] = "WK3-AQ.8";
        // Nextin can expose both fields for the same response. Keep its binary
        // payload in sync with the body so it cannot reuse the original bytes.
        return { headers, body, bodyBytes: body };
    } catch { return {}; }
}

const lastChangeKey = "iRingo.WeatherKit.Nextin.AirQuality.8.lastChange";
if (typeof $response === "undefined" || !$response) {
    let lastChange;
    try { lastChange = $persistentStore.read(lastChangeKey); } catch {}
    $done({ response: {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        body: "Nextin 实时空气质量模块 .8 已加载。\n" + (lastChange ? "最近一次完成欧标换算的时间为 " + lastChange : "尚未记录到欧标换算。打开系统天气并选择一座中国城市后再刷新此页。"),
    } });
} else {
    const result = rewrite($response);
    if (result.bodyBytes) {
        try { $persistentStore.write(new Date().toISOString(), lastChangeKey); } catch {}
    }
    $done(result);
}
