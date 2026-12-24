# 导入和数据字典

> 说的是旧版，它在 2026 年 12 月关闭，不再导入。

独立示例见 [examples](examples/manifest.json)。`npm run atelier -- demo-dry-run examples` 启动临时 PostgreSQL，预演后关闭。`npm run atelier -- example <新目录>` 可重新生成。`synthetic` 命名空间不能经正式 CLI 发布。

## atelier.import/1

UTF-8，换行 LF。每个 JSONL 行一个对象。脚本和 JSONL 都须在 `manifest.json` 的 `files` 数组声明 `path`、`bytes`、小写 hex `sha256`。路径从批次根目录解析，只允许 ASCII 文件名、字母数字、下划线、点、短横线和正斜杠。拒绝父目录与符号链接。重做清单不得改变已发布输入。

| 文件 | 字段与约束 |
| --- | --- |
| manifest.json | `format`、`source_namespace`、`batch`、`approved`、`license`、`files[]`、`baselines[]`。每个基线给 `id, project, path, ticks, timing_metric, environment`。项目 ID 如 `4A-main`。 |
| baselines/*.tas | 每种不同内容一份。使用公开授权的自包含输入，或在同批清单内离线展开。 |
| segments.jsonl | 每段 `baseline_id, segment_id, visit_id, room, start, length, editable, reason?, mapping:"explicit"`，与解析器逐字段比对。观测编号未映射时暂停。 |
| opportunities.jsonl | `external_id, project, title, visit_id, tags[]`。相同问题复用同一个编号；没有首稿不创建公开机会。 |
| candidates.jsonl | `external_id, opportunity_id`（批次内机会编号）、`patch, advantage_types[], advantage, blocker, source` 和可选 `next_step, tested_until, key_points[]`。与 `POST /candidates/preview` 的约束相同。没有按键报 `LEAD_ONLY`。 |
| attempts.jsonl | 可选。`external_id, candidate_id`（批次内变体编号）、`baseline_id, method, outcome, finding, source, scope, not_tried?`。需复核证据的反证和整章改善请走站内流程。 |
| credits.jsonl | 可选。`external_id, candidate_id, credit`，只接收公开署名。原始材料自行脱敏。 |

每种实体按命名空间与来源编号去重。对外部 ID 复用但内容改变的情况返回 `HASH_MISMATCH`。首次基线需单独审批；导入器不会合并、自动采用成绩或把原研究意见换算成本站票。

## 操作顺序

只在掌握数据库管理权、已明确授权的环境中执行。用实际值替换尖括号，账号 ID 取自 `/me`。生产运行前在另一座隔离库验证。命令读取当前进程 `DATABASE_URL`，不读取相邻工程。

```text
npm run atelier -- dry-run <目录> <管理员ID>
npm run atelier -- baseline <目录> <管理员ID> <基线ID> --confirm-rights-rules-usable
npm run atelier -- dry-run <目录> <管理员ID>
npm run atelier -- import <目录> <管理员ID> <命名空间:批次> --private
npm run atelier -- publish <命名空间:批次> <管理员ID> --confirm
npm run atelier -- undo <命名空间:批次> <管理员ID> --confirm
```

1. 首次预演可返回 `MISSING_BASELINE`。`baseline` 只用于该项目**首次公开基线**，是有副作用的独立操作。已有项目改版走网页预演、上线确认和回滚流程；导入清单引用实际公布的基线 ID。
2. 第二次预演核对基线、访问、权限和所有行。正式导入按批次事务执行，合法稿进入私有审核，行失败会在回执列出，进程以 2 退出；事务失败退出 1。保留标准输出回执；修正未成功行和文件摘要后用同一批次重跑。收到 `duplicate` 不新增载荷。正式批次只从审核区放行，撤销批次仅隐藏，不删除后继。
3. `publish` 和 `undo` 是相反的操作，不要无条件连续运行。管理员审批会留下单人操作标记。未经核实的游戏文件、研究轨迹、聊天记录、模型私有推理、个人路径和密钥不得进入清单。

## 脚本边界

- `atelier.patch/1`：一基全章原坐标；每次最多 32 处，插入、删除各 4096，插入行 1024。`1..9999` 加有序按钮 `LRUDJKXCZVGHSON` 或尾部 `F,角度[,幅度]`，保留 8 位十进制精度；相反方向及方向与 F 同时出现拒绝。示例见 [第 5.4 节](CelesteTAS-Atelier-SRS.md#s5)。
- 单文件基线：规范后 2 MiB、200,000 显式输入、8192 段。`#lvl_`、`#room ` 编制访问；无标记为 `unknown`。仅支持受限 `console load[a/b/c]`、`console hard`、`console rmx2`、`console hearts 4/15/23`、注释、部分声明、`***`、`AnalogMode`、`StunPause/EndStunPause`、`SkipInput`。暂停区、旧稿无角度 `F,` 及暂停区外的 SkipInput 后文为只读。双参数 SkipInput 仅限暂停区。导出候选移除成绩及识别到的完成声明。
- 离线 `Read, 清单相对路径[, 起标签[, 止标签]]` 只读取已校验的同批内存文件，标签精确匹配独立 `#标签` 行，起点含、终点不含。静态 `Repeat, N` / `EndRepeat` 最大 9999 次，嵌套 8 层，Read 深度 12，总步骤 400,000。无法安全展开、存退脚本和未知指令请先在站外转换并人工审核。拒绝 `Unsafe`、`Add` 及动态执行。

## 网页传输包

管理员可在 `/admin/import` 选择 `atelier.transfer/1` 单文件 JSON。文件根字段为 `format, namespace, batch, groups[]`。每组有 `baseline`（`project, id, script, sha256, source, environment, ticks, timing_metric`）与 `rows[]`。每行的 `code` 供筛选，`pack` 包含 `external_id, family, title, tags, visit_id, credit, result_sha256` 及投稿的 `patch` 与描述字段。不得在文件中包含身份凭据或轨迹。ID 与内容摘要必须稳定。

预检使用数据库快照，不发布内容。确认后每组按最多 100 个变体依次提交。选中的变体默认待审，基线始终公开；不能用导入覆盖不同的现行版。中断后可重新预检同一个包继续；相同来源编号与内容不重复入库。用同一包勾选直接发布可放行原批次未修改的待审稿，不能恢复隐藏稿。发布权限仅限管理员会话，所有操作记录在审计中。
