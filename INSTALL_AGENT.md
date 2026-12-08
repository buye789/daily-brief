# 复制给 Agent 的安装口令（阶段 1 MVP）

把下面整段发给 Cursor / Claude Code：

---

请帮我安装并跑通 `detroit-daily-demo` 日报 MVP（Fork 后的仓库也可）。

目标：
1. 用 Node 20+ 在本项目执行 `npm run build:brief`
2. 生成 `data/brief.json` 与 `data/report.html`
3. 启动 `npm run serve`，打开 http://localhost:5177 查看底特律前端是否显示 LIVE DATA
4. 在「议题确认」页先勾选 1 条或多条条目：单条可打开原文；多条可多窗口打开，或合并/拆分 Agent 提示词
5. 若存在 DeepSeek / Firecrawl / XCrawl Key，写入**本机** `.env.local`（只参考 `.env.example` 的变量名，不要写死进代码或提交 git）
6. 可选：`npm run fetch:articles` 抓阅读壳正文（本地 Readability 优先；云 Key 仅作额度互备）
7. **飞书日报（Agent 必须主动配好）**：加载并遵循仓库 skill `.cursor/skills/detroit-feishu-brief/SKILL.md`。向用户要齐 `FEISHU_APP_ID` / `FEISHU_APP_SECRET`（`FEISHU_FOLDER_TOKEN` 可选），写入 `.env.local`，引导开通 docx/云空间权限并发布；跑通 `npm run brief:feishu`（或 `day:feishu`），把生成的 `https://feishu.cn/docx/...` 链接交给用户。文件夹加不上应用协作者时，允许脚本回退到应用空间 + 链接可读，仍算验收通过。

约束：
- API Key 一律放用户自己的 `.env.local` 或 CI Secrets，禁止硬编码、禁止提交仓库
- 某信源失败可跳过，只要至少 1 个源成功即可
- 验收：前端顶栏日期为今天；板块按信源分开；决策页必须先选条目再行动；飞书至少成功推送一次并给出可打开链接

Fork 场景补充：
- 用户 Fork 后仍使用仓库内的前端（index.html）+ 本安装口令 / Skill
- 每位用户自己申请并填写 Key；作者仓库不提供、不内置任何云抓取密钥
- 定时生成可改走用户自己的 GitHub Actions；前端继续读取 `data/brief.json`
- 飞书：本地 `npm run day:feishu`，或启用 `.github/workflows/daily-feishu-brief.yml`（Secrets：`FEISHU_APP_ID` / `FEISHU_APP_SECRET` / 可选 `FEISHU_FOLDER_TOKEN`）
- 安全提醒：默认飞书推送会开「任何人可读」链接；敏感内容设 `FEISHU_LINK_SHARE=off`。`npm run serve` 默认只绑 `127.0.0.1`，不要改成对外监听

---

## 人手工最短步骤

```powershell
cd detroit-daily-demo
copy .env.example .env.local
# 可选（用户自己的 Key，勿提交）：
# DEEPSEEK_API_KEY / FIRECRAWL_API_KEY / XCRAWL_API_KEY
npm run build:brief
npm run fetch:articles
npm run serve
```

浏览器打开：
- 决策壳：http://localhost:5177
- 静态报告：http://localhost:5177/data/report.html

## 飞书云文档推送（脚本 + 定时，不经聊天 Agent）

1. 飞书开放平台建企业自建应用，开通云文档/云空间写权限；把应用加入目标文件夹协作者。
2. `.env.local` 填写：
   - `FEISHU_APP_ID` / `FEISHU_APP_SECRET`
   - `FEISHU_FOLDER_TOKEN`（文件夹链接 `folder/` 后的 token）
3. 本地试跑：
   - `npm run brief:feishu:dry` → 只写 `data/brief-feishu.md`
   - `npm run day:feishu` → 生成 brief 并创建飞书 docx（手机可读）
4. 自定义播报时间（前端）：`npm run serve` → BOOT → **播报时间台 · TX** → 拨时刻 → ARM BROADCAST（写入 `data/schedule.json`）
5. 定时任选其一：
   - **GitHub Actions**：Secrets 同上；workflow 每 15 分钟巡检，由 `schedule.json` / Variables `BROADCAST_AT` 决定是否推送（也可手动 Run）
   - **Windows 计划任务**：执行 `npm run day:feishu:gated`（工作目录为本仓库）
