import { Console } from "@nsnanocat/util";

export default class Weather {
    static Name = "Weather";
    static Version = "0.3.0";
    static Author = "Virgil Clyne & 001";

    /**
     * 将 DSWRF（W/m²）估算为 UV Index（整数）
     * @param {number} dswrf - 向下短波辐射通量
     * @param {number} k - UV 占比系数，可选，默认 0.04
     * @returns {number} UV Index（四舍五入为整数）
     */
    static ConvertDSWRF(dswrf, k = 0.04) {
        Console.info("☑️ ConvertDSWRF");
        const uvIndex = Math.round((Math.max(dswrf, 0) * k) / 0.025); // 估算 UV Index
        //Console.debug(`UV Index: ${uvIndex}`);
        Console.info("✅ ConvertDSWRF");
        // 限制结果在 0~11，并四舍五入为整数
        return Math.min(uvIndex, 11);
    }

    /**
     * 将新的气象数组合并到原始气象数组
     * @param {array} to - 原始气象数组
     * @param {array} from - 新的气象数组
     * @returns {array} 原始气象数组
     */
    static mergeForecast(to = [], from = []) {
        let i = 0,
            j = 0;
        while (i < to.length) {
            const forecastStart = to[i].forecastStart;
            const newForecastStart = j < from.length ? from[j].forecastStart : Number.POSITIVE_INFINITY;

            if (forecastStart === newForecastStart) {
                //Console.debug(`${i}: ${newForecastStart} -> ${forecastStart}`);
                // 原地把 from[j] 的字段合入 to[i]（A 冲突字段保留 or 被覆盖，看你需要）
                if (Object.hasOwn(from[j], "daytimeForecast")) from[j].daytimeForecast = { ...to[i].daytimeForecast, ...from[j].daytimeForecast };
                if (Object.hasOwn(from[j], "overnightForecast")) from[j].overnightForecast = { ...to[i].overnightForecast, ...from[j].overnightForecast };
                if (Object.hasOwn(from[j], "restOfDayForecast")) from[j].restOfDayForecast = { ...to[i].restOfDayForecast, ...from[j].restOfDayForecast };
                Object.assign(to[i], from[j]); // 或者：Object.assign(to[i], {/* 自定义映射 */})
                i++;
                j++;
            } else if (newForecastStart < forecastStart) {
                //Console.debug(`${j}: ${newForecastStart} -> X`);
                j++; // 让 from 追上 to
            } else {
                //Console.debug(`${i}: X -> ${forecastStart}`);
                i++; // to 无匹配，保留 to[i]
            }
        }
        return to; // 可选：返回同一个引用
    }

    static ConvertWeatherCode(skycon) {
        switch (skycon) {
            // 晴天
            case "晴":
            case "CLEAR_DAY":
            case "CLEAR_NIGHT":
                return "CLEAR";

            // 多云相关
            case "多云":
            case "PARTLY_CLOUDY_DAY":
            case "PARTLY_CLOUDY_NIGHT":
                return "PARTLY_CLOUDY";
            case "少云":
                return "MOSTLY_CLEAR";
            case "晴间多云":
                return "PARTLY_CLOUDY";
            case "阴":
            case "CLOUDY":
                return "CLOUDY";

            // 风相关
            case "WIND":
                return "WINDY";

            // 雾霾相关
            case "薄雾":
            case "雾":
            case "浓雾":
            case "强浓雾":
            case "大雾":
            case "特强浓雾":
            case "FOG":
                return "FOGGY";
            case "霾":
            case "中度霾":
            case "重度霾":
            case "严重霾":
            case "LIGHT_HAZE":
            case "MODERATE_HAZE":
            case "HEAVY_HAZE":
                return "HAZE";

            // 沙尘相关(Apple 缺失 DUST/SAND 定义，暂用 HAZE 代替)
            case "扬沙":
            case "浮尘":
            case "沙尘暴":
            case "强沙尘暴":
            case "DUST":
            case "SAND":
                return "HAZE";

            // 降雨相关
            case "小雨":
            case "毛毛雨/细雨":
            case "LIGHT_RAIN":
                return "DRIZZLE";
            case "雨":
            case "阵雨":
            case "中雨":
            case "小到中雨":
            case "MODERATE_RAIN":
                return "RAIN";
            case "大雨":
            case "中到大雨":
                return "HEAVY_RAIN";
            case "暴雨":
            case "大暴雨":
            case "强降雨":
            case "特大暴雨":
            case "大到暴雨":
            case "暴雨到大暴雨":
            case "大暴雨到特大暴雨":
            case "极端降雨":
            case "HEAVY_RAIN":
                return "HEAVY_RAIN";
            case "雷阵雨":
            case "强雷阵雨":
            case "STORM_RAIN":
            case "雷阵雨伴有冰雹":
                return "THUNDERSTORMS";

            // 降雪相关
            case "小雪":
            case "LIGHT_SNOW":
                return "FLURRIES";
            case "雪":
            case "阵雪":
            case "中雪":
            case "小到中雪":
            case "MODERATE_SNOW":
                return "SNOW";
            case "大雪":
            case "中到大雪":
            case "HEAVY_SNOW":
                return "HEAVY_SNOW";
            case "暴雪":
            case "大到暴雪":
            case "STORM_SNOW":
                return "BLIZZARD";

            // 雨雪混合
            case "雨夹雪":
            case "雨雪天气":
            case "阵雨夹雪":
            case "冻雨":
                return "FREEZING_DRIZZLE";

            // 温度相关
            case "热":
            case "冷":

            // 未知
            case "未知":
            default:
                Console.debug(`skycon: ${skycon}`);
                return null;
        }
    }

    /**
     * 生成 conditionCode 字段；形态按目标协议版本分流：v2 标量枚举名，v3 枚举向量（与 Apple 原始数据一致的单元素数组）。
     * Build the conditionCode field; the shape switches by target protocol version: a scalar enum name for v2, an enum vector (a one-element array, as Apple sends it) for v3.
     * @param {string} skycon - 供应商天气状况 / Provider weather condition.
     * @param {"v2"|"v3"} [version="v2"] - 目标协议版本 / Target protocol version.
     * @returns {{conditionCode?: string | string[]}} 未知状况返回空对象 / An empty object for unknown conditions.
     */
    static ConvertWeatherCodeField(skycon, version = "v2") {
        const conditionCode = Weather.ConvertWeatherCode(skycon);
        // 未知 provider 值必须省略；写入 null 会覆盖 Apple 原值并被 FlatBuffer 编成 CLEAR。
        if (conditionCode == null) return {};
        switch (version) {
            case "v3":
                return { conditionCode: [conditionCode] };
            case "v2":
            default:
                return { conditionCode };
        }
    }

    // 以下 *Field 助手返回可展开的字段片段：v3 下缺值时返回空对象、不写入键，合并（对象展开 / Object.assign）时保留 Apple 原值；
    // 写入 undefined 会覆盖 Apple 原值并被编码为 schema 默认值 0。v2 始终写入原值，保持 WK2 输出不变。
    // The *Field helpers below return spreadable field fragments: in v3 a missing value yields an empty object and no key, so the merge
    // (object spread / Object.assign) keeps Apple's value, whereas writing undefined would erase it and encode the schema default 0.
    // v2 always writes the raw value so the WK2 output stays unchanged.

    /**
     * 生成降水量（毫米）字段；形态按目标协议版本分流：v2 标量，v3 PrecipitationRange（单值时期望、最小、最大相同，与 Apple 原始数据一致）。
     * Build the precipitationAmount field (mm); the shape switches by target protocol version: a scalar for v2, a PrecipitationRange for v3 (expected, minimum and maximum are equal for a single value, as Apple sends it).
     * @param {number} amount - 降水量 / Precipitation amount.
     * @param {"v2"|"v3"} [version="v2"] - 目标协议版本 / Target protocol version.
     * @returns {{precipitationAmount?: number | {expected: number, minimum: number, maximum: number}}} v3 下非有限值返回空对象 / An empty object for non-finite values in v3.
     */
    static ConvertPrecipitationAmountField(amount, version = "v2") {
        switch (version) {
            case "v3":
                return Number.isFinite(amount) ? { precipitationAmount: { expected: amount, minimum: amount, maximum: amount } } : {};
            case "v2":
            default:
                return { precipitationAmount: amount };
        }
    }

    /**
     * 生成风向（度）字段；形态按目标协议版本分流：v2 原样，v3 为 ushort 整数（四舍五入）。
     * Build the windDirection field (degrees); the shape switches by target protocol version: unchanged for v2, a rounded ushort integer for v3.
     * @param {number} direction - 风向 / Wind direction.
     * @param {"v2"|"v3"} [version="v2"] - 目标协议版本 / Target protocol version.
     * @returns {{windDirection?: number}} v3 下非有限值返回空对象 / An empty object for non-finite values in v3.
     */
    static ConvertWindDirectionField(direction, version = "v2") {
        switch (version) {
            case "v3":
                return Number.isFinite(direction) ? { windDirection: Math.round(direction) } : {};
            case "v2":
            default:
                return { windDirection: direction };
        }
    }

    /**
     * 生成供应商可能留空的数值字段；形态按目标协议版本分流：v2 原样（NaN 由 FlatBuffer 写入），v3 缺值时不写入（WK3 Codec 拒绝 NaN，会让整个产品回退）。
     * Build a numeric field the provider may leave empty; the shape switches by target protocol version: unchanged for v2 (NaN is written by FlatBuffers), left out for v3 when missing (the WK3 codec rejects NaN, which would drop the whole product).
     * @param {string} name - 字段名 / Field name.
     * @param {number} value - 数值 / Value.
     * @param {"v2"|"v3"} [version="v2"] - 目标协议版本 / Target protocol version.
     * @returns {Record<string, number>} v3 下非有限值返回空对象 / An empty object for non-finite values in v3.
     */
    static ConvertOptionalNumberField(name, value, version = "v2") {
        switch (version) {
            case "v3":
                return Number.isFinite(value) ? { [name]: value } : {};
            case "v2":
            default:
                return { [name]: value };
        }
    }

    static ConvertMoonPhase(moonPhase) {
        switch (moonPhase) {
            case "新月":
                return "NEW";
            case "蛾眉月":
                return "WAXING_CRESCENT";
            case "上弦月":
                return "FIRST_QUARTER";
            case "盈凸月":
                return "WAXING_GIBBOUS";
            case "满月":
                return "FULL";
            case "亏凸月":
                return "WANING_GIBBOUS";
            case "下弦月":
                return "THIRD_QUARTER";
            case "残月":
                return "WANING_CRESCENT";
            default:
                Console.debug(`moonPhase: ${moonPhase}`);
                return null;
        }
    }
}
