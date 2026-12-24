# 本地开发与运行说明

当前已实测音潮v4.5生歌及本地解析流程。本文保留CLI与网页的具体运行方式；功能现状以仓库首页为准。使用国内平台 `https://open.yinchaoyongxian.com`，不混用 incho 接口。

需要 Node.js 20 或更高版本，无需安装 npm 依赖。本机当前可通过 `node` 运行。

## 第一首测试

提示词：`prompts/01-graduation.txt`。毕业后热闹告别的原创华语青春摇滚，电吉他、贝斯和原声鼓为主，副歌适合朋友齐唱，适合后续尝试后缀编曲或歌词修改。首轮不传 `lyric`，先观察模型自动写词和完整生歌的结果。

约 132 BPM、约 3 分钟、段落结构均是提示词中的期望，当前接口没有对应硬约束字段，不保证准确实现。脚本固定 `n=1`，避免默认生成两首；费用以账户实际扣费为准。

## 运行

在本目录打开 PowerShell，先预览参数（不需要 Key，不联网）：

```powershell
node .\generate.mjs
```

真正生成前，在当前 PowerShell 进程中输入密钥，输入内容不会显示，也不进入命令历史：

```powershell
$musicApiSecret = Read-Host '输入音潮 API Key' -AsSecureString
$env:YINCHAO_API_KEY = [System.Net.NetworkCredential]::new('', $musicApiSecret).Password
Remove-Variable musicApiSecret
node .\generate.mjs --submit
```

每执行一次 `--submit` 都会提交一个新任务，可能扣费。提交 POST 不自动重试。完成后可清除当前终端的环境变量：

```powershell
Remove-Item Env:YINCHAO_API_KEY
```

脚本每 3 秒查询，最多等待约 15 分钟（单次网络请求另有超时）；查询连续失败 3 次会停止。中断、查询超时和下载失败都不会取消远端任务。保留日志打印的运行目录，使用同一密钥恢复查询及下载：

```powershell
node .\generate.mjs --resume '.\runs\实际运行目录名'
```

如果提交请求超时且没有取得任务 ID，先去控制台核对任务，勿直接再执行 `--submit`。如果控制台有任务 ID，可将对应 `state.json` 的 `task_id` 填入该 ID，再使用 `--resume`。

替换提示词或加入自写歌词（不加 `--submit` 仍为预览）：

```powershell
node .\generate.mjs --prompt '.\prompts\01-graduation.txt' --model v4.5
node .\generate.mjs --prompt '.\prompts\01-graduation.txt' --lyric '.\my-lyrics.txt'
```

## 结果保存

每次提交在 `runs/时间戳/` 下独立保存：请求参数 `request.json`、恢复状态 `state.json`、提交响应 `submission.json`、最新查询结果 `task.json`、歌曲 `song-1.mp3` 和歌词 `song-1-lyric.txt`。旧版本不会被覆盖。API Key 不写入文件。`runs/` 已加入此目录的 `.gitignore`，其中响应可能包含临时音频链接。

首次试听记录：中文吐字和歌词是否自然、主副歌能否区分、编曲是否符合要求、结尾是否完整，以及实际耗时和控制台扣费。下一轮再在相同作品上验证续写，避免将整首重新生成误当成局部修改。

用户提供的响应枚举含 `extend`，但本轮文档未给续写的请求路径、起点单位及 v4.5 支持范围，目前不调用续写。

## 本地四轨、LRC 与作品页面

项目目录已建立 `.venv`（Python 3.11），CPU 版 PyTorch、Demucs、stable-ts 与 FFmpeg 均在项目目录使用，不要求系统 Python 或 GPU。

处理第三版歌曲：

```powershell
.\.venv\Scripts\python.exe .\audio_pipeline.py --stage all
```

也可分别使用 `--stage separate`、`--stage align`、`--stage analyze`；`--run` 可指定另一份完整生成记录目录。默认对齐使用多语言 Whisper `small`，不使用英文专用 `.en` 模型。四轨与对齐结果完成后再次运行会复用已有输出，原歌曲不会覆盖。

首次运行需下载模型，保存在 `.cache/`。FFmpeg 随 imageio-ffmpeg 提供，脚本将其放到 `.tools/ffmpeg/bin/` 并仅在处理进程内配置 PATH。四轨分离使用 CPU、6线程、7秒分段和1次 shifts，随后顺序执行原曲和人声轨的已有歌词对齐。

启动本地页面：

```powershell
./start.ps1
```

打开 http://127.0.0.1:8791 。页面支持原曲及四轨独立试听、波形跳转和拖动选区、选区试听、切换两份歌词对齐、编辑起止时间、整体偏移、保存手动校正、导出 LRC，以及保存绑定源版本的修改意见。手动校正另存，不覆盖自动对齐；Agent 编辑、分析和确认执行流程见 [接口说明](agent-editing.md)。

分析结果保存在作品目录的 `analysis/` 下：`stems/`、`alignment-mix.json`、`alignment-vocals.json`、两份 `.lrc`、`alignment-comparison.json`、`checks.json` 与页面需要的 `project.json`。两路对齐不一致的行是优先检查对象，不代表其中一份必定正确。分离音轨并非原始录音工程，自动对齐也不等于确认实际歌词唱对。

扩写最新核查见 `音潮编辑接口核查.md`：指南说明切点单位为秒、支持 v3.5；v4.5 扩写尚无文档与实测依据。

## 项目入口、上传与生成

首页可打开已有歌曲项目，也可选择“上传音频”或“输入提示词生成”。一个项目保留多个独立版本；现有两首毕业主题歌曲归在“毕业告别”项目中。项目目录记录保存在 `.data/library.json`，音频与解析结果仍按版本保存在 `runs/`，不会覆盖旧版。

上传支持 MP3、WAV、FLAC、M4A、OGG，单文件最多150MB、20分钟。可填写逐行歌词；不提供歌词则用 Whisper small 自动识别歌声，再分别对齐原曲、人声轨。纯音乐可勾选跳过识词。自动识别可能漏字或产生不存在的歌词，需要试听检查。

生成入口使用音潮 v4.5，每次1首，只有点击“生成一首并解析（消耗 API 余额）”后才提交。先在当前终端设置 `YINCHAO_API_KEY`，再启动 `node server.mjs`；密钥不下发浏览器或保存到项目文件。请求标识防止同一次提交重复创建版本；生成请求本身不自动重发，已取得任务ID可继续查询。

上传或生成完成后，后台顺序执行四轨分离、歌词识别/对齐、波形与基础检查，并显示当前步骤和已用时。解析用时提示为约3—5分钟/3分钟歌曲，依据本机首次分离173秒（含下载和启动）、两路对齐合计51秒。上传无歌词时的识别、较长音频、首次模型下载会增加用时，此提示不是倒计时。生成等待另计，通常约1—3分钟，实际取决于服务。可以返回首页打开别的项目，服务进程内任务会继续；服务重启后中断任务可从版本页继续，提交结果未知的生成不会盲目重发。

## 导出到 DAW

工作台“导出项目 / DAW”可导出当前版本，或本项目所有已解析版本。ZIP 内每个版本包含：

- `audio/`：人声、鼓、贝斯、其他乐器和参考混音，44.1kHz、双声道、32bit float WAV，全部从0秒对齐。
- `project.rpp`：REAPER工程，五条音轨，参考混音默认静音；歌词起点附为标记。
- `lyrics.lrc`、`lyrics.txt`：优先使用已保存的手动校正，否则使用自动对齐。
- `version.json`、`checks.json`、可用的提示词与项目级 `manifest.json`。

REAPER 可解压后打开 `.rpp`；其他支持 WAV 的 DAW 可将同版本的四条分离轨一起导入0秒位置，参考混音单独试听。工程网格使用默认120 BPM，不是检测出的速度，未对音频变速。这个交换包不包含MIDI、虚拟乐器或插件。WAV容器的32bit深度不会恢复原先压缩音频中已经损失的信息。

可选开发验证：`verify_workspace.py` 检查已有作品页，`verify_flows.py` 在隔离目录中测试真实上传解析、模拟生成和多版本导出。后者不会调用付费API；需要 `playwright==1.66.1` 和本机 Chrome。
