# 创作对话、提示词与歌词迭代及整首重生成

## 使用

1. 首次打开配置连接：音频使用当前音潮 v4.5 适配器；Agent 选择本机 Codex，或填写兼容 OpenAI 服务的 Base URL、模型 ID 与 Key。本机免鉴权 Agent 可以不填 Key；远端使用 HTTPS。Key 不写入磁盘，只对本次服务进程有效。
2. 可以“跳过，先预览”：现有作品和本机编辑可继续使用，创作对话使用标明为预览的示例引导，不调用真实 Agent，不能提交付费生歌。在“连接设置”中随时重新配置。
3. 首页选择“从一个想法开始”，起始只显示输入框。真实 Agent 在首轮简短回应并追问1—2个关键问题；补充1—2轮后整理完整提示词与歌词。未确定的要求不强制补齐。页面直接展示提示词与歌词，支持继续对话迭代、手动编辑、保存草稿，以及分别复制；不再展示字段信息卡或要求单独确认卡片。
4. 检查提示词与歌词后选择保存项目，勾选内容及费用确认再生成。提示词与歌词分开传给音潮 v4.5 接口。保存、复制和聊天不会生成歌曲，也不要求配置音频 API。重新打开创作入口可点击“继续上次的创作”恢复对话和草稿；旧草稿的已确定字段会合并进完整提示词。
5. 作品工作台底部可查看当前版本的提示词与歌词。修改对话读取当前版本内容、歌词时间轴与对话历史，整首生成建议同样直接展示完整提示词与歌词，并提供复制按钮。
6. 音量、EQ、淡化、裁切继续走原音频工具。旋律、演唱、编曲等需求可先讨论整首重生成；用户同意且清除局部选区后，Agent 准备完整的新提示词与歌词。
7. 确认新计划、歌词与 API 费用，创建关联父版本的新候选，生成后重新解析。A/B 保持播放秒数，但两首歌的段落并不保证对齐；可返回父版本，候选仍保留。

## 接口

- `GET /api/connections`：返回当前连接方式、地址、模型、Key 是否设置、预览状态及是否完成引导；不返回密钥。
- `POST /api/connections`：`{action:"preview"}` 跳过；或 `{action:"configure",audio:{base_url,api_key},agent:{mode:"codex"|"api"|"off",base_url,model,api_key}}`。保存只更新当前服务进程，不提交外部请求。更换地址需重新填写对应 Key，不能把已有 Key 自动带到新地址。当前音频地址必须提供音潮兼容协议，不能仅靠替换 URL 适配其他供应商。

- `POST /api/brief`：`{id?, revision?, card}`，新建/保存草稿，当前界面提交 `card:{prompt,lyric}`，兼容旧版字段。更新已有草稿必须带最新 revision。
- `GET /api/brief?id=...`：读取草稿和对话。
- `POST /api/brief/chat`：`{id, revision, instruction}`，由当前配置的 Codex 或兼容 LLM 返回完整提示词与歌词更新/澄清。不会提交音乐生成。

草稿的 `stage` 为 `collecting`（对话补充）或 `review`（提示词与歌词已整理）。对话历史和阶段一同保存。预览草稿标记 `preview:true`，不声称由真实模型分析。
- `GET /api/brief/version?run=...`：版本创作快照；旧版本尽量读取已有提示词及提供的歌词。
- `POST /api/generate` 新创作：`{project_id, request_id, brief_id, brief_revision, confirm_brief:true, confirm_cost:true}`。
- `POST /api/generate` 整首重生成：`{project_id, request_id, plan_id, source_run_id, confirm_cost:true}`。以服务端已保存的 `music_generate` 计划为准，客户端不能覆盖计划中的提示词。校验源版本及项目，plan ID 同时作为幂等请求 ID。

兼容原始 `prompt` / `lyric` 调用。生成任务沿用原提交/轮询流程，保留任务 ID，不因重复点击而重提。创建版本后如果程序中断且尚无远程任务 ID，应先核对供应商控制台，不能盲目重发。

草稿位于 `.data/creative-briefs/`，兼容存储文件为版本目录的 `creative-brief.json`，重生成来源为 `generation-origin.json`。音频工具派生版本继承卡片；重生成保存原卡、更新后的完整请求、反馈、父版本与计划 ID。局部模型仍不可用，不允许自动以整首生成代替。

## 验证

`node --test verify_onboarding.mjs verify_creation.mjs verify_tools.mjs`：隔离存储，检查配置原子更新、密钥脱敏、运行中切换、预览禁用生成、先追问再整理提示词与最多两轮补充，以及原有费用确认、版本和幂等约束。测试不联系音乐生成服务，不消耗生歌额度。

真实音乐生成、重生成听感及供应商计费需在配置 API Key 后由用户确认测试。
