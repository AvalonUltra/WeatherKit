### 🆕 New Features
  * 新增 WK3（v3 接口）全产品 FlatBuffer 处理：当前天气、逐日与逐小时预报、下一小时降水、气象预警、空气质量统一经协议包完整 Schema/Codec 编解码，替换、补齐与原始数据保留语义与 WK2 对齐。 @hhh2210
  * Surge、Loon、Quantumult X、Stash 与 Egern 正式版模块新增 `api.v3.weather` 响应规则，与 v2 拆分匹配。
  * v3 响应新增被动 JSON 处理：仅在响应实际为 `application/json` 时进入 JSON 分支，直接复用既有产品注入函数，不修改请求 Accept；FlatBuffer 路径行为不变。
  * WK3 分钟降水支持 `STOP_START` 条件条目与摘要 condition 枚举向量写入；WK3 预警集合补全 metadata 读写。
  * 各平台模块的 QUIC 拦截规则排除 Apple Relay（`mask-api.icloud.com`）；Quantumult X 不支持复合规则语法，维持原样。

### 🛠️ Bug Fixes
  * 修复二进制（FlatBuffer）响应只写回 `body`、未同步客户端提供的 `bodyBytes` 的问题：Nextin 等在 `$done` 时优先采用 `bodyBytes` 的客户端会用原始字节覆盖修改，WK2/WK3 的全部注入在这些客户端上不生效。
  * 修复 Rewrite 版模块（Surge、Shadowrocket、Loon、Stash、Egern）缺少 `api.v3.weather` 重写规则的问题：iOS / macOS 27.3 起天气 App 改用 `/api/v3/weather/`（WK3）获取天气数据，请求未转发到服务端点，空气质量、天气、下一小时降水与预警的修改全部失效。WK3 处理需服务端点部署 v4 及以上代码。(#106)
  * 修复 WK3（v3 接口）当前、逐日与逐小时天气替换不生效的问题：WK3 Codec 拒收 WK2 形状，三类天气一律回退为 Apple 原始数据。彩云与和风的产出端改为按 `this.version` 生成 WK3 原生形状（`conditionCode` 枚举向量、整数风向、逐小时降水量 `PrecipitationRange`）；和风可能留空的云量、降水概率、露点与月出月落时间在 v3 下不写入，保留 Apple 原值。
  * 修复和风注入的 WK3 产品（含补齐的分钟降水）因 metadata 坐标为字符串被 WK3 Codec 拒收的问题：供应商构造函数将坐标归一化为数值。v3 JSON 中和风 metadata 坐标随之由字符串改为数值（与 Apple 原生 JSON 一致）；WK2 数值字段不变，以坐标拼接的链接与请求参数按数值格式书写（如 `22.540` 写作 `22.54`）。
  * 修复和风实况 `metadata.reportedTime` 读取不存在的 `now.pubTime` 而恒为 0 的问题，改读 `now.obsTime`；WK3 中该字段为可选值，0 会覆盖 Apple 的时间。
  * 修复彩云云量分数未换算为百分比即取整的问题。 @hhh2210
  * 修复和风天气 CO 浓度的重复换算问题：仅在明确标注 mg/m3 时换算为 µg/m3。 @hhhoratioxu
  * 修复空气质量指数边界比较的二进制浮点误判，为取整比较增加 EPSILON 容差。 @hhhoratioxu
  * 修复 Quantumult X 响应状态码未规范化导致的处理异常。

### 🔣 Dependencies
  * 更新 `@nsringo/weatherkit` 至 `2.1.0`：提供完整 WK3 Schema/Codec（经 macOS 27.3 真机布局与成对样本验证），入口为 `Common`/`WK2`/`WK3` 命名空间。 @hhh2210
  * 更新 `@nsnanocat/flatbuffer-root` 至 `1.1.0`：新增 `decodeWithReport` 分类报告与 `inspectTable`，slot 读写或解码失败隔离处理并保留原始数据。
  * 更新 `@nsnanocat/util` 至 `2.7.5`，使 `PersistentStore` 与未设置 `Storage` 时保持一致。
  * `Storage` 选项仅可通过 `$argument` 设置（BoxJs 不再显示），默认值为 `Argument`：配置优先级 database -> PersistentStore (BoxJs) -> $argument；不支持 $argument 的平台不受此选项影响。

### ‼️ Breaking Changes
  * none

### 🔄 Other Changes
  * AvalonUltra fork：新增 Nextin 版 Surge 模块 `iRingo.WeatherKit.Nextin.sgmodule`（`template/nextin.handlebars`，`npm run build:args:nextin` 生成），参数与正式版一致，脚本从 AvalonUltra/WeatherKit 的 Release 下载；QUIC 规则改为 Nextin 能正确转换的 `AND,((DOMAIN,weatherkit.apple.com),(PROTOCOL,QUIC)),REJECT-DROP`（Nextin 会丢掉嵌套 OR/NOT，把上游规则误转为拦截 `mask-api.icloud.com`）。
  * WeatherKit 处理器按协议版本拆分为 `WeatherKit2`/`WeatherKit3`，UUID 字节与字符串转换下沉共享模块，仅版本差异字段按 `version` 分流处理。
  * WK3 解码失败边界细化：已请求但解析失败的产品保留 Apple 原始包，物理缺失才允许补齐；带未知字段的产品整段不透明保留。
  * WK3 回归改用运行时合成 FlatBuffer 夹具（AQ 合成编码器源自 @patrickyanxxxxx），真机成对样本移至闭源协议仓。
  * 移除天气地图拦截规则；CI 拆分脚本与模块任务，共享依赖准备。
