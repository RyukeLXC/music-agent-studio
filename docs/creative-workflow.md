# 创作信息卡与整首重生成（v0.3.0）

## 使用

1. 首次打开配置连接：音频使用当前音潮 v4.5 适配器；Agent 选择本机 Codex，或填写兼容 OpenAI 服务的 Base URL、模型 ID 与 Key。本机免鉴权 Agent 可以不填 Key；远端使用 HTTPS。Key 不写入磁盘，只对本次服务进程有效。
2. 可以“跳过，先预览”：现有作品和本机编辑可继续使用，创作对话使用标明为预览的示例引导，不调用真实 Agent，不能提交付费生歌。在“连接设置”中随时重新配置。
3. 首页选择“从一个想法开始”，起始只显示输入框。真实 Agent 在首轮简短回应并追问1—2个关键问题；补充1—2轮后返回卡片，没决定的部分统一标为“待定”，允许先确认当前方向，不强制补齐。摘要卡片支持“确认信息卡”“编辑信息卡”或继续对话，提示词和歌词折叠显示。编译生成请求时跳过整项“待定”，只传已有条件。
4. 确认卡片后选择保存项目，勾选费用确认再生成。服务端把卡片字段编译成提示词，与歌词分开传给既有音潮 v4.5 接口。保存卡片不会生成歌曲。重新打开创作入口时可点击“继续上次的创作”恢复对话或卡片，不直接展开旧长表单。
5. 作品工作台底部可查看当前版本信息卡。听评后在修改对话中提出意见，Agent 读取原卡片、歌词时间轴和对话历史。
6. 音量、EQ、淡化、裁切继续走原音频工具。旋律、演唱、编曲等需求可先讨论整首重生成；用户同意且清除局部选区后，Agent 准备完整的新提示词与歌词。
7. 确认新计划、歌词与 API 费用，创建关联父版本的新候选，生成后重新解析。A/B 保持播放秒数，但两首歌的段落并不保证对齐；可返回父版本，候选仍保留。

## 接口

- `GET /api/connections`：返回当前连接方式、地址、模型、Key 是否设置、预览状态及是否完成引导；不返回密钥。
- `POST /api/connections`：`{action:"preview"}` 跳过；或 `{action:"configure",audio:{base_url,api_key},agent:{mode:"codex"|"api"|"off",base_url,model,api_key}}`。保存只更新当前服务进程，不提交外部请求。更换地址需重新填写对应 Key，不能把已有 Key 自动带到新地址。当前音频地址必须提供音潮兼容协议，不能仅靠替换 URL 适配其他供应商。

- `POST /api/brief`：`{id?, revision?, card}`，新建/保存草稿。更新已有草稿必须带最新 revision。
- `GET /api/brief?id=...`：读取草稿和对话。
- `POST /api/brief/chat`：`{id, revision, instruction}`，由当前配置的 Codex 或兼容 LLM 返回卡片更新/澄清。不会提交音乐生成。

草稿的 `stage` 为 `collecting`（对话补充）或 `review`（卡片确认）。对话历史和阶段一同保存。预览卡片标记 `preview:true`，不声称由真实模型分析。
- `GET /api/brief/version?run=...`：版本卡片快照；旧版本尽量读取已有提示词及提供的歌词。
- `POST /api/generate` 新创作：`{project_id, request_id, brief_id, brief_revision, confirm_brief:true, confirm_cost:true}`。
- `POST /api/generate` 整首重生成：`{project_id, request_id, plan_id, source_run_id, confirm_cost:true}`。以服务端已保存的 `music_generate` 计划为准，客户端不能覆盖计划中的提示词。校验源版本及项目，plan ID 同时作为幂等请求 ID。

兼容原始 `prompt` / `lyric` 调用。生成任务沿用原提交/轮询流程，保留任务 ID，不因重复点击而重提。创建版本后如果程序中断且尚无远程任务 ID，应先核对供应商控制台，不能盲目重发。

草稿位于 `.data/creative-briefs/`，卡片快照为版本目录的 `creative-brief.json`，重生成来源为 `generation-origin.json`。音频工具派生版本继承卡片；重生成保存原卡、更新后的完整请求、反馈、父版本与计划 ID。局部模型仍不可用，不允许自动以整首生成代替。

## 验证

`node --test verify_onboarding.mjs verify_creation.mjs verify_tools.mjs`：隔离存储，检查配置原子更新、密钥脱敏、运行中切换、预览禁用生成、先追问再呈卡与最多两轮补充，以及原有费用确认、版本和幂等约束。测试不联系音乐生成服务，不消耗生歌额度。

真实音乐生成、重生成听感及供应商计费需在配置 API Key 后由用户确认测试。
