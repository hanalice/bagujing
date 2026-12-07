# 依赖漏洞升级策略

> 状态：决议已定（2026-12-01）。分拣脚本是 [`scripts/automation/pick-vulnerability-upgrade.sh`](../scripts/automation/pick-vulnerability-upgrade.sh)，挂在日修 cron 收回队列表之后、领取任务之前。不要把月报整表抄进 `docs/backlog.md`。
>
> 扫描怎么跑、滚动 PR 怎么开，见 [dependency-vulnerability-scanning.md](dependency-vulnerability-scanning.md)。本页只规定月报合进 `main` 之后，怎样一条一条进入日修。

## 1. 不变量

- 每月 OSV-Scanner 只覆盖 [`vulnerability-report.md`](vulnerability-report.md)。扫描器不改 `docs/backlog.md`，不升级依赖，不让 `qa.yml` 因漏洞失败。
- 分支 `chore/vulnerability-report` 由人合并。`merge-remote-prs.sh` 不自动合这条分支，合并前不在这条 PR 里升级依赖。
- 公告清单留在月报里。队列表同时最多 **1** 条来源为 `osv` 的 `todo` 或 `waiting_ack`。
- 与 `docs/backlog.md` 的 E1 一致：不把 OSV 接进 `qa.yml`，扫描器不写队列。
- 若人以旁支（非 `auto-fix/v*`）合入升级，日修 cron 会跑 [`close-queue-from-merged-prs.sh`](../scripts/automation/close-queue-from-merged-prs.sh)：按任务列包名匹配已合 PR 标题后写「ID 完成」并改 `done`。旁支标题请带上包名与目标版本（如 `proxy-addr` / `2.0.8`），或在标题写 `[V1]`。

## 2. 一条日修修什么

单位是「一个锁文件里的一个目标包」，不是一条 GHSA。同一包多条公告合成一条，目标版本取能消掉这些公告的最低修补版本。

目标包自己的依赖可以在同一条里跟着动。验收时锁文件 diff 里变动的包必须是目标包，或它升级前依赖树上的包。出现树外的包，这一条失败，不扩大升级范围，不另开队列项去收那些子包。

父级范围装不进修补版本的，不进自动日修。典型情况是修补版跨了主版本，而多个父级都声明着旧的主版本。要修它必须先改父级或手写 override，继续留在月报里，按下面的收益顺序等人拆。

## 3. 怎么挑，为什么是这个包

分两步。好修、闭包小，只决定机器能不能动手，不把高 CVSS 往后排。

**第一步，能不能落地。** 修补版本与当前版本同一主版本，且现有 `package.json` 的范围装得下。直接依赖看本包的 range；传递依赖看父级 range 是否已经允许这个版本。过不了的，无论 CVSS 多高，都不进自动日修。

**第二步，能落地的按收益排。**

1. 该包在本份月报里的最高 CVSS 更高的优先。CVSS 量的是公告严重程度，不是本仓库里一定会执行到。
2. 同一 CVSS 档：运行时直接依赖，然后是运行时传递依赖，然后是只在安装或开发时出现的包。
3. 仍相同：闭包更小的优先（锁文件里预计会动的包更少）。闭包大小写进任务说明，不作为把更高 CVSS 推迟的理由。

任务列必须写明：包名、锁文件、当前版本、目标版本、最高 CVSS、直接还是传递、运行时还是安装/开发、父级是谁、闭包里允许跟着动的包、为什么本轮是它。

优先级取队列表里已有正整数的最大值再加 10，因此排在已经登记的产品项后面。修订记录写上这份月报文件的 git blob，同一份报告不重复分拣。队列里已有 `osv` 的 `todo` 或 `waiting_ack` 时，本次不新开。

## 4. 影响面和风险

不另打分数，写在任务里。`risk` 一律 `high`：日修只开 Draft，人手合，不自动合。

| 位置 | 影响面 | 日修 |
| --- | --- | --- |
| 运行时直接依赖 | 调用该库的线上路径（例如前端 HTTP） | 能落地则 `auto`+`high` |
| 运行时传递依赖 | 父级那条运行路径（例如经 express 的请求 IP） | 父级范围允许则 `auto`+`high` |
| 安装期或开发依赖 | 安装或工具链，不是请求路径 | 能落地才 `auto`+`high`；跨主版本则不进日修 |

契约冻结为：只把该目标包升到目标版本，子依赖仅限其升级前的依赖树；跑 `./scripts/qa-report.sh`。不改业务代码，不跨主版本，不改 `qa.yml` 和月扫工作流。

## 5. 失败与回滚

日修在合入前门禁失败：`main` 不变，分支留下。人只处理这一个包，不得改去升别的包。

Draft 不合就关掉。合进 `main` 之后要撤回，就 revert 那一次只含 `package.json` / `package-lock.json` 的提交，再部署旧产物。没有数据迁移。已经部署的实例不会自动回到旧锁文件，要人发这一版。

下一次月报里该包的公告应消失。还在就对照锁文件里的版本和目标版本复查，不另开第二条。

## 6. 人兜底

不新造通知通道。

| 情况 | 动作 |
| --- | --- |
| 没有能落地的包 | 只写日志，不发信 |
| 已有一条 `osv` 的 `todo` 或 `waiting_ack` | 跳过，不发信 |
| 门禁失败 | 现有 `qa_failed` 邮件 |
| Draft 待合 | 现有 `waiting_ack` 邮件：值得合就合，否则关掉 |

分拣由 [`scripts/automation/pick-vulnerability-upgrade.sh`](../scripts/automation/pick-vulnerability-upgrade.sh) 挂在日修 cron 里「收回队列表」之后、「领取任务」之前。没有能落地的包只写日志。候选粒度是「一个锁文件里的一个当前版本」：同一包的两个安装版本目标版本不同，不能合成一条。只接受同一主版本的正式修补版。解析到该安装版本的每个父级 range 都要装得下。未分级 CVSS 排在任何数字分数之后。

## 7. 2026-11-01 月报上的判定

当时报告共 202 条（严重 1、高危 73）。下面是用本策略得出的例子，不是永久排序。

- `proxy-addr`：严重，CVSS 9.1，`2.0.7` → `2.0.8`。`express@5.2.1` 声明 `^2.0.7`，补丁在范围内。能落地，且 CVSS 最高，排在能落地队列的第一。
- 前端 `axios`：直接依赖 `^1.13.2`，锁文件 `1.13.4`，修补版 `1.16.0` 仍在 `1.x`。自身依赖 `follow-redirects`、`form-data`、`proxy-from-env`，这三只允许作为闭包跟着动。收益低于 `proxy-addr` 的 9.1，高于一堆 CVSS 7.5 的开发依赖。
- `tar`：`6.2.1`，修补版在 `7.x`。`sqlite3`、`node-gyp`、`cacache` 都声明 `^6`。高 CVSS 也不进自动日修。

## 8. 修订记录

| 日期 | 说明 |
| --- | --- |
| 2026-12-01 | 决议：按包而不是按公告；闭包可随目标包动，父级装不进则不进日修；能落地的按最高 CVSS 再按运行路径排序；同时只入队 1 条 `auto`+`high`；失败不改 `main`，合入后靠 revert 回滚；邮件沿用 `qa_failed` / `waiting_ack` |
| 2026-12-01 | 分拣落地为 `pick-vulnerability-upgrade.sh`：按锁文件中的当前版本合并；只收同主版本正式修补；父级 range 都要装得下；未分级 CVSS 靠后 |
