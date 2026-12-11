# 哲人帝国 6767 · The Last Days of the Empire（GM 控制台 & 公共投屏系统）

专为哲学桌面推演游戏 **《哲人帝国 6767（The Last Days of the Empire）》** 打造的纯静态 GM 进度管理、自动化结算与全流程主持指引 Web 应用。

- **GM 控制台**：[`https://dbdangyi.github.io/philosopher-empire-6767/`](https://dbdangyi.github.io/philosopher-empire-6767/)
- **玩家公共投屏页（零剧透）**：[`https://dbdangyi.github.io/philosopher-empire-6767/public.html`](https://dbdangyi.github.io/philosopher-empire-6767/public.html)
- **玩家独立客户端（手机扫码直连）**：[`https://dbdangyi.github.io/philosopher-empire-6767/player.html`](https://dbdangyi.github.io/philosopher-empire-6767/player.html)

## 核心功能

1. **全流程状态机与自动化结算**：完整覆盖 `开局准备 → 夜晚暗杀 → 黎明播报 → 地点探索（附4） → 资源与技能结算（附3） → 议会讨论与处决` 循环。
2. **精确边界规则防错**：
   - 第 1 轮首夜自动禁刀提示；
   - 同一目标单晚被使用 `>= 2` 枚防御令牌自动过载失效；
   - Putnam【Functional Protection】免疫夜晚暗杀且不受防御系统短路影响；
   - 实验室大失败【培养舱轻微泄漏】自动增减 Plato 进度并标记辐射禁技，支持 Searle【中文房间】逆转；
   - 军事区大失败【防御系统短路】标记当晚不可受令牌保护；
   - Eccles【意识震荡】封锁自由卫队下一轮探索与投票；
   - Super-Spartan 首次抵御 2 证据查验，但不免疫 Jackson【Knowledge Argument】。
3. **双屏实时同步与防窥模式**：通过 `BroadcastChannel` 与 `localStorage` 将公开进展实时投屏至 `public.html`，GM 主屏一键开启身份模糊防窥。
4. **线下辅助工具**：内置【附3 资源申请表】【附4 探索表】A4 打印排版、全套 18 张人物卡与心灵哲学词典、JSON 存档导入导出及 Markdown 战报导出。

## 本地运行与测试

```bash
# 运行规则回归测试
node tests/verify_engine.mjs
```
