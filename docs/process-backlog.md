# 流程待办队列

日修和周扫描自身的失败用这份队列，不占用 `docs/backlog.md` 的业务名额。

`scripts/automation/process-decide-cron.sh` 只允许改本文件：把重复出现的原因对应行的优先级改小，或追加 `assist` 行，或写入待决。它不改 `daily-fix.sh`、`weekly-scan.sh` 和合并脚本。

流程项要变成日修能做的 `auto`，必须先有「做 / 不做 / residual」，再由人改分级（或走与业务队列相同的 `split-item` 双评拆条）。日修只有带 `--queue process` 时才读本文件。

全局飞轮（含本队列与邮件防静默）见 [`automation-harness.md`](automation-harness.md)。

**优先级**：正整数，越小越先做，步长 10。`done` / `split` 留空。调整优先级只改数字，不挪行。

---

## 待决

> 次数没有下降、或还不能冻契约时写在这里。日修不读本节。


| ID | 提出日 | 角色 | 问题 | 推荐 |
| --- | --- | --- | --- | --- |

---

## 队列表

| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |
| --- | -- | --- | ---- | --- | --- | ---- | -- |

---

## 契约冻结

日修 `--queue process` 时对照对应 `### ID`。未写「做 / 不做 / residual」的项不得标 `auto`。

---

## 修订记录

| 日期 | 说明 |
| --- | -- |
| 2026-11-17 | 建立流程队列。定时任务只改本文件的优先级或追加 assist / 待决。 |
| 2026-11-26 | 事故记在修订记录，不占队列表编号：S22–S25 四条日修 PR 同时改队列表，人工解决冲突把 S22 从 done 写回 todo，2026-11-26 又提交了 S22（PR #103）。处理见 automation-harness.md §3.5。 |
| 2026-11-29 | 事故：2026-11-27 收回队列表时提交被 pre-commit 取消，暂存的 `docs/backlog.md` 留到次日变成 `dirty_worktree`；当天 reason `backlog_reconcile_failed` 不在发信名单。收回失败必须还原该文件并发信，脏路径写入 `❌ 脏路径`。 |
