/**
 * B32：代码未设置 AI_REQUIRE_SIGNED_HEADERS 时仍回退 false。
 * PM2 示例强制 true 在 tests/ops/production-pm2-signed-headers.test.js（UT-B32-01）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('B32 签名默认关闭', () => {
  it('UT-B32-02: ai-guard 未设置环境变量时仍回退 false', () => {
    const src = fs.readFileSync(path.join(root, 'backend/src/security/ai-guard.js'), 'utf8');
    assert.match(src, /AI_REQUIRE_SIGNED_HEADERS\s*\?\?\s*'false'/);
  });
});
