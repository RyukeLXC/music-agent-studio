# 生成与解析示例

最新项目展示使用《各奔东西》的上传原版和两轮整首重生成。请前往[视频与三版音频展示页](https://RyukeLXC.github.io/music-agent-studio/)或查看[音频说明](../docs/audio/README.md)。下列文件保留为本地导入样例。

这两个示例由音潮v4.5根据各自提示词独立生成。修改的是提示词，不是前一首音频；不构成局部编辑或迭代音频的效果对照。

- `01-first-generation/`：《今晚大声唱》，音频、歌词与提示词。
- `02-graduation-farewell/`：《干杯吧，这一夜》，音频、歌词、提示词、四轨压缩预览、两路自动对齐和基础检查。

第二个示例的 `vocals.mp3`、`drums.mp3`、`bass.mp3`、`other.mp3` 来自Demucs四轨结果的128kbps压缩试听副本。分轨是估计分离结果，不是原生分轨生成。未将数百MB的WAV、模型权重或运行缓存上传到仓库。

`lyrics-mix.lrc` 与 `lyrics-vocals.lrc` 是自动对齐结果，尚未逐行人工校正。两路差异与长句标记见 `alignment-comparison.json`；没有听评分数或主观优劣结论。

`scripts/import_demo.py` 将示例导入本地 `runs/`，把预览轨解码为WAV并生成页面数据。该导入不重新分离、不识词、不调用付费API；由有损预览解码的WAV不等同原始未压缩分离输出。已有同名版本目录会跳过，不覆盖本地作品。
