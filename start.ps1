$ErrorActionPreference = 'Stop'
# Reuse the v1 environment and library when running next to the existing project.
# Explicit environment values always take precedence.
$musicV1 = Join-Path $PSScriptRoot '..\music-agent'
if (-not $env:MUSIC_AGENT_PYTHON) {
    $musicPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $musicPython)) { $musicPython = Join-Path $musicV1 '.venv\Scripts\python.exe' }
    if (-not (Test-Path -LiteralPath $musicPython)) { throw '请建立Python环境，或设置MUSIC_AGENT_PYTHON' }
    $env:MUSIC_AGENT_PYTHON = (Resolve-Path -LiteralPath $musicPython).Path
}
if (-not $env:MUSIC_AGENT_STORAGE_DIR -and (Test-Path -LiteralPath (Join-Path $musicV1 'runs'))) {
    $env:MUSIC_AGENT_STORAGE_DIR = (Resolve-Path -LiteralPath $musicV1).Path
}
if (-not $env:MUSIC_AGENT_PORT) { $env:MUSIC_AGENT_PORT = '8791' }
if (-not $env:MUSIC_AGENT_PLANNER -and -not $env:MUSIC_AGENT_LLM_API_KEY) {
    $musicCodex = Get-Command codex -ErrorAction SilentlyContinue
    if ($musicCodex) {
        $env:MUSIC_AGENT_CODEX_BIN = $musicCodex.Source
        $env:MUSIC_AGENT_PLANNER = 'codex'
    }
}
& node (Join-Path $PSScriptRoot 'server.mjs')
