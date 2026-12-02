import { fileURLToPath } from "node:url";
import terser from "@rollup/plugin-terser";

const airQualityPath = fileURLToPath(new URL("./src/class/AirQuality.mjs", import.meta.url));
const keyName = key => (key.type === "PrivateIdentifier" ? "#" : "") + key.name;

// Keep the ordinary AirQuality class as the source of truth. Only its EAQI
// operations and tables are needed in the constrained Nextin script runtime.
function onlyEAQI() {
    return {
        name: "nextin-current-air-quality",
        transform(source, id) {
            if (id !== airQualityPath) return null;
            const ast = this.parse(source);
            const klass = ast.body.find(node => node.type === "ExportDefaultDeclaration").declaration;
            const members = new Map(klass.body.body.map(member => [keyName(member.key), member]));
            const code = node => source.slice(node.start, node.end);
            const config = members.get("Config").value;
            const property = (object, key) => {
                const prop = object.properties.find(p => (p.key.name ?? p.key.value) === key);
                if (!prop) this.error("Missing air-quality configuration " + key);
                return prop.value;
            };
            const needed = new Set(["EuropeanIndex", "ScaleMatches"]);
            function collect(node) {
                if (!node || typeof node !== "object") return;
                if (node.type === "MemberExpression" && node.object.name === "AirQuality" && !node.computed) {
                    const name = keyName(node.property);
                    if (name !== "Config") needed.add(name);
                }
                for (const child of Object.values(node)) collect(child);
            }
            for (const name of needed) {
                if (!members.has(name)) this.error("Missing air-quality operation " + name);
                collect(members.get(name).value);
            }
            return [
                'import SimplePrecisionMath from "./SimplePrecisionMath.mjs";',
                "const Console = {info(){}, debug(){}, warn(){}, error(){}};",
                "export default class AirQuality {",
                ...Array.from(needed, name => code(members.get(name))),
                "static Config = {",
                "Units: " + code(property(config, "Units")) + ",",
                "STP_ConversionFactors: {US: " + code(property(property(config, "STP_ConversionFactors"), "US")) + "},",
                "Scales: {EU_EAQI: " + code(property(property(config, "Scales"), "EU_EAQI")) + "}",
                "};}",
            ].join("\n");
        },
    };
}

export default {
    input: "./nextin/air-quality.mjs",
    output: { file: "dist/air-quality.nextin.js", format: "iife", banner: "/* iRingo WeatherKit | Apache-2.0 */" },
    plugins: [onlyEAQI(), terser({ compress: { passes: 2 } })],
};
