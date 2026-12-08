# DAILY BRIEF // SOFTWARE

底特律决策壳 + 真实信源抓取 + 可选飞书定时播报。

## 做什么

1. `sources.config.json` 定义信源（默认科技/AI 套餐）
2. `npm run build:brief` 抓取并生成：
   - `data/brief.json`（给前端）
   - `data/report.html`（单页报告）
3. 打开前端读报 → 议题确认 → 行动 / 证据篮 / 知识图谱
4. 可选：设定播报时间，由 GitHub Actions 到点推飞书云文档

## 快速开始

```powershell
npm run build:brief
npm run serve
```

打开 http://localhost:5177

### Cloudflare Pages（静态托管）

只托管前端 + `data/` 快照，**不含**本机桥 `/api/*`（播报保存、KG 派单需本机 `npm run serve`）。

```powershell
npx wrangler login
npm run pages:deploy
```

项目名默认 `buye-daily-brief`。部署后在 Cloudflare 控制台看 `*.pages.dev` 链接。

可选：复制 `.env.example` 为 `.env.local`。

| 变量 | 必填？ | 作用 |
|------|--------|------|
| `DEEPSEEK_API_KEY` | 否 | 有则板块导语更像编辑摘要；没有则用标题拼接（前端不展示缺 Key 提示） |
| `FIRECRAWL_API_KEY` / `XCRAWL_API_KEY` | 否 | 阅读壳抓正文的云备援 |
| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 推飞书时要 | 创建飞书云文档 |
| `FEISHU_FOLDER_TOKEN` | 否 | 指定文件夹；空则用应用空间 + 可读链接 |
| `FEISHU_LINK_SHARE` | 否 | 默认 `anyone_readable`（链接可读）；设 `off` 则不公开分享 |
| `HOST` | 否 | `npm run serve` 绑定地址，默认 `127.0.0.1`（勿随意改成 `0.0.0.0`） |

## 飞书定时播报（给开发者）

- 前端「播报时间台」只负责选时刻、开关，写入 `data/schedule.json`
- Actions 工作流每 15 分钟巡检一次（`broadcast:check`）；落在设定时刻窗口内才 `build:brief` + 推飞书
- 也可用仓库 Variables：`BROADCAST_AT` / `REPORT_TZ` / `BROADCAST_ENABLED` 覆盖
- Secrets：`FEISHU_APP_ID` / `FEISHU_APP_SECRET` / 可选 `FEISHU_FOLDER_TOKEN`
- 工作流：`.github/workflows/daily-feishu-brief.yml`
- 本机试推：`npm run day:feishu`；干跑：`npm run brief:feishu:dry`
- **安全：** 默认推送会开「任何人可读」链接便于手机打开；若日报含敏感内容，在 `.env.local` 设 `FEISHU_LINK_SHARE=off`。本机 `npm run serve` 默认只监听本机回环，写接口无鉴权，不要暴露到公网/局域网。

**播报开关在前端的含义（用户可见文案已简化）：**

- **已开启**：到点会推
- **已关闭**：即使到点也不推
- **时区**：按哪个地区的本地钟点计算「每天几点」

## 信源说明

- Hugging Face Blog 默认 `enabled: false`（部分网络连不上 `huggingface.co`）；能通时可自行打开
- 某源失败可跳过，只要至少 1 个源成功即可出报

## Agent 安装

见 [INSTALL_AGENT.md](INSTALL_AGENT.md)

## 套餐

| 命令 | 含义 |
|------|------|
| `npm run build:brief` | 默认 `tech-ai` |
| `npm run build:brief:tech` | 只要科技/AI |
| `node scripts/build-brief.mjs --package all` | 启用配置里所有 enabled 源 |
| `npm run day:feishu` | 生成 brief 并推飞书 |
| `npm run day:feishu:gated` | 先过播报门闩再推 |
