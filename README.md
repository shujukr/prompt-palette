# 提示词速插（PromptPalette）

桌面常驻的提示词速插工具。全局热键呼出搜索面板，选中后通过「剪贴板 + 模拟粘贴」把提示词插入任意前台应用——Cursor、Cline、Claude、ChatGPT 桌面版、浏览器、记事本都通用。

## 下载

到 [Releases](https://github.com/shujukr/prompt-palette/releases) 下载：

| 文件 | 用途 |
| --- | --- |
| `PromptPalette-*-win32-x64.zip` | 桌面版，解压后双击 `PromptPalette.exe`，无需安装 |
| `prompt-palette-vscode.vsix` | VS Code / Cursor / Windsurf / Trae 侧边栏扩展 |

> 程序未做代码签名，首次运行可能被 SmartScreen 拦截：点「更多信息 → 仍要运行」。

![搜索插入](docs/screenshots/search.png)

| 管理视图 | 变量表单 |
| --- | --- |
| ![管理](docs/screenshots/manage.png) | ![变量](docs/screenshots/variables.png) |

![技能触发词](docs/screenshots/skills.png)

## 功能

- 托盘常驻，`Ctrl+Alt+P` 呼出搜索，`Ctrl+Alt+S` 保存剪贴板内容
- 模糊搜索、分组筛选、置顶、按使用次数排序
- 插入后焦点还给原窗口，只插入不发送，可继续编辑
- 完整备份并还原剪贴板：文本、图片、文件列表
- `{{变量}}` 占位符，插入前弹出表单；`{{选中内容}}` 可读取当前选区
- 技能触发词：扫描本机已安装的 Agent Skills，按技能名或触发词搜索，一键插入触发句
- 一键导出 Cursor / Claude Code / Cline 原生命令，或备份为 JSON / Markdown
- VS Code 系编辑器（Cursor、Windsurf、Trae）侧边栏扩展，共用同一份数据

## 技能触发词

Agent 装了很多 skill，但经常想不起该用哪个、触发词怎么写。插件会把本机 skill 扫进来，搜索「技能名 / 触发条件」即可插入一句：

```text
使用 airtable-cli skill：the task involves Airtable data or the user mentions airtable-mcp, bases, tables, records, or fields
```

扫描范围：

| 目录 | 说明 |
| --- | --- |
| `~/.codex/skills` | Codex 用户技能（含 `.system` 内置技能） |
| `~/.codex/plugins/cache/*/*/*/skills` | 插件市场安装的技能 |
| `~/.claude/skills`、`~/.cursor/skills`、`~/.windsurf/skills` | 其它 Agent，存在才扫描 |

`magpie-skills/.skills` 这类目录里是指向 `~/.config/magpie/library/skills` 的符号链接，扫描会跟随链接，并用真实文件覆盖顶层的「指针」SKILL.md，保证描述准确。

触发词来自 `SKILL.md` frontmatter 的 `description`，识别 `TRIGGER when`、`Use when(ever)`、`Trigger on`、`当用户…` 等写法；`DO NOT TRIGGER` 段会被排除，括号里的 `e.g.` 不会被误判成句末。

操作：`Enter` 插入触发句，`Ctrl+Enter` 存为提示词（分组「技能」），`Ctrl+O` 打开 SKILL.md，「重新扫描」强制刷新（默认缓存 30 秒）。自定义目录用环境变量 `PROMPTPALETTE_SKILL_ROOTS`（`;` 分隔）。

## 为什么不用浏览器扩展

Cursor / Cline 的聊天框在 Webview 里，Claude、ChatGPT 桌面版是 Electron 应用。VS Code 扩展 API 拿不到其它扩展的 Webview DOM，浏览器扩展更碰不到桌面应用。唯一可靠的通用路径是系统层：记录前台窗口 → 写入剪贴板 → 模拟 `Ctrl+V` → 还原剪贴板。

## 目录结构

```
src/                  Electron 主进程、预加载、存储、导出
renderer/             搜索 / 技能 / 管理 / 设置界面（原生 HTML/CSS/JS）
native/               C# 原生辅助程序（前台窗口、SendInput、剪贴板快照）
scripts/              图标生成、helper 编译、打包、插入链路测试
resources/helper/     编译产物 PromptPaletteHelper.exe
vscode-extension/     VS Code 系编辑器侧边栏扩展（含技能视图）
```

## 开发

```powershell
# 1) 编译原生辅助程序
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-helper.ps1

# 2) 生成图标
node scripts/make-icons.js

# 3) 运行
npx electron .
```

调试用启动参数：

- `--show` / `--show=search|manage|save`：启动后直接呼出面板
- `--pp-debug`：输出主进程日志
- `--pp-shot=路径`：截图面板到文件（配合 `--pp-js=<base64>` 注入操作）
- `--smoke-test`：检查热键、helper、数据文件后退出

## 打包

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package.ps1
```

默认输出到 `D:\PromptPalette\PromptPalette-win32-x64\PromptPalette.exe`，可用 `-OutDir` 覆盖。

## 数据

提示词存放在 `D:\PromptPalette\data\prompts.json`（D 盘不可写时回退到程序目录或 `%APPDATA%`）。实际位置会写入：

```
%APPDATA%\PromptPalette\location.json
```

VS Code 扩展通过这个指针文件定位同一份数据，两边改动实时互通。

## 安装与使用

**桌面工具**：从 Release 解压即用；或本地运行 `scripts/package.ps1 -Zip` 自行打包，产物在 `dist/`。

**VS Code 扩展**：

```powershell
cd vscode-extension
npx @vscode/vsce package
code --install-extension prompt-palette-vscode-0.1.0.vsix
```

Cursor / Windsurf / Trae 用各自的命令行安装同名 `.vsix` 即可。扩展通过 `%APPDATA%\PromptPalette\location.json` 自动定位数据文件，也可以在设置里手动指定 `promptPalette.dataFile`。

## 发布

工作流在 `.github/workflows/release.yml`，推送 `v*` 标签时自动构建并创建 Release：

```powershell
npm version patch --no-git-tag-version   # 或手动改 package.json 版本号
git commit -am "chore: release v0.1.1"
git tag v0.1.1
git push origin main --tags
```

也可以在 Actions 页面手动触发 `Build & Release`，并填写版本号。

## 已验证行为

两个 C# 测试程序都是自建 WinForms 窗口作目标，因此能直接读回文本框内容，而不是只看「粘贴成功」：

- `native/InsertTest.cs`：校验焦点切回、中文插入、文本剪贴板还原、图片剪贴板还原。
- `native/HotkeyE2E.cs`：完整链路——模拟 `Ctrl+Alt+P` 呼出面板 → 回车插入 → 校验目标文本与剪贴板。

> 运行前把目标提示词置顶，确保它是列表第一项（`HotkeyE2E` 按回车时选中的就是第一项）。

```powershell
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

& $csc /target:winexe /out:InsertTest.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll native/InsertTest.cs
.\InsertTest.exe .\resources\helper\PromptPaletteHelper.exe
.\InsertTest.exe .\resources\helper\PromptPaletteHelper.exe --image

& $csc /target:winexe /out:HotkeyE2E.exe /reference:System.Windows.Forms.dll /reference:System.Drawing.dll native/HotkeyE2E.cs
.\HotkeyE2E.exe   # 先启动应用，再运行
```

`HotkeyE2E` 依赖列表首条是无变量的提示词（它会直接回车插入）；若首条带 `{{变量}}`，会弹出变量表单而不是直接插入。

## 已知限制

- 部分应用拦截模拟按键时，可在设置里切换「逐字模拟输入」兜底。
- 极少数窗口限制 `SetForegroundWindow`，失败时会提示「已写入剪贴板，请手动 Ctrl+V」。
- Linux Wayland 未支持；macOS 需单独适配辅助功能权限。
- 模拟键盘输入可能被个别安全软件误报，正式分发建议做代码签名。

## 许可

[MIT](LICENSE)

## 实现要点

- **前台窗口记录**：呼出面板前先 `GetForegroundWindow()`，面板只插入、不发送，插入后焦点还给原窗口。
- **Windows 前台锁**：`SetForegroundWindow` 在后台进程里常被拒绝，helper 用「模拟 ALT + AttachThreadInput + SetWindowPos」组合解锁，并轮询确认。
- **面板拿不到键盘**：Electron 的 `showInactive()` 会让窗口看似置顶却收不到输入，改用 `show()` + `app.focus({ steal: true })` 并在短时间内重复聚焦。
- **剪贴板还原**：helper 逐格式快照（文本、位图、文件列表等），粘贴后按原格式写回；失败时清空，避免把提示词正文留在剪贴板。
- **插入方式**：默认剪贴板粘贴；设置里可切换为 `SendInput` Unicode 逐字输入兜底。
- **数据共用**：桌面工具把数据位置写到 `%APPDATA%\PromptPalette\location.json`，VS Code 扩展读取同一指针，实现双向同步。
