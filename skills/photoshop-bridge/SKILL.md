---
name: photoshop-bridge
version: 1.0.0
description: 当主人要求直接操作本机 Adobe Photoshop（实时改图、换背景、读取当前文档/图层/选区、填色、另存 PSD、导出预览）时使用。通过本机 COM + ExtendScript 桥接在正在运行的 Photoshop 实例里执行 JSX，不依赖 UXP 插件或界面点击。
---

# Photoshop Bridge（本机实时操作 Photoshop）

本技能把口述需求直接落到正在运行的 Photoshop 活动文档里。在 Windows 11 + Photoshop 2025（26.8.0）上验证。

## 入口

优先读环境变量 `PS_CHAT_BRIDGE`，它指向安装后的 `ps.cmd`。未设置时使用当前用户安装目录：

```powershell
$cmd = if ($env:PS_CHAT_BRIDGE) { $env:PS_CHAT_BRIDGE } else { Join-Path $env:LOCALAPPDATA 'ps-chat\bridge\ps.cmd' }
$ps  = $cmd -replace '\.cmd$', '.ps1'
$utf8 = New-Object System.Text.UTF8Encoding($false)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps ping
powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps state -Pretty
```

要求 Photoshop 已正常启动并打开文档；桥和 Photoshop 处于同一 Windows 用户与完整性级别。Photoshop 未打开时，只有 `ping -LaunchIfNeeded` 会尝试启动它。

## 铁律

1. **先读状态再动手**：执行 `state` 拿到当前活动文档的 `id`、`name`、`saved`、`layers`、`selection`。修改动作一律带 `expectedDocId`，防止主人切标签页时改错文档。
2. **不替主人做保存决定**：除主人明确要求外，不原地保存、不覆盖原稿，把预览导出到新文件。要保留分层结果时用 `save-as` 另存副本并告诉主人路径。
3. **动作必须走 `run`**：`ps.ps1 run <action> -ParamsFile <json>`。`replace-background`、`fill`、`export`、`save-as` 不是顶层命令。
4. **中文和路径参数走 UTF-8 无 BOM 参数文件**：Windows PowerShell 5.1 内联 JSON 经 `-File` 传递会丢引号，出现 `Invalid JSON primitive: D.`。用 `[IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))`。
5. **通过 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File` 或 `ps.cmd` 调用**，避免本机执行策略差异。
6. **模态弹窗会阻塞 COM**：如保存对话框、图层样式、变换未确认时会报 `0x8001010A` / `RPC_E_SERVERCALL_RETRYLATER`。桥会重试；持续失败时请主人关闭弹窗，不抢焦点硬点。
7. **一次调用完成后再做下一次**：不要在执行中切换文档；否则会得到 `Active document id mismatch`。
8. **破坏性操作先确认**：栅格化文字/形状/智能对象、覆盖文件、删除图层、合并图层、关闭文档，都必须先得到主人明确同意。测试文档才可以用 `close-document`。

## 参数文件模板

```powershell
$params = @{
  expectedDocId = 123
  color = '#FFFFFF'
  mode = 'layer'
  layerName = '背景'
} | ConvertTo-Json -Compress
$file = Join-Path $env:TEMP 'ps-chat-replace-bg.json'
[IO.File]::WriteAllText($file, $params, $utf8)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps run replace-background -ParamsFile $file -Pretty
```

`state` 返回的 `selection` 是 `{x,y,width,height}`（像素）或 `null`。图层树里看清楚名称、类型和可见性；`replace-background` 的 `layer` 模式依赖背景层名或显式 `layerName`。

## 内置动作

- 读状态：`state`
- 换背景：`run replace-background`（`expectedDocId, color, mode: auto|layer|subject, layerName?, opacity?, expand?, rasterize?`）
- 填色：`run fill`（`expectedDocId, color, scope: selection|layer, layerName?, opacity?, rasterize?`）
- 主体选区：`run select-subject`（`expectedDocId`）
- 反选 / 取消选区：`run invert-selection` / `run deselect`
- 导出预览：`run export`（`expectedDocId, path, format: png|jpg, quality?, maxWidth?, overwrite?`）
- 另存分层 PSD：`run save-as`（`expectedDocId, path?, overwrite?, asCopy?`；不传 `path` 即原地保存，需主人同意）
- 关闭测试文档：`run close-document`（`expectedDocId`；默认不保存）
- 任意自定义 JSX：`jsx -ScriptPath <file.jsx> -ParamsFile <params.json>`
- 列表与回看：`actions` / `last`

完整动作说明、限制与排错以仓库 `README.md` 为准。

## 标准工作流

1. `ping` 确认桥接；`state` 读活动文档 id、图层树、选区。
2. 判断能否用内置动作完成；需要复杂设计时再写 JSX。
3. 写参数文件，执行动作，检查顶层 `ok` 与 `result.ok`；失败看 `error`、`errorType`、`line`。
4. 成功后检查返回的图层/选区状态，`export` 一份预览到唯一文件名，用图片查看工具（必要时采样像素）确认效果。
5. 汇报：改了什么、预览路径、原稿是否保存、如何撤销或确认。

## 自定义 JSX

ExtendScript 是 ES3 风格：用 `var`、`function`，不用 `let/const`、箭头函数或模板字符串。顶部引入公共库：

```javascript
#include "../lib/psbridge.jsxinc"
(function (args) {
    args = args || {};
    return PSB.json({ ok: true, value: String(args.value || '') });
})(PSB_ARGS);
```

用相对路径时注意 JSX 文件所在目录；脚本从工具目录外部运行时，使用可访问的库路径。不要调用 Photoshop 的模态 UI；要改内容就用 DOM 或 ActionDescriptor。

## 常见限制

- 颜色为 RGB hex；CMYK/16 位/32 位需主人检查。
- 只有像素层能直接填色。文字、形状、智能对象需要 `rasterize:true`，会失去可编辑性，必须先征得同意。
- `select-subject` 对发丝、透明、烟雾等边缘可能不理想；建议在 Photoshop 里用“选择并遮住”精修。
- 生成式填充、移除工具、神经滤镜、Camera Raw 没有内置动作，需要主人手动操作或另写 JSX。
- 本技能不提供撤销接口；使用 Photoshop 历史面板或 `Ctrl+Z`，或在副本上工作。
