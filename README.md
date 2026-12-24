# PS Chat · 在 Photoshop 里直接对话改图

> 项目地址：https://github.com/youmi16/ps-chat
>
> 把“帮我把背景换成白色”交给 Photoshop 面板里的 AI 搭档。它读取当前文档、图层和选区，通过本机 Photoshop 执行修改，而不是只给一份操作建议。

PS Chat 是一个面向 Windows 的本地面板 + Agent 后端 + Photoshop 桥接工具。它由三部分组成：

- **Photoshop CEP 面板（鲸鲸）**：停在 Photoshop 里，显示当前文档，接收中文口述需求，保留按项目隔离的对话历史。
- **DSH Host 插件**：只监听 `127.0.0.1:17899`，把面板消息交给 DeepSeek Harness（DSH）的 Agent Session。
- **Photoshop Bridge**：`PowerShell COM → ExtendScript JSX`，在**已经运行的** Photoshop 2025 中直接执行读取、换背景、填色、选区、导出、另存 PSD 等动作。

一句话闭环：

```text
主人在面板输入“把背景换成白色”
  → 面板提交当前文档 id 与消息
  → DSH Host 插件 + DSH Agent
  → photoshop-bridge 技能 → ps.cmd / ps.ps1
  → Photoshop COM → ExtendScript → 当前文档
  → 图层/选区的实际结果与导出预览返回面板
  → 主人检查画面、另存或撤销
```

## 已验证环境

| 项目 | 版本 |
| --- | --- |
| Windows | 11 |
| Adobe Photoshop | 2025（26.8.0，`PHXS`） |
| DeepSeek Harness | 桌面版，Cordis host 插件，`.dsh/profiles/desktop` profile |
| Node.js | 18+（仅安装脚本和面板运行需要） |
| PowerShell | Windows PowerShell 5.1+ |

已经在 Photoshop 2025 26.8.0 上做过完整验收：面板打开、项目历史隔离、文档 id 绑定、未保存文档识别、背景替换、导出预览、损坏/恢复验证。其他 Photoshop 大版本、其他 DSH profile 布局或 macOS 未验证。

## 为什么选 COM + ExtendScript，而不是 UXP 插件

| 方案 | 结论 |
| --- | --- |
| **PowerShell COM + ExtendScript（采用）** | `GetActiveObject("Photoshop.Application")` 直接连正在运行的实例，`DoJavaScript` 可以执行完整 ExtendScript DOM，既能读文档/图层/选区，也能改动当前文档。无需打包签名，JSX 脚本可读、可调试、可扩展；错误能带行号返回。 |
| UXP 插件 | 能做原生面板，但要单独开发、签名/加载流程更重，很多 DOM 能力仍受 UXP API 边界限制；对本项目“执行任意本地 JSX”不是最短路径。 |
| BridgeTalk | 适合 Adobe 应用之间通信；这里调用方是外部 DSH Agent，不需要跨 Adobe 应用，直接 COM 更简单。 |
| 纯系统级 GUI 自动化 | 依赖坐标和焦点，遇到弹窗/缩放/多显示器容易脆，读图层结构和选区也困难；只适合作为最后兜底。 |
| 仅生成脚本让主人手动运行 | 不满足“在 Photoshop 里当场完成”；本项目的桥接会直接执行 JSX，面板只作为入口。 |

**边界要说清楚**：CEP 面板本身只是 UI。真正的修改发生在 Photoshop 进程内，由 ExtendScript 执行；因此 Photoshop 必须开着并且可交互。它不是无头图像处理服务。

## 目录结构

```text
ps-chat/
├─ cep/com.pschat.panel/         # Photoshop CEP 面板（鲸鲸 UI）
│  ├─ CSXS/manifest.xml           # CEP 清单：PHXS 26.x、Node.js、无 StartOn
│  ├─ index.html / styles.css
│  └─ panel.js                    # 面板逻辑、文档状态、聊天历史
├─ dsh-plugin/                    # DSH Host 插件（本地 HTTP 后端）
│  ├─ index.js
│  ├─ package.json
│  └─ cordis.patch.yml
├─ bridge/                        # 独立可复用的 Photoshop 桥接
│  ├─ ps.ps1 / ps.cmd             # 命令行入口
│  ├─ actions/*.jsx               # 内置动作
│  ├─ lib/psbridge.jsxinc         # ExtendScript 公共函数
│  └─ tests/                      # 合成示例与像素校验
├─ skills/photoshop-bridge/
│  └─ SKILL.md                    # DSH Agent 操作规范
├─ scripts/
│  ├─ install.ps1                 # 一键安装（当前用户）
│  ├─ check.ps1                   # 安装检查
│  ├─ uninstall.ps1               # 卸载（默认保留数据）
│  ├─ demo.ps1                    # 可直接运行的端到端示例
│  └─ *.mjs                       # DSH profile 挂载辅助脚本
└─ README.md
```

## 安装

### 前置条件

1. 安装并成功启动过一次 **Adobe Photoshop 2025**。
2. 安装 **DeepSeek Harness** 桌面版，并确认至少有一个可用 Agent Session。
3. 安装 **Node.js**，保证 `node` 在 PATH 中。
4. 关闭正在运行的 Photoshop 与 DSH 后再执行安装（让环境变量和插件在下次启动生效）。

> 本仓库不附带 Photoshop 或 DSH。DSH 插件依赖 DSH 的 profile 结构和 Cordis host 能力；升级 DSH 后若 profile 布局变化，请按“开发与适配”一节调整脚本参数。

### 一条命令安装（当前用户，无需管理员权限）

在仓库根目录用 PowerShell 运行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

如果 DSH profile 不在默认位置：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 `
  -ProfileDir "$env:USERPROFILE\.dsh\profiles\desktop"
```

可选参数 `-Workspace "D:\work"` 会把 `PS_CHAT_WORKSPACE` 设为 Agent 的默认工作目录。

安装脚本会做这些事：

| 内容 | 位置 / 动作 |
| --- | --- |
| CEP 面板 | 复制到 `%APPDATA%\Adobe\CEP\extensions\com.pschat.panel` |
| CEP 调试权限 | 写 `HKCU\Software\Adobe\CSXS.12\PlayerDebugMode = 1`（当前用户） |
| Bridge | 复制到 `%LOCALAPPDATA%\ps-chat\bridge` |
| DSH 技能 | 复制到 `%USERPROFILE%\.dsh\skills\photoshop-bridge\SKILL.md`，旧文件首次备份为 `.before-ps-chat` |
| 环境变量 | 设置 `PS_CHAT_BRIDGE` 指向安装后的 `bridge\ps.cmd` |
| DSH Host 插件 | 在 profile 的 `node_modules` 建立 junction，并把 `dsh-ps-chat-host` 加入 profile `dsh.profile.bundles`；原 `package.json` 首次备份为 `package.json.before-ps-chat` |

### 启动

1. 重启 **DeepSeek Harness**（加载 host 插件、识别新环境变量）。
2. 重启 **Photoshop 2025**。
3. Photoshop 菜单：`窗口 > 扩展(旧版) > PS Chat`。
4. 打开一张图，在面板里输入需求。

首次启动面板时可能会先显示“识别中文档”，这是异步读取 Photoshop 状态的短暂状态；不要此时反复点“发送”。

### 安装检查

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

检查项包括 CEP 文件、PlayerDebugMode、bridge 文件、环境变量、skill、profile junction、host 依赖与 bundle、`http://127.0.0.1:17899/health`。全部通过会显示 `RESULT: PASS`。

## 直接跑一个示例

先启动 Photoshop（可以不打开文档），然后：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\demo.ps1
```

脚本会自动：

1. 生成一张 1200×800 的合成分层图（背景、云朵、太阳、远山、草地、热气球）。
2. 调用 `replace-background` 把背景从 `#9FD3F5` 改成 `#FFFFFF`。
3. 导出修改后的 PNG 和分层 PSD 到 `test-output/`。
4. 用 `bridge/tests/verify-sample.ps1` 检查背景像素变白，同时热气球、太阳、草地、云朵像素没被改动。
5. 关闭测试文档，**不会关闭 Photoshop，也不会碰主人原本开着的文档**。

脚本会打印 `ok` 以及 `test-output/` 下的文件路径；如果 Photoshop 未启动，bridge 会在 ping 阶段尝试启动它。

## 怎么控制一次修改（Agent 工作流）

核心原则：**先读状态，再改，再验证。**

```powershell
# 1) 连通性
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\ps-chat\bridge\ps.ps1" ping -Pretty

# 2) 读取当前活动文档：id / 名称 / 图层 / 选区
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\ps-chat\bridge\ps.ps1" state -Pretty
```

`state` 返回的 `result` 是扁平结构，包含：

- `id`、`name`、`saved`、`path`、`documentOpen`
- `layerCount`、`layers`（图层树：名称、类型、可见性等）
- `selection`（选区边界，`{x,y,width,height}` 或 `null`）
- `activeLayer`、`activeLayerId`、`historyCount`、`historyState`
- `openDocuments`（所有打开的文档 id/name/saved/path/active）

然后写 UTF-8 无 BOM 的参数文件，带上 `expectedDocId`：

```powershell
$bridge = "$env:LOCALAPPDATA\ps-chat\bridge"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$params = @{ expectedDocId = 123; color = "#FFFFFF"; mode = "layer"; layerName = "背景" } | ConvertTo-Json -Compress
$file = Join-Path $env:TEMP "ps-chat-replace-bg.json"
[IO.File]::WriteAllText($file, $params, $utf8)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$bridge\ps.ps1" run replace-background -ParamsFile $file -Pretty
```

成功后先看返回 JSON 的 `ok`，再 `export` 一张预览到唯一文件名，用图片查看器确认效果；需要保留分层结果就用 `save-as` 另存 PSD。

**Agent 的文档守卫**：面板会把发送时的活动文档 id 一起交给后端。提示词要求 Agent 先核对当前文档；如果主人已经切到别的文档，正确行为是提示切回，而不是改错文档。动作层的 `expectedDocId` 是最后一道硬校验，id 不一致会直接报错。

## 面板行为

- 面板内显示：后端状态、当前文档名称/尺寸/图层数、对话消息、快捷指令。
- 项目历史按文档隔离：
  - 已保存文档 → `file:<规范化路径>` 桶；
  - 未保存文档 → `doc:launch-<Photoshop 启动次数>:<doc id>` 桶；
  - 无文档 → `state:no-document` 桶。
- 历史文件：`%USERPROFILE%\.ps-chat\project-histories.json`。
- 旧的全局 `panel-history.json` 只作为历史存档读取，不会被删除。
- 关闭 Photoshop 面板标签不会删除历史；重新打开同一文档会恢复该项目对话。
- Photoshop 关闭最后一个文档时会自动收起 CEP 面板，这是 Photoshop 对面板的原生行为。

## 内置动作

所有动作都通过：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<bridge>\ps.ps1" run <action> -ParamsFile <json> -Pretty
```

| 动作 | 作用 | 主要参数 / 注意事项 |
| --- | --- | --- |
| `state` | 读文档、图层、选区 | 无必填参数；修改前先调用 |
| `replace-background` | 给背景层填色，或多图层单层图用主体选区 | `expectedDocId, color, mode(auto|layer|subject), layerName, opacity, expand, rasterize`。`layer` 依赖背景层命名（`背景`/`Background`/`背景层`/`Background Layer`/`bg`/`BG`）或显式 `layerName` |
| `fill` | 填当前选区或整个图层 | `expectedDocId, color, scope(selection|layer), layerName, opacity, rasterize` |
| `select-subject` | 用 `autoCutout` 选主体 | `expectedDocId`；只对单层扁平图最稳，头发/半透明边缘可能需手动精修 |
| `invert-selection` | 反选 | `expectedDocId`；需要已有选区 |
| `deselect` | 取消选区 | `expectedDocId` |
| `export` | 导出 PNG/JPG 扁平副本 | `expectedDocId, path, format, quality, maxWidth, overwrite`；不改当前文档 |
| `save-as` | 另存 PSD；不传 `path` 则原地保存 | `expectedDocId, path, overwrite, asCopy`；覆盖前可自动写临时文件再替换 |
| `close-document` | 按 id 关闭文档 | `expectedDocId`；默认不保存，只用于测试文档 |
| `ping` | 确认 COM 能连通 | 可加 `-LaunchIfNeeded` |
| `actions` | 列出动作 |  |
| `last` | 查看最近一次调用记录 |  |
| `jsx -ScriptPath ...` | 执行任意本地 JSX | 需要 ExtendScript ES3 语法；见下一节 |

动作名是 `run` 的子命令，必须写成 `ps.ps1 run fill -ParamsFile ...`，不要写成 `ps.ps1 fill`。

### 自定义 JSX

复杂设计（文字、蒙版、变换、调整图层、批量脚本）可以通过 `jsx` 执行：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$bridge\ps.ps1" jsx `
  -ScriptPath "C:\path\to\my-action.jsx" -ParamsFile "C:\path\to\params.json" -Pretty
```

JSX 顶部引入公共库：

```javascript
#include "../lib/psbridge.jsxinc"
(function (args) {
    args = args || {};
    // args 来自 PSB_ARGS，由 bridge 从参数文件读入
    return PSB.json({ ok: true, hello: String(args.name || "world") });
})(PSB_ARGS);
```

为了安全、可预测：自定义 JSX 在 Photoshop 的 ExtendScript 环境里运行，没有 Node.js 或浏览器 API；文件路径用正斜杠更稳；错误返回 `ok:false, error, line`。

## 安全模型

- **只在本机回环监听**：Host 后端绑定 `127.0.0.1:17899`，不向局域网或公网暴露。
- **Token 鉴权**：`/chat` 需要 `X-PS-CHAT-Token`；token 首次运行时随机生成在 `%USERPROFILE%\.ps-chat\token.txt`。
- **不内置遥测**：仓库不包含任何上传代码。
- **不提交运行数据**：`.gitignore` 排除 `state/`、`backups/`、`samples/`、`test-output/`、`*.psd`、`*.png` 等本地内容。
- **不自动保存原稿**：bridge 默认只改当前内存文档；`save-as` 需要显式调用，覆盖需要 `overwrite:true`。面板提示词要求 Agent 不自动保存原稿、不关闭主人文档。
- **没有 OS 级只读保护**：只要 Agent 或脚本拿到文档 id，动作就能修改活动文档。重要作品请先另存副本或自行保留 Photoshop 历史。Token 也挡不住同一 Windows 账户下能读取用户目录的本地程序；这是本地工具，不是多用户沙箱。

## 限制与需要手动确认的步骤

- Photoshop 必须正在运行且可交互；不能无人值守运行在服务器上。
- 仅验证 Windows 11 + Photoshop 2025 26.8.0；未验证 macOS、CC 旧版、Photoshop Beta。
- 颜色参数是 RGB hex；示例在 RGB/8/sRGB 下验证。CMYK、16/32 位、印刷色彩和专色需要主人检查。
- 只直接支持像素图层的填色/换背景。文字、形状、智能对象需要 `rasterize:true`，会丢失可编辑性，Agent 必须先征得主人同意。
- 多图层换背景依赖背景层名称或显式层名；图层被锁定、隐藏或在组里时可能失败，需要先解锁/选择正确层。
- `select-subject` 对纯色或合成图测试通过；真实照片的发丝、透明玻璃、烟雾等边缘需要“选择并遮住”人工精修。
- 生成式填充、移除工具、神经滤镜、Camera Raw 等依赖登录/模型/UI 的功能没有内置自动化；请在 Photoshop 界面里手动确认，或编写自定义 JSX 并自行承担兼容性。
- 撤销/历史回退不暴露为 bridge 动作；直接用 Photoshop 的 `Ctrl+Z`/历史面板，或在副本上操作。
- 面板自然语言理解依赖 DSH Agent 的可用性与模型；离线时面板不可用。内置动作本身是确定性的。
- 安装脚本针对当前 DSH desktop profile 结构编写；DSH 升级若更改 profile 依赖字段，需要调整 `scripts/add-profile-dep.mjs`。

## 排错

| 现象 | 处理 |
| --- | --- |
| 面板找不到 | 确认 `%APPDATA%\Adobe\CEP\extensions\com.pschat.panel` 存在；重启 Photoshop；菜单是 `窗口 > 扩展(旧版) > PS Chat` |
| 面板空白/加载慢 | 首次异步识别文档需要几百毫秒到两秒；仍空白则看 `%USERPROFILE%\.ps-chat\panel.log` 或重启 Photoshop。确认 `manifest.xml` 无 `StartOn` |
| 面板显示后端离线 | 重启 DSH；运行 `check.ps1`；访问 `http://127.0.0.1:17899/health` |
| `Photoshop COM is not reachable` | Photoshop 没开、用了不同权限、或在不同桌面会话；先手动启动 Photoshop，再 `ping` |
| `Active document id mismatch` | 文档已切换；重新 `state`，让 Agent 用新 id 或切回原文档 |
| `Invalid JSON primitive: D.` | 不要用 `-ParamsJson` 传带引号/中文/Windows 路径的 JSON；改用 `-ParamsFile`，UTF-8 无 BOM |
| `Unknown command 'replace-background'` | 漏了 `run`：正确格式 `ps.ps1 run replace-background` |
| `Action must be a plain action name` | 动作名不能带路径；自定义脚本用 `jsx -ScriptPath <file>` |
| `Layer not found` | 先用 `state` 看精确层名（注意空格/中文/组）；或指定 `mode:subject`（单层图） |
| `Target layer ... not a pixel layer` | 换像素层，或在主人同意后 `rasterize:true` |
| `Output exists` | 确认路径，必要时 `overwrite:true` |
| COM 报 `0x8001010A` / `RPC_E_SERVERCALL_RETRYLATER` | 有模态弹窗阻塞 Photoshop；先关闭弹窗；可加大 `-RetryCount`/`-RetryDelayMs` |
| PowerShell 执行策略拦截 | 用 `ps.cmd`，或 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File ...` |
| 安装后依赖/插件没加载 | 重启 DSH；检查 profile `node_modules\dsh-ps-chat-host` junction 和 `dsh.profile.bundles`；重新运行 `install.ps1` |
| 面板历史串项目 | 确认文档已保存为不同路径；未保存文档按启动次数+文档 id 隔离。旧 `panel-history.json` 只读存档，不会被修改 |

更多日志位置：

- 面板日志：`%USERPROFILE%\.ps-chat\panel.log`
- Bridge 最近一次结果：`%LOCALAPPDATA%\ps-chat\bridge\last-run.json`
- Bridge 历史（最多 500 条）：`%LOCALAPPDATA%\ps-chat\bridge\history.jsonl`

## 卸载

关闭 Photoshop 和 DSH 后：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1
```

默认移除 CEP 面板、profile 依赖、bridge 副本、skill 和环境变量；保留 `~/.ps-chat` 与 `%LOCALAPPDATA%\ps-chat` 里的历史与 token。要同时清除数据：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1 -RemoveData
```

卸载脚本只会删除上述两个固定数据目录，不会把源码目录当成数据删除。源码 checkout 始终保留。

## 开发与适配

- 修改 CEP 面板后重新运行 `install.ps1`，或在开发时用 Photoshop 的 CEP 调试工具；当前 `manifest.xml` 允许 Node.js 和 mixed-context，仅用于本地面板。
- 修改 bridge 动作后，可以把 `bridge/` 当作独立工具使用，不必安装面板。
- 新增动作：在 `bridge/actions/` 放一个 `*.jsx` 文件，确保首行有 `#include "../lib/psbridge.jsxinc"`，读取 `PSB_ARGS`，成功/失败都返回 `PSB.json(...)`；然后会自动出现在 `actions` 和 `run <name>` 中。
- 如果 DSH 插件的加载方式变化，检查 `scripts/mount-profile.ps1` 与 `scripts/add-profile-dep.mjs`；本仓库的插件是 Cordis host 插件，不是独立 HTTP 服务。
- 没有提交构建产物或用户素材。测试图片由 `bridge/tests/create-sample.jsx` 在 Photoshop 中即时合成。

## License

MIT © 2026 youmi16
