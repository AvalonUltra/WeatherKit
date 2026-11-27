import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { WK3 } from "@nsringo/weatherkit";
import { Builder, ByteBuffer } from "flatbuffers";

// 供应商产出端按目标协议版本生成形状：v3 交给 WK3 Codec 的数据必须是 WK3 原生形状（conditionCode 枚举向量、
// ushort 风向、PrecipitationRange 降水量），v2 与 v3 JSON 分支保持原有标量形状。这里直接驱动真实的供应商类，只桩 HTTP 层。
// Providers emit the shape of the target protocol version: data handed to the WK3 codec must be WK3-native (conditionCode enum
// vectors, ushort wind direction, PrecipitationRange amounts) while v2 and the v3 JSON branch keep the scalar shapes. These tests
// drive the real provider classes; only the HTTP layer is stubbed. All values are fictional.
globalThis.$environment = { "surge-version": "test" };
globalThis.$persistentStore = { read: () => null, write: () => true };
globalThis.$argument = { LogLevel: "OFF", Storage: "Argument" };

const location = [22.54, 114.06];
const serverTime = 1795744800;
const days = ["2026-11-27T00:00+08:00", "2026-11-28T00:00+08:00"];
const hours = ["2026-11-27T09:00+08:00", "2026-11-27T10:00+08:00"];
const pair = (first, second) => [first, second];
const caiyunRealtime = {
    location,
    server_time: serverTime,
    status: "ok",
    result: {
        server_time: serverTime,
        realtime: {
            status: "ok",
            apparent_temperature: 17.25,
            cloudrate: 0.43,
            humidity: 0.71,
            precipitation: { local: { intensity: 0 } },
            pressure: 101325.4,
            skycon: "PARTLY_CLOUDY_DAY",
            temperature: 18.5,
            visibility: 12.5,
            wind: { direction: 71.78, speed: 9.6 },
        },
    },
};
const caiyunHourly = {
    location,
    server_time: serverTime,
    status: "ok",
    result: {
        server_time: serverTime,
        hourly: {
            status: "ok",
            apparent_temperature: pair({ value: 15.8 }, { value: 16.2 }),
            cloudrate: pair({ value: 0.9 }, { value: 0.8 }),
            humidity: pair({ value: 0.88 }, { value: 0.86 }),
            precipitation: pair({ value: 0.0893, probability: 60 }, { value: 0, probability: 10 }),
            pressure: pair({ value: 101200 }, { value: 101250 }),
            skycon: pair({ datetime: hours[0], value: "LIGHT_RAIN" }, { datetime: hours[1], value: "CLOUDY" }),
            temperature: pair({ value: 16.4 }, { value: 16.9 }),
            visibility: pair({ value: 8.2 }, { value: 9.4 }),
            wind: pair({ direction: 354.07, speed: 7.2 }, { direction: 23.13, speed: 6.4 }),
        },
    },
};
const caiyunWind = (direction, speed) => ({ avg: { direction, speed }, max: { direction, speed: speed * 2 } });
const caiyunDaily = {
    location,
    server_time: serverTime,
    status: "ok",
    result: {
        daily: {
            status: "ok",
            cloudrate: pair({ avg: 0.6 }, { avg: 0.95 }),
            humidity: pair({ max: 0.9, min: 0.6 }, { max: 0.95, min: 0.7 }),
            precipitation: pair({ probability: 40 }, { probability: 80 }),
            precipitation_08h_20h: pair({ probability: 30 }, { probability: 70 }),
            precipitation_20h_32h: pair({ probability: 20 }, { probability: 60 }),
            skycon: pair({ date: days[0], value: "CLOUDY" }, { date: days[1], value: "MODERATE_RAIN" }),
            skycon_08h_20h: pair({ date: days[0], value: "PARTLY_CLOUDY_DAY" }, { date: days[1], value: "LIGHT_RAIN" }),
            skycon_20h_32h: pair({ date: days[0], value: "CLOUDY" }, { date: days[1], value: "MODERATE_RAIN" }),
            temperature: pair({ max: 21.3, min: 14.2 }, { max: 18.1, min: 13.6 }),
            temperature_08h_20h: pair({ max: 21.3, min: 16.4 }, { max: 18.1, min: 15.2 }),
            temperature_20h_32h: pair({ max: 17.2, min: 14.2 }, { max: 15.4, min: 13.6 }),
            visibility: pair({ max: 20, min: 8 }, { max: 12, min: 4 }),
            wind: pair(caiyunWind(45.5, 8), caiyunWind(120.4, 10)),
            wind_08h_20h: pair(caiyunWind(23.13, 7), caiyunWind(135.6, 9)),
            wind_20h_32h: pair(caiyunWind(359.6, 5), caiyunWind(90.49, 6)),
        },
    },
};
const qWeatherNow = {
    code: "200",
    fxLink: "https://www.qweather.com/",
    updateTime: "2026-11-27T08:10+08:00",
    now: { cloud: "43", dew: "13", feelsLike: "17", humidity: "71", obsTime: "2026-11-27T08:00+08:00", precip: "0.0", pressure: "1013", temp: "18", text: "多云", vis: "12", wind360: "72", windSpeed: "10" },
};
const qWeatherHourly = {
    code: "200",
    fxLink: "https://www.qweather.com/",
    updateTime: "2026-11-27T08:00+08:00",
    hourly: [
        { cloud: "90", dew: "14", fxTime: hours[0], humidity: "88", pop: "60", precip: "0.09", pressure: "1012", temp: "16", text: "小雨", wind360: "354", windSpeed: "7" },
        { cloud: "80", dew: "14", fxTime: hours[1], humidity: "86", pop: "10", precip: "0.0", pressure: "1012", temp: "17", text: "阴", wind360: "23", windSpeed: "6" },
    ],
};
const qWeatherDaily = {
    code: "200",
    fxLink: "https://www.qweather.com/",
    updateTime: qWeatherHourly.updateTime,
    daily: [
        { fxDate: "2026-11-27", moonPhase: "亏凸月", moonrise: "20:10", moonset: "10:20", sunrise: "06:50", sunset: "17:40", tempMax: "21", tempMin: "14", textDay: "多云", textNight: "阴", uvIndex: "4", wind360Day: "23", wind360Night: "360", windSpeedDay: "7", windSpeedNight: "5" },
        { fxDate: "2026-11-28", moonPhase: "亏凸月", moonrise: "21:05", moonset: "11:00", sunrise: "06:51", sunset: "17:40", tempMax: "18", tempMin: "13", textDay: "小雨", textNight: "中雨", uvIndex: "2", wind360Day: "135", wind360Night: "90", windSpeedDay: "9", windSpeedNight: "6" },
    ],
};
const qWeatherMinutely = {
    code: "200",
    fxLink: "https://www.qweather.com/",
    summary: "未来一小时有小雨",
    updateTime: "2026-11-27T08:00+08:00",
    minutely: Array.from({ length: 24 }, (_, index) => ({ fxTime: new Date(Date.parse("2026-11-27T08:00+08:00") + index * 300000).toISOString(), precip: index < 6 ? "0.10" : "0.00", type: "rain" })),
};
// 和风文档注明可能留空的字段 / Fields QWeather documents as possibly empty.
const qWeatherBlank = {
    qWeatherNow: { ...qWeatherNow, now: { ...qWeatherNow.now, cloud: "", dew: "" } },
    qWeatherHourly: { ...qWeatherHourly, hourly: qWeatherHourly.hourly.map(hour => ({ ...hour, cloud: "", pop: "", dew: "" })) },
    qWeatherDaily: { ...qWeatherDaily, daily: qWeatherDaily.daily.map(day => ({ ...day, moonrise: "", moonset: "" })) },
};

// 可被单个测试临时替换的和风响应 / QWeather responses a test may swap temporarily.
const responses = { qWeatherNow, qWeatherHourly, qWeatherDaily };
const useBlankQWeather = t => {
    Object.assign(responses, qWeatherBlank);
    t.after(() => Object.assign(responses, { qWeatherNow, qWeatherHourly, qWeatherDaily }));
};

globalThis.$httpClient = {
    get(request, callback) {
        const url = new URL(request.url);
        let body;
        if (url.hostname === "api.caiyunapp.com") {
            if (url.pathname.endsWith("/realtime")) body = caiyunRealtime;
            else if (url.pathname.endsWith("/hourly")) body = caiyunHourly;
            else if (url.pathname.endsWith("/daily")) body = caiyunDaily;
        } else if (url.pathname === "/v7/weather/now") body = responses.qWeatherNow;
        else if (/^\/v7\/weather\/\d+h$/.test(url.pathname)) body = responses.qWeatherHourly;
        else if (/^\/v7\/weather\/\d+d$/.test(url.pathname)) body = responses.qWeatherDaily;
        else if (url.pathname === "/v7/minutely/5m") body = qWeatherMinutely;
        if (!body) return callback(`unexpected request: ${request.url}`, null, null);
        callback(null, { headers: { "Content-Type": "application/json" }, status: 200 }, JSON.stringify(body));
    },
};

const [{ default: ColorfulClouds }, { default: QWeather }, { default: Weather }, { Response }, { Response: ResponseDev }, { Console }] = await Promise.all([
    import("../src/class/ColorfulClouds.mjs"),
    import("../src/class/QWeather.mjs"),
    import("../src/class/Weather.mjs"),
    import("../src/process/Response.mjs"),
    import("../src/process/Response.dev.mjs"),
    import("@nsnanocat/util"),
]);
Console.logLevel = "OFF";

const parameters = version => ({ country: "CN", language: "zh-Hans", latitude: location[0], longitude: location[1], version });
const timestamp = value => (new Date(value).getTime() / 1000) | 0;
const dayParts = (product, part) => (product?.days ?? []).map(day => day[part]);
const conditionCodes = product => [product?.conditionCode, ...(product?.days ?? []).flatMap(day => [day.conditionCode, day.daytimeForecast?.conditionCode, day.overnightForecast?.conditionCode]), ...(product?.hours ?? []).map(hour => hour.conditionCode)].filter(code => code !== undefined);
const windDirections = product => [product?.windDirection, ...(product?.days ?? []).flatMap(day => [day.daytimeForecast?.windDirection, day.overnightForecast?.windDirection]), ...(product?.hours ?? []).map(hour => hour.windDirection)].filter(direction => direction !== undefined);

/**
 * 用 WK3 Codec 编码单个天气产品并解码回 JSON；形状不合法时 Codec 会抛错。
 * Encode one weather product with the WK3 codec and decode it back; the codec throws on invalid shapes.
 */
function roundTripWK3(slot, product) {
    const builder = new Builder(4096);
    const type = WK3.Schema.tables.Weather.find(field => field.name === slot).type;
    const offset = WK3.Codec.encode(type, builder, product);
    WK3.Weather.startWeather(builder);
    WK3.Weather[`add${slot[0].toUpperCase()}${slot.slice(1)}`](builder, offset);
    builder.finish(WK3.Weather.endWeather(builder));
    return WK3.Codec.decode("Weather", WK3.Weather.getRootAsWeather(new ByteBuffer(builder.asUint8Array())))[slot];
}

async function produce(Provider, version) {
    if (Provider === ColorfulClouds) {
        const provider = new ColorfulClouds(parameters(version), "token");
        return { currentWeather: await provider.CurrentWeather(), forecastDaily: await provider.Daily(2), forecastHourly: await provider.ForecastHourly(2) };
    }
    const provider = new QWeather(parameters(version), "token");
    return { currentWeather: await provider.WeatherNow(), forecastDaily: await provider.Daily(2), forecastHourly: await provider.Hourly(2) };
}

test("Weather field helpers keep v2 values and emit WK3-native fragments for v3", () => {
    assert.deepEqual(Weather.ConvertWeatherCodeField("CLEAR_DAY"), { conditionCode: "CLEAR" });
    assert.deepEqual(Weather.ConvertWeatherCodeField("CLEAR_DAY", "v3"), { conditionCode: ["CLEAR"] });
    assert.deepEqual(Weather.ConvertWeatherCodeField("未知", "v3"), {});
    assert.deepEqual(Weather.ConvertPrecipitationAmountField(0.0893), { precipitationAmount: 0.0893 });
    assert.deepEqual(Weather.ConvertPrecipitationAmountField(Number.NaN, "v2"), { precipitationAmount: Number.NaN });
    assert.deepEqual(Weather.ConvertPrecipitationAmountField(0.0893, "v3"), { precipitationAmount: { expected: 0.0893, minimum: 0.0893, maximum: 0.0893 } });
    assert.deepEqual(Weather.ConvertPrecipitationAmountField(Number.NaN, "v3"), {});
    assert.deepEqual(Weather.ConvertWindDirectionField(71.78), { windDirection: 71.78 });
    assert.deepEqual(Weather.ConvertWindDirectionField(undefined, "v2"), { windDirection: undefined });
    assert.deepEqual(Weather.ConvertWindDirectionField(71.78, "v3"), { windDirection: 72 });
    assert.deepEqual(Weather.ConvertWindDirectionField(Number.NaN, "v3"), {});
    assert.deepEqual(Weather.ConvertOptionalNumberField("cloudCover", Number.NaN), { cloudCover: Number.NaN });
    assert.deepEqual(Weather.ConvertOptionalNumberField("cloudCover", 43, "v3"), { cloudCover: 43 });
    assert.deepEqual(Weather.ConvertOptionalNumberField("cloudCover", Number.NaN, "v3"), {});
});

test("QWeather fields documented as possibly empty are left out for v3 and unchanged for v2", async t => {
    useBlankQWeather(t);
    const v3 = await produce(QWeather, "v3");
    for (const slot of Object.keys(v3)) assert.ok(roundTripWK3(slot, v3[slot]), slot);
    for (const field of ["cloudCover", "temperatureDewPoint"]) assert.ok(!Object.hasOwn(v3.currentWeather, field), field);
    for (const hour of v3.forecastHourly.hours) for (const field of ["cloudCover", "precipitationChance", "temperatureDewPoint"]) assert.ok(!Object.hasOwn(hour, field), field);
    for (const day of v3.forecastDaily.days) for (const field of ["moonrise", "moonset"]) assert.ok(!Object.hasOwn(day, field), field);
    assert.ok(v3.forecastDaily.days.every(day => day.sunrise > 0 && day.sunset > 0));

    const v2 = await produce(QWeather, "v2");
    assert.ok(Number.isNaN(v2.currentWeather.cloudCover));
    assert.ok(v2.forecastHourly.hours.every(hour => Number.isNaN(hour.precipitationChance)));
    assert.ok(v2.forecastDaily.days.every(day => day.moonrise === 0 && day.moonset === 0));
});

test("QWeather current weather reports the observation time", async () => {
    for (const version of ["v2", "v3"]) {
        const { currentWeather } = await produce(QWeather, version);
        assert.equal(currentWeather.metadata.reportedTime, timestamp(qWeatherNow.now.obsTime), version);
    }
});

for (const Provider of [ColorfulClouds, QWeather]) {
    test(`${Provider.name} v3 weather products are WK3-native and survive a WK3 codec round trip`, async () => {
        const products = await produce(Provider, "v3");
        for (const [slot, product] of Object.entries(products)) {
            assert.ok(product?.metadata, `${slot} produced`);
            assert.equal(typeof product.metadata.latitude, "number", `${slot} metadata.latitude`);
            for (const code of conditionCodes(product)) assert.ok(Array.isArray(code) && code.length === 1, `${slot} conditionCode ${JSON.stringify(code)}`);
            for (const direction of windDirections(product)) assert.ok(Number.isInteger(direction), `${slot} windDirection ${direction}`);
            const decoded = roundTripWK3(slot, product);
            assert.deepEqual(conditionCodes(decoded), conditionCodes(product), slot);
            assert.deepEqual(windDirections(decoded), windDirections(product), slot);
        }
        for (const hour of products.forecastHourly.hours) {
            assert.deepEqual(Object.keys(hour.precipitationAmount).sort(), ["expected", "maximum", "minimum"]);
            assert.equal(hour.precipitationAmount.minimum, hour.precipitationAmount.expected);
            assert.equal(hour.precipitationAmount.maximum, hour.precipitationAmount.expected);
        }
    });

    test(`${Provider.name} v2 weather products keep the WK2 scalar shapes`, async () => {
        const products = await produce(Provider, "v2");
        for (const [slot, product] of Object.entries(products)) {
            assert.ok(conditionCodes(product).length > 0, slot);
            for (const code of conditionCodes(product)) assert.equal(typeof code, "string", `${slot} conditionCode ${JSON.stringify(code)}`);
        }
        const expected = Provider === ColorfulClouds ? { current: [71.78], hourly: [354.07, 23.13], daily: [23.13, 359.6, 135.6, 90.49], amounts: [0.0893, 0] } : { current: [72], hourly: [354, 23], daily: [23, 360, 135, 90], amounts: [0.09, 0] };
        assert.deepEqual(windDirections(products.currentWeather), expected.current);
        assert.deepEqual(windDirections(products.forecastHourly), expected.hourly);
        assert.deepEqual(windDirections(products.forecastDaily), expected.daily);
        assert.deepEqual(
            products.forecastHourly.hours.map(hour => hour.precipitationAmount),
            expected.amounts,
        );
    });
}

const wk3Request = provider => ({
    method: "GET",
    url: `https://weatherkit.apple.com/api/v3/weather/zh-Hans-CN/${location[0]}/${location[1]}?country=CN&dataSets=currentWeather,forecastDaily,forecastHourly`,
    headers: { Accept: "application/vnd.apple.flatbuffer;messageType=WK3.Weather", "User-Agent": `WeatherKit_Weather_iOS_Version 27.3 ${provider}` },
});
const appleMetadata = { providerName: "Apple synthetic", sourceType: "MODELED", temporarilyUnavailable: false, latitude: location[0], longitude: location[1] };
const appleExtras = { current: { cloudCover: 77, temperatureDewPoint: 3.5 }, hour: { cloudCover: 66, precipitationChance: 33, temperatureDewPoint: 2.5 }, day: { moonrise: 1795740000, moonset: 1795780000 } };

/**
 * 合成的 Apple WK3 数据（JSON 形态）：日、小时的 forecastStart 与供应商夹具对齐，便于合并。
 * Synthetic Apple WK3 data (JSON form) whose day/hour forecastStart values line up with the provider fixtures.
 */
function appleProducts(dayStarts, { vectors = true } = {}) {
    const code = value => (vectors ? [value] : value);
    const amount = value => (vectors ? { expected: value, minimum: value, maximum: value } : value);
    const part = { conditionCode: code("SNOW"), windDirection: 180 };
    return {
        currentWeather: { metadata: appleMetadata, temperature: 5, conditionCode: code("SNOW"), windDirection: 180, ...appleExtras.current },
        forecastDaily: { metadata: appleMetadata, days: dayStarts.map(forecastStart => ({ forecastStart, temperatureMax: 6, conditionCode: code("SNOW"), daytimeForecast: part, overnightForecast: part, ...appleExtras.day })) },
        forecastHourly: { metadata: appleMetadata, hours: hours.map(hour => ({ forecastStart: timestamp(hour), temperature: 4, conditionCode: code("SNOW"), windDirection: 180, precipitationAmount: amount(0), ...appleExtras.hour })) },
    };
}

function appleFlatBuffer(dayStarts) {
    const builder = new Builder(4096);
    const products = appleProducts(dayStarts);
    const currentWeather = WK3.Codec.encode("CurrentWeatherData", builder, products.currentWeather);
    const forecastDaily = WK3.Codec.encode("DailyForecastData", builder, products.forecastDaily);
    const forecastHourly = WK3.Codec.encode("HourlyForecastData", builder, products.forecastHourly);
    WK3.Weather.startWeather(builder);
    WK3.Weather.addCurrentWeather(builder, currentWeather);
    WK3.Weather.addForecastDaily(builder, forecastDaily);
    WK3.Weather.addForecastHourly(builder, forecastHourly);
    builder.finish(WK3.Weather.endWeather(builder));
    return builder.asUint8Array().slice();
}

// 和风逐日 forecastStart 按 updateTime 的本地时区偏移计算，与运行环境时区有关；这里用同一公式对齐。
// QWeather daily forecastStart depends on the runtime time zone offset of updateTime; align with the same formula.
const qWeatherDayStart = fxDate => ((Date.parse(fxDate) / 1000) | 0) + new Date(qWeatherDaily.updateTime).getTimezoneOffset() * 60;
const providerCases = [
    {
        name: "ColorfulClouds",
        providerName: "彩云天气",
        dayStarts: days.map(timestamp),
        expected: {
            current: { conditionCode: ["PARTLY_CLOUDY"], windDirection: 72 },
            dayConditionCodes: [["CLOUDY"], ["RAIN"]],
            daytime: { conditionCodes: [["PARTLY_CLOUDY"], ["DRIZZLE"]], windDirections: [23, 136] },
            overnight: { conditionCodes: [["CLOUDY"], ["RAIN"]], windDirections: [360, 90] },
            hours: { conditionCodes: [["DRIZZLE"], ["CLOUDY"]], windDirections: [354, 23], amounts: [Math.fround(0.0893), 0] },
            json: { currentWindDirection: 71.78, hourlyWindDirections: [354.07, 23.13], amounts: [0.0893, 0] },
        },
    },
    {
        name: "QWeather",
        providerName: "和风天气",
        dayStarts: qWeatherDaily.daily.map(day => qWeatherDayStart(day.fxDate)),
        expected: {
            current: { conditionCode: ["PARTLY_CLOUDY"], windDirection: 72 },
            // 和风逐日不提供日级状况（由白天数据代替显示），日级 conditionCode 保留 Apple 原值，与 WK2 一致。
            // QWeather daily has no day-level condition, so the day-level conditionCode keeps Apple's value, as on WK2.
            dayConditionCodes: [["SNOW"], ["SNOW"]],
            daytime: { conditionCodes: [["PARTLY_CLOUDY"], ["DRIZZLE"]], windDirections: [23, 135] },
            overnight: { conditionCodes: [["CLOUDY"], ["RAIN"]], windDirections: [360, 90] },
            hours: { conditionCodes: [["DRIZZLE"], ["CLOUDY"]], windDirections: [354, 23], amounts: [Math.fround(0.09), 0] },
            json: { currentWindDirection: 72, hourlyWindDirections: [354, 23], amounts: [0.09, 0] },
        },
    },
];
const entries = [
    ["Response.mjs", Response],
    ["Response.dev.mjs", ResponseDev],
];
const useProvider = name => {
    globalThis.$argument = { LogLevel: "OFF", Storage: "Argument", DataSets: "currentWeather,forecastDaily,forecastHourly", Weather: { Replace: "CN", Provider: name } };
};
const decodeWK3 = output => WK3.Codec.decode("Weather", WK3.Weather.getRootAsWeather(new ByteBuffer(output)));
const flatBufferResponse = bodyBytes => ({ status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer;messageType=WK3.Weather" }, bodyBytes });

for (const [entry, run] of entries) {
    for (const { name, providerName, dayStarts, expected } of providerCases) {
        test(`${entry} writes real ${name} current, daily and hourly weather into a WK3 FlatBuffer`, async () => {
            useProvider(name);
            const request = wk3Request(name);
            globalThis.$request = request;
            const body = decodeWK3((await run(request, flatBufferResponse(appleFlatBuffer(dayStarts)))).body);
            for (const slot of ["currentWeather", "forecastDaily", "forecastHourly"]) assert.equal(body[slot].metadata.providerName, providerName, slot);
            assert.deepEqual(body.currentWeather.conditionCode, expected.current.conditionCode);
            assert.equal(body.currentWeather.windDirection, expected.current.windDirection);
            assert.deepEqual(
                body.forecastDaily.days.map(day => day.conditionCode),
                expected.dayConditionCodes,
            );
            for (const [part, partExpected] of [
                ["daytimeForecast", expected.daytime],
                ["overnightForecast", expected.overnight],
            ]) {
                assert.deepEqual(
                    dayParts(body.forecastDaily, part).map(value => value.conditionCode),
                    partExpected.conditionCodes,
                    part,
                );
                assert.deepEqual(
                    dayParts(body.forecastDaily, part).map(value => value.windDirection),
                    partExpected.windDirections,
                    part,
                );
            }
            assert.deepEqual(
                body.forecastHourly.hours.map(hour => hour.conditionCode),
                expected.hours.conditionCodes,
            );
            assert.deepEqual(
                body.forecastHourly.hours.map(hour => hour.windDirection),
                expected.hours.windDirections,
            );
            assert.deepEqual(
                body.forecastHourly.hours.map(hour => hour.precipitationAmount),
                expected.hours.amounts.map(value => ({ expected: value, minimum: value, maximum: value })),
            );
        });

        test(`${entry} keeps the WK2 scalar shapes for real ${name} weather in the v3 JSON branch`, async () => {
            useProvider(name);
            const request = wk3Request(name);
            globalThis.$request = request;
            const output = await run(request, { status: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify(appleProducts(dayStarts, { vectors: false })) });
            const body = JSON.parse(output.body);
            for (const slot of ["currentWeather", "forecastDaily", "forecastHourly"]) {
                assert.equal(body[slot].metadata.providerName, providerName, slot);
                assert.equal(typeof body[slot].metadata.latitude, "number", `${slot} metadata.latitude`);
                for (const code of conditionCodes(body[slot])) assert.equal(typeof code, "string", `${slot} conditionCode ${JSON.stringify(code)}`);
            }
            assert.equal(body.currentWeather.windDirection, expected.json.currentWindDirection);
            assert.deepEqual(
                body.forecastHourly.hours.map(hour => hour.windDirection),
                expected.json.hourlyWindDirections,
            );
            assert.deepEqual(
                body.forecastHourly.hours.map(hour => hour.precipitationAmount),
                expected.json.amounts,
            );
        });
    }

    // 构造函数归一化坐标后，和风分钟降水的 metadata 坐标为数值，WK3 Codec 才会接受这个补齐的产品。
    // With coordinates normalized in the constructor, QWeather next-hour metadata carries numbers, so the WK3 codec accepts the filled product.
    test(`${entry} fills a missing WK3 forecastNextHour from QWeather`, async () => {
        globalThis.$argument = { LogLevel: "OFF", Storage: "Argument", DataSets: "forecastNextHour", NextHour: { Provider: "QWeather" } };
        const request = wk3Request("QWeather");
        request.url = request.url.replace("dataSets=currentWeather,forecastDaily,forecastHourly", "dataSets=forecastNextHour");
        globalThis.$request = request;
        const body = decodeWK3((await run(request, flatBufferResponse(appleFlatBuffer(providerCases[1].dayStarts)))).body);
        assert.equal(body.forecastNextHour?.metadata?.providerName, "和风天气");
        assert.equal(body.forecastNextHour.metadata.latitude, Math.fround(location[0]));
        assert.equal(body.forecastNextHour.minutes.length, 85);
    });

    test(`${entry} keeps Apple's values where QWeather leaves documented fields empty in a WK3 FlatBuffer`, async t => {
        useBlankQWeather(t);
        useProvider("QWeather");
        const request = wk3Request("QWeather");
        globalThis.$request = request;
        const body = decodeWK3((await run(request, flatBufferResponse(appleFlatBuffer(providerCases[1].dayStarts)))).body);
        for (const slot of ["currentWeather", "forecastDaily", "forecastHourly"]) assert.equal(body[slot].metadata.providerName, "和风天气", slot);
        assert.equal(body.currentWeather.temperature, 18);
        assert.equal(body.currentWeather.cloudCover, appleExtras.current.cloudCover);
        assert.equal(body.currentWeather.temperatureDewPoint, appleExtras.current.temperatureDewPoint);
        for (const hour of body.forecastHourly.hours) {
            for (const [field, value] of Object.entries(appleExtras.hour)) assert.equal(hour[field], value, field);
            assert.notDeepEqual(hour.conditionCode, ["SNOW"]);
        }
        for (const day of body.forecastDaily.days) {
            for (const [field, value] of Object.entries(appleExtras.day)) assert.equal(day[field], value, field);
            assert.ok(day.sunrise > appleExtras.day.moonrise - 86400 * 2);
        }
    });
}

/**
 * 仿照 Nextin：$response 上的 bodyBytes 是惰性属性，读取后固化为原始字节；$done 时优先采用 bodyBytes。
 * Shaped like Nextin: $response.bodyBytes is a lazy property that freezes to the original bytes once read, and $done prefers bodyBytes.
 */
function lazyBodyBytesResponse(source) {
    const response = { status: 200, headers: { "Content-Type": "application/vnd.apple.flatbuffer;messageType=WK3.Weather" }, body: source };
    Object.defineProperty(response, "bodyBytes", {
        configurable: true,
        enumerable: true,
        get() {
            const value = source.slice();
            Object.defineProperty(this, "bodyBytes", { configurable: true, enumerable: true, writable: true, value });
            return value;
        },
        set(value) {
            Object.defineProperty(this, "bodyBytes", { configurable: true, enumerable: true, writable: true, value });
        },
    });
    return response;
}

for (const [entry, run] of entries) {
    test(`${entry} keeps a client-supplied bodyBytes in sync with the rewritten WK3 body`, async () => {
        useProvider("ColorfulClouds");
        const request = wk3Request("ColorfulClouds");
        globalThis.$request = request;
        const source = appleFlatBuffer(providerCases[0].dayStarts);
        const output = await run(request, lazyBodyBytesResponse(source));
        const preferred = output.bodyBytes ?? output.body;
        assert.notDeepEqual(new Uint8Array(preferred), source);
        assert.deepEqual(new Uint8Array(output.bodyBytes), new Uint8Array(output.body));
        assert.equal(decodeWK3(preferred).currentWeather.metadata.providerName, "彩云天气");
    });
}

beforeEach(() => {
    globalThis.$argument = { LogLevel: "OFF", Storage: "Argument" };
});
