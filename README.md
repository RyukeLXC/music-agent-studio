# Music Agent Studio

[![音乐创作 Agent 项目框图：多轮对话、完整生成指令、音频呈现与反馈后重生成](docs/images/ideal-workflow.png)](docs/images/ideal-workflow.png)

项目框图中，图片与参考音频创作、两类局部编辑已标注「尚未实现」。当前流程为多轮对话整理完整生成指令，用户确认后整首生成或重新生成。

面向音乐创作 Agent 的本地工作台：提示词生成／上传已有歌曲 → 四轨分离 → 波形与歌词时间轴 → 试听、校正、版本管理与导出。

**[流程演示视频和试听音频 →](https://RyukeLXC.github.io/music-agent-studio/)**

通过多轮对话澄清听感反馈、细化歌词和音乐方向，最后整理完整生成指令，确认后整首重生成。先查看计划，确认费用后执行，每次另存候选版本。

首次打开先配置音频生成 API 和 Agent：音频侧使用用户配置的兼容服务；Agent 可用本机 Codex CLI，或兼容 OpenAI 的 API／本地部署。也可跳过进入预览，体验已有作品、手动工具和示例创作引导。预览不调用真实 Agent，服务端禁止生成；可随时从右上角“连接设置”切回实际连接。网页输入的密钥只保留在本次服务进程中，不写磁盘，也不返回网页；重启后重新填写，启动环境中的配置仍可沿用。保存配置不代表已完成供应商连通性验证。

新创作从灵感对话开始，Agent 先澄清关键需求，再整理可直接用于音乐生成的完整提示词与歌词。页面直接显示这两项内容，可以继续对话迭代、手动编辑或保存草稿；不再展示或单独确认信息卡。旧草稿恢复时会把已有创作要求合并进完整提示词。生成前检查提示词与歌词、选择保存项目，再确认 API 费用。生成版本保留当时的提示词与歌词，修改建议与版本页也使用同样的展示。

提示词与歌词区域底部右侧提供“复制完整提示词”和“复制歌词”，无需配置音频 API 或执行生成；歌词复制保留分段与换行，歌词为空时隐藏按钮。“可执行的修改建议”中的整首生成方案同样支持复制。未确定的要求不会被强制补齐或作为整项“待定”传给模型。

歌曲的新版本默认进入独立空对话，以该版本保存的提示词与歌词为基础继续迭代。历史对话可从列表手动切换；每个版本分别记住当前选择，刷新时恢复，不重复新建。

涉及旋律、演唱或编曲的修改可提议整首重生成，用户检查新提示词与歌词后单独确认 API 费用。生成结果另存版本并关联原版，重新分轨和对齐歌词，支持 A/B 和返回父版本。重生成会改变整首，保留要求与音乐参数不保证准确执行。当前仅支持文本灵感；图片、视频、参考旋律编码和局部生成尚未接入。详细接口及验证见 [创作对话与整首重生成](docs/creative-workflow.md)。

调用契约、Codex / LLM API 配置及操作说明见 [Agent 编辑与分析接口](docs/agent-editing.md)，版本变化见 [更新记录](CHANGELOG.md)。

## 流程演示视频和试听音频

**[打开项目展示页，观看视频与试听三版音频](https://RyukeLXC.github.io/music-agent-studio/)**

[![点击进入项目展示页观看音乐 Agent 演示](docs/demo/preview.jpg)](https://RyukeLXC.github.io/music-agent-studio/#demo)

演示约 2 分 20 秒，1920 × 1200、30 fps。展示上传歌曲、分轨试听、自然语言听感反馈、多轮 Agent 对话、提示词确认和两轮整首重生成。

受当前已接入音乐生成模型的功能限制，涉及旋律、演唱、结构或编曲的生成式修改，通过**迭代提示词并重新生成整首**来尝试满足要求。无法保证保留原旋律或选区外音频，指定音轨、指定时间窗的生成式修改仍是后续目标。音量、淡入淡出、裁切和 EQ 等基础音频工具可在工作台使用。

## 基础创作界面

![创作入口：上传已有歌曲或通过对话开始创作](docs/images/home.png)

![旧版创作界面截图：当前已改为提示词与歌词](docs/images/creative-brief.png)

当前界面通过对话迭代完整提示词与歌词，支持直接编辑、保存和复制。上图为旧版界面截图，尚未更新。

![工作台：四轨试听、音频时间窗和歌词时间轴](docs/images/workspace.png)

![Agent 对话窗口：结合听感反馈讨论修改方向](docs/images/agent-dialogue.png)

Agent 结合当前版本、已有提示词与用户反馈讨论修改方向，整理歌词和提示词。用户确认后再执行，保留原版和后续候选，支持返回比较。

## 能力与边界

| 能力 | 当前状态 |
| --- | --- |
| 创作对话与草稿 | 多轮对话迭代完整提示词与歌词，支持手动编辑、保存、复制；生成前确认内容和费用 |
| 提示词迭代与整首重生成 | 根据当前版本、提示词和反馈整理新计划，确认费用后生成并保留父版本关系；不保证原旋律或其他片段保持 |
| 音乐生成 API | 已实测；一次一首，异步查询，保存任务ID，不自动重发生成请求 |
| 上传已有歌曲 | MP3 / WAV / FLAC / M4A / OGG；上传后进行解析 |
| 四轨分离 | Demucs htdemucs：人声、鼓、贝斯、其他乐器；为估计分离轨，并非原始制作工程 |
| 歌词识别与时间对齐 | stable-ts + Whisper small；可提供歌词，或自动识别，再比较原曲／人声轨两路对齐 |
| 作品浏览与校正 | 波形跳转、选区试听、滚动歌词、手动时间校正和 LRC 导出 |
| 项目与版本 | 一个歌曲项目保留多个版本；打开未解析版本需点击“开始解析”确认 |
| DAW 交换导出 | 同步分轨 WAV、参考混音、LRC、版本信息，附 REAPER .rpp；RPP 已检查结构，未在宿主中实际打开 |
| 音频编辑 | 选区音量、淡入／淡出、裁切与交叉淡化、单频段 EQ；另存新版本、同位置 A/B、撤销与 PCM 窗外保持检查 |
| Agent 对话与规划 | 本机 Codex 或兼容 LLM API；多轮澄清、工具选择与参数规划，用户确认后只执行一次；独立对话、归档与恢复 |
| 音频分析建议 | 读取各轨 RMS、峰值和频谱特征给建议；分析不新增编辑版本，数值不替代试听 |
| 图片理解、参考音频创作、局部重生成 | 后续目标；不能由介绍图推断为已实现 |
| 自动多轮修改 | 当前已停用；保留旧日志与原型，后台拒绝新的多轮启动请求 |

自动识别与对齐需要试听校正。技术信号检查不等同审美评价，也不证明歌词实际唱对。展示页中的三个版本来自同一演示项目，包含上传原版和两轮提示词整首重生成；它们具有创作方案与反馈的继承关系，后两版未以原音频做局部重绘。

## 《各奔东西》三版音频对照

**[在展示页直接试听三个版本](https://RyukeLXC.github.io/music-agent-studio/#listen)**

| 创作阶段 | 音频与条件 | 本轮目标 |
| --- | --- | --- |
| 原始版本 | [完整音频](docs/audio/original.mp3) | 上传已有歌曲，提出段落感、断句与词曲匹配方面的反馈 |
| 第一轮重生成 | [完整音频](docs/audio/first-round.mp3) · [提示词](docs/audio/first-round-prompt.txt) · [歌词](docs/audio/first-round-lyrics.txt) | 整理第一人称歌词、起承转合、旋律与编曲氛围 |
| 第二轮重生成 | [完整音频](docs/audio/second-round.mp3) · [提示词](docs/audio/second-round-prompt.txt) · [歌词](docs/audio/second-round-lyrics.txt) | 针对主歌句尾转音细化演唱约束，保留自然连音、延音与旋律起伏 |

表中列出的是修改目标，是否满足期待请结合试听判断。三个完整 MP3 直接取自视频对应项目，未重新生成或调整音量。后两版为文本条件整首重生成，各版总时长与段落位置可能不同，不能作为选区外保持或原旋律保持的证明。来源说明见[音频说明](docs/audio/README.md)。

`examples/` 中仍保留早期可导入样例，供本地离线浏览与分轨预览，详见[导入说明](examples/README.md)。

## 本地运行

需要 **Node.js 20+、Python 3.11**。以下为 Windows PowerShell 命令，音频推理默认使用 CPU，无需音乐生成模型本地部署。

```powershell
git clone https://github.com/RyukeLXC/music-agent-studio.git
cd music-agent-studio
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r requirements-audio.txt
```

可选：导入仓库自带的示例。此步骤解码压缩预览轨、复用已保存的歌词对齐，不运行分离或识词模型，不调用生歌 API。

```powershell
.\.venv\Scripts\python.exe scripts\import_demo.py
./start.ps1
```

打开 **http://127.0.0.1:8791**。不导入示例也可直接启动，上传自己的歌曲。FFmpeg 通过 imageio-ffmpeg 提供，无需单独配置系统 PATH。首次实际解析会下载 htdemucs 与 Whisper small 权重；模型、虚拟环境、运行数据和密钥均不在仓库中。

### 使用音潮生成

在启动服务器的同一 PowerShell 中设置密钥。输入不会显示，也不写入命令历史：

```powershell
$musicApiSecret = Read-Host '输入音潮 API Key' -AsSecureString
$env:YINCHAO_API_KEY = [System.Net.NetworkCredential]::new('', $musicApiSecret).Password
Remove-Variable musicApiSecret
./start.ps1
```

只有点击页面上的“生成一首并解析（消耗 API 余额）”才提交付费生成。CLI 也可使用：

```powershell
node generate.mjs --prompt prompts/03-graduation-farewell.txt
# 上面仅预览；实际生成时追加 --submit
```

密钥仅用于本地服务端环境，不下发网页、不写入项目文件。服务只绑定本机 127.0.0.1；当前版本不是多用户公网服务。

## 实现结构

```text
web/                     浅色网页、项目入口、进度页与作品工作台
server.mjs               本地 HTTP 服务、播放 Range、歌词及意见保存
app_backend.mjs          上传／生成／解析队列、任务恢复、项目导出
storage.mjs              歌曲项目、版本索引与持久化
generate.mjs             音乐生成任务提交、查询与结果下载
audio_pipeline.py        四轨分离、识词、两路歌词对齐、波形与检查
export_project.py        同步 WAV 分轨与 REAPER 交换工程打包
prompts/                 三版创作提示词
examples/                原创生成示例与解析预览
docs/                    介绍图、界面截图、运行与验证说明
```

网页与服务使用原生 JavaScript／Node.js，音频处理使用 Python。生成服务、音频工具与项目状态分开，通过统一接口连接 Agent 规划和工具调用。

## 验证

已在 i5-12500H、约16GB内存、Intel 核显设备上使用 CPU 跑通四轨与对齐。约173秒歌曲的首次分离阶段173.48秒（包含下载与启动），原曲对齐21.56秒、人声轨对齐29.28秒；仅为单首单次实测。

- [本机首次验证](本机首次验证结果.md)：四轨与两路歌词对齐。
- [项目流程验证](界面与项目流程验证.md)：真实上传解析、模拟生成、版本管理和导出。
- `node --test verify_tools.mjs`：工具契约、选区优先级、单轨约束及参数校验。
- `verify_edits.py`：四类 PCM 编辑、幂等执行、浏览器 A/B 与撤销。
- `verify_chat.py`：多轮对话、会话管理、音频分析不新增版本及停用多轮修改。
- `verify_confirmation.py`：验证选择／刷新未解析版本不会自动启动，点击确认才提交；不会实际运行模型。
- `verify_flows.py`：隔离目录中真实解析音频，模拟付费 API，检查导出文件与引用；不消耗生歌额度。

浏览器验证可选安装 `playwright==1.66.1`，脚本默认使用本机 Chrome；这些是当前 Windows 开发环境的验收脚本。详细操作见 [本地开发说明](docs/local-development.md)。

## 模型与服务来源

- [音潮开放平台](https://platform.yinchaoyongxian.com/docs)：远端歌曲生成。
- [Demucs](https://github.com/facebookresearch/demucs)：音源分离。
- [stable-ts](https://github.com/jianfch/stable-ts) / [Whisper](https://github.com/openai/whisper)：歌词识别与对齐。
- [FFmpeg](https://ffmpeg.org/) / [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg)：音频解码与格式处理。

这些模型与工具是上游依赖；本项目的工作是本地创作流程、工具接入、异步任务与作品状态管理、交互和验证。各依赖与模型按其自身许可和服务条款使用。
