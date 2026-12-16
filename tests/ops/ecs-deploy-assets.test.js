/**
 * 阿里云 ECS 部署资产：PM2 内存上限、Nginx 安全头、发布工作流只允许手动触发。
 * 健康检查接口留在 backend/src/tests/ecs-deploy-artifacts.test.js。
 * 用例 ID 与 docs/ops-test-cases.md 原「部署资产」条目对齐。
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('阿里云 ECS 部署资产', () => {
  it('deploy/ecosystem.ecs.cjs 符合 2C2G 单实例 500M 上限与 B32 强制验签', () => {
    const eco = require(path.join(REPO_ROOT, 'deploy/ecosystem.ecs.cjs'));
    const entry = eco.apps.find((item) => item.name === 'bagujing-be-prod');
    assert.ok(entry, '缺少 bagujing-be-prod 应用定义');
    assert.equal(entry.instances, 1);
    assert.equal(entry.exec_mode, 'fork');
    assert.equal(entry.max_memory_restart, '500M');
    assert.equal(entry.env.AI_REQUIRE_SIGNED_HEADERS, 'true');
    assert.equal(entry.env_production.AI_REQUIRE_SIGNED_HEADERS, 'true');
    assert.equal(entry.env_production.DOTENV_CONFIG_PATH, '/var/lib/bagujing/.env.production');
  });

  it('deploy/nginx-ecs.conf 落实多子域名隔离、证书分离与安全加固基线', () => {
    const rawConf = fs.readFileSync(path.join(REPO_ROOT, 'deploy/nginx-ecs.conf'), 'utf8');
    const activeConf = rawConf
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.match(activeConf, /server_name\s+devask\.hanalice\.net;/);
    assert.doesNotMatch(activeConf, /default_server/);
    assert.match(activeConf, /server_tokens\s+off;/);
    assert.match(activeConf, /ssl_certificate\s+\/etc\/nginx\/ssl\/devask\.hanalice\.net\/fullchain\.pem;/);
    assert.match(activeConf, /ssl_certificate_key\s+\/etc\/nginx\/ssl\/devask\.hanalice\.net\/privkey\.key;/);
    assert.match(activeConf, /root\s+\/opt\/bagujing\/current\/frontend;/);
    assert.match(activeConf, /proxy_set_header\s+X-Forwarded-For\s+\$remote_addr;/);
    assert.match(activeConf, /location\s*=\s*\/api\/metrics[\s\S]*?allow\s+127\.0\.0\.1;[\s\S]*?deny\s+all;/);
    assert.match(activeConf, /proxy_buffering\s+off;/);
  });

  it('.github/workflows/deploy.yml 仅允许手动触发且在 Runner 完成打包', () => {
    const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/deploy.yml'), 'utf8');
    assert.match(wf, /workflow_dispatch:/);
    assert.doesNotMatch(wf, /\n\s+push:\s*\n/);
    assert.match(wf, /npm run build/);
    assert.match(wf, /prebuild-install -r napi --platform=linux --arch=x64/);
    assert.match(wf, /deploy-ecs\.sh/);
  });
});
