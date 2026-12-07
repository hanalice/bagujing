/**
 * 已合 PR 销账：按分支/标题 ID 或 osv 包名匹配后写「ID 完成」。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClosures,
  extractIdsFromPr,
  parseOsvTask,
  planClosures,
  prMatchesOsvPackage,
} from '../../../scripts/automation/close-queue-from-merged-prs.js';

function doc(queueRows, revisionRows = ['| 2026-12-01 | 基线 |']) {
  return [
    '# 队列',
    '',
    '## 队列表',
    '',
    '| ID | 类型 | 来源 | 分级 | 状态 | 优先级 | risk | 任务 |',
    '| --- | -- | --- | ---- | --- | --- | ---- | -- |',
    ...queueRows,
    '',
    '## 修订记录',
    '',
    '| 日期 | 说明 |',
    '| --- | -- |',
    ...revisionRows,
    '',
  ].join('\n');
}

describe('close-queue-from-merged-prs', () => {
  it('UT-CLOSE-MERGED-01: 从 auto 分支与标题方括号提取 ID', () => {
    assert.deepEqual(
      extractIdsFromPr({
        headRefName: 'auto-fix/v1-20261206',
        title: 'fix(deps): [osv][V1] 升级 proxy-addr',
      }).sort(),
      ['V1'],
    );
    assert.deepEqual(
      extractIdsFromPr({
        headRefName: 'auto-feat/s27-20261205',
        title: 'feat(answer): [S27] 缓存',
      }).sort(),
      ['S27'],
    );
  });

  it('UT-CLOSE-MERGED-02: 解析 osv 任务列的包名与目标版本', () => {
    const pkg = parseOsvTask(
      '升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8；最高 CVSS 9.1',
    );
    assert.deepEqual(pkg, { name: 'proxy-addr', current: '2.0.7', target: '2.0.8' });
  });

  it('UT-CLOSE-MERGED-03: 旁支标题含包名与目标版本即可匹配', () => {
    assert.equal(
      prMatchesOsvPackage(
        { title: 'fix(backend): 将 proxy-addr 升到 2.0.8', files: [{ path: 'backend/package-lock.json' }] },
        { name: 'proxy-addr', target: '2.0.8' },
      ),
      true,
    );
    assert.equal(
      prMatchesOsvPackage(
        { title: 'docs: 提到 proxy-addr 2.0.8 但不升级', files: [{ path: 'docs/readme.md' }] },
        { name: 'proxy-addr', target: '2.0.8' },
      ),
      false,
    );
  });

  it('UT-CLOSE-MERGED-04: 无 ID 旁支按 osv 包名计划销账', () => {
    const backlog = doc([
      '| V1 | fix | osv | auto | todo | 150 | high | 升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8；最高 CVSS 9.1 |',
      '| S28 | feat | scan | auto | todo | 160 | high | 页头 |',
    ]);
    const planned = planClosures(backlog, [
      {
        number: 120,
        headRefName: 'fix/proxy-addr-2.0.8',
        title: 'fix(backend): 将 proxy-addr 升到 2.0.8',
        body: '',
        files: [{ path: 'backend/package-lock.json' }],
      },
    ]);
    assert.equal(planned.length, 1);
    assert.equal(planned[0].id, 'V1');
    assert.equal(planned[0].prNumber, 120);
    assert.match(planned[0].reason, /osv-package:proxy-addr/);
  });

  it('UT-CLOSE-MERGED-05: 写入 done 与「ID 完成」修订行', () => {
    const backlog = doc([
      '| V1 | fix | osv | auto | todo | 150 | high | 升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8 |',
    ]);
    const { text, changed } = applyClosures(
      backlog,
      [{ id: 'V1', prNumber: 120, task: '升级 proxy-addr' }],
      '2026-12-07',
    );
    assert.equal(changed, true);
    assert.match(text, /\|\s*V1\s*\|[\s\S]*?\|\s*done\s*\|/);
    assert.match(text, /V1 完成：升级 proxy-addr（PR #120 已合入）/);
  });

  it('UT-CLOSE-MERGED-06: 已有完成记录则不再计划', () => {
    const backlog = doc(
      ['| V1 | fix | osv | auto | todo | 150 | high | 升级 backend/package-lock.json 的 proxy-addr 2.0.7→2.0.8 |'],
      ['| 2026-12-07 | V1 完成：升级 proxy-addr（PR #120 已合入） |'],
    );
    const planned = planClosures(backlog, [
      {
        number: 120,
        headRefName: 'fix/proxy-addr-2.0.8',
        title: 'fix(backend): 将 proxy-addr 升到 2.0.8',
        files: [{ path: 'backend/package-lock.json' }],
      },
    ]);
    assert.equal(planned.length, 0);
  });

  it('UT-CLOSE-MERGED-07: auto 分支手合 waiting_ack 可销账', () => {
    const backlog = doc([
      '| E16 | feat | gate | auto | waiting_ack | 20 | high | PR 覆盖率门禁 |',
    ]);
    const planned = planClosures(backlog, [
      {
        number: 124,
        headRefName: 'auto-feat/e16-20261203',
        title: 'feat(qa): [gate][E16] 覆盖率',
        body: '',
      },
    ]);
    assert.equal(planned.length, 1);
    assert.equal(planned[0].id, 'E16');
  });
});
