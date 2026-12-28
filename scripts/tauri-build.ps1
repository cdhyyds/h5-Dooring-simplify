# Tauri 2 构建脚本（优先使用系统 PATH 中的 Node 18+ 与 Rust 工具链）
param(
  [switch]$Dev,
  [switch]$NoBundle
)
$ErrorActionPreference = "Stop"
$projRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projRoot

if ($Dev) {
  npx tauri dev
} elseif ($NoBundle) {
  npx tauri build --no-bundle
} else {
  npx tauri build
}
