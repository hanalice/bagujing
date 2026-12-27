/**
 * 生产密码重置脚本单测：bcrypt 写回、安全护栏、参数解析与隐藏输入。
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import bcrypt from 'bcryptjs';
import { createSqlitePool } from '../db/sqlite-pool.js';
import { legacySha256Hex, hashPassword } from '../auth-password.js';
import { initUserSchema, registerUser, getUserByUsername } from '../db/user-repo.js';
import {
  validatePassword,
  promptHidden,
  resetUserPassword,
  parseArgs,
  runResetPasswordCli,
} from '../../scripts/reset-password.js';

let tmpDir;
let dbPath;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bagujing-reset-pw-'));
  dbPath = path.join(tmpDir, 'test.sqlite3');
  const pool = createSqlitePool({ filename: dbPath, max: 1 });
  try {
    await initUserSchema(pool);
    await pool.withConnection((db) =>
      db.run(
        `INSERT INTO users (username, password_hash, role_id, status) VALUES (?, ?, 1, 'active')`,
        ['admin', legacySha256Hex('OldSimplePwd123')]
      )
    );
    await registerUser(pool, { username: 'bob', passwordHash: await hashPassword('BobOldPass12345') });
  } finally {
    await pool.closeAll();
  }
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeSink() {
  let text = '';
  return {
    write(chunk) {
      text += String(chunk);
      return true;
    },
    text: () => text,
  };
}

describe('reset-password.js', () => {
  it('成功将旧 sha256 哈希重置为 bcrypt 哈希，新密码可校验、旧密码失效', async () => {
    const result = await resetUserPassword({ dbPath, username: 'admin', password: 'NewStrongPass!2026' });
    assert.equal(result.username, 'admin');

    const pool = createSqlitePool({ filename: dbPath, max: 1 });
    try {
      const user = await getUserByUsername(pool, 'admin');
      assert.match(user.password_hash, /^\$2[aby]\$/);
      assert.equal(await bcrypt.compare('NewStrongPass!2026', user.password_hash), true);
      assert.equal(await bcrypt.compare('OldSimplePwd123', user.password_hash), false);
      const other = await getUserByUsername(pool, 'bob');
      assert.equal(await bcrypt.compare('BobOldPass12345', other.password_hash), true);
    } finally {
      await pool.closeAll();
    }
  });

  it('库文件不存在时报错退出且不创建空库文件', async () => {
    const missing = path.join(tmpDir, 'missing.sqlite3');
    await assert.rejects(
      resetUserPassword({ dbPath: missing, username: 'admin', password: 'NewStrongPass!2026' }),
      /数据库文件不存在/
    );
    assert.equal(fs.existsSync(missing), false);
  });

  it('用户不存在时报错且不改其他账号哈希', async () => {
    await assert.rejects(
      resetUserPassword({ dbPath, username: 'nobody', password: 'NewStrongPass!2026' }),
      /用户不存在: nobody/
    );
    const pool = createSqlitePool({ filename: dbPath, max: 1 });
    try {
      const user = await getUserByUsername(pool, 'admin');
      assert.equal(user.password_hash, legacySha256Hex('OldSimplePwd123'));
    } finally {
      await pool.closeAll();
    }
  });

  it('validatePassword 拒绝短密码、与用户名相同及超 72 字节的密码', () => {
    assert.throws(() => validatePassword('short', 'admin'), /至少 12 位/);
    assert.throws(() => validatePassword('Adminuser123', 'adminuser123'), /不能与用户名相同/);
    assert.throws(() => validatePassword('汉'.repeat(25), 'admin'), /72/);
    assert.doesNotThrow(() => validatePassword('ValidPass1234!', 'admin'));
  });

  it('parseArgs 支持默认 admin、空格与等号参数及错误分支', () => {
    assert.deepEqual(parseArgs([]), { help: false, username: 'admin' });
    assert.deepEqual(parseArgs(['--username', 'bob']), { help: false, username: 'bob' });
    assert.deepEqual(parseArgs(['--username=alice']), { help: false, username: 'alice' });
    assert.equal(parseArgs(['--help']).help, true);
    assert.throws(() => parseArgs(['--unknown']), /未知参数/);
    assert.throws(() => parseArgs(['--username', '  ']), /不能为空/);
  });

  it('CLI 两次输入不一致或弱密码时不改库并返回 1', async () => {
    const mismatch = await runResetPasswordCli({
      argv: ['--username', 'admin'],
      env: { SQLITE_DB: dbPath },
      prompt: (() => {
        const answers = ['NewStrongPass!2026', 'DifferentPass!234'];
        return async () => answers.shift();
      })(),
      stdout: makeSink(),
      stderr: makeSink(),
    });
    assert.equal(mismatch, 1);

    const stderr = makeSink();
    const weak = await runResetPasswordCli({
      argv: ['--username', 'admin'],
      env: { SQLITE_DB: dbPath },
      prompt: async () => '123',
      stdout: makeSink(),
      stderr,
    });
    assert.equal(weak, 1);
    assert.match(stderr.text(), /至少 12 位/);

    const pool = createSqlitePool({ filename: dbPath, max: 1 });
    try {
      const user = await getUserByUsername(pool, 'admin');
      assert.equal(user.password_hash, legacySha256Hex('OldSimplePwd123'));
    } finally {
      await pool.closeAll();
    }
  });

  it('CLI 成功路径输出不含密码明文或哈希，--help 直接返回 0', async () => {
    const stdout = makeSink();
    const answers = ['NewStrongPass!2026', 'NewStrongPass!2026'];
    const code = await runResetPasswordCli({
      argv: ['--username=admin'],
      env: { SQLITE_DB: dbPath },
      prompt: async () => answers.shift(),
      stdout,
      stderr: makeSink(),
    });
    assert.equal(code, 0);
    assert.match(stdout.text(), /已重置账号 admin/);
    assert.equal(stdout.text().includes('NewStrongPass!2026'), false);

    const helpOut = makeSink();
    assert.equal(await runResetPasswordCli({ argv: ['--help'], stdout: helpOut }), 0);
    assert.match(helpOut.text(), /用法/);

    const badOut = makeSink();
    assert.equal(await runResetPasswordCli({ argv: ['--bad'], stderr: badOut }), 2);
  });

  it('CLI 非 TTY 真实管道一次喂入两行密码时共用迭代器可成功重置', async () => {
    const stdout = makeSink();
    const stderr = makeSink();
    const code = await runResetPasswordCli({
      argv: ['--username', 'admin'],
      env: { SQLITE_DB: dbPath },
      input: Readable.from(['PipedStrongPass99!\nPipedStrongPass99!\n']),
      stdout,
      stderr,
    });
    assert.equal(code, 0, stderr.text());

    const pool = createSqlitePool({ filename: dbPath, max: 1 });
    try {
      const user = await getUserByUsername(pool, 'admin');
      assert.equal(await bcrypt.compare('PipedStrongPass99!', user.password_hash), true);
    } finally {
      await pool.closeAll();
    }
  });

  it('promptHidden 非 TTY 管道读取一行且不向 output 回显输入', async () => {
    const out = makeSink();
    const answer = await promptHidden('输入: ', {
      input: Readable.from(['PipedSecret123\n']),
      output: out,
    });
    assert.equal(answer, 'PipedSecret123');
    assert.equal(out.text().includes('PipedSecret123'), false);
  });

  it('promptHidden TTY raw mode 不回显密码、支持退格并恢复原模式', async () => {
    const input = new EventEmitter();
    input.isTTY = true;
    input.isRaw = false;
    const modes = [];
    input.setRawMode = (mode) => {
      modes.push(mode);
      input.isRaw = mode;
    };
    input.resume = () => {};
    input.pause = () => {};

    const out = makeSink();
    const pending = promptHidden('密码: ', { input, output: out });
    input.emit('data', Buffer.from('abc'));
    input.emit('data', Buffer.from('\u007f'));
    input.emit('data', Buffer.from('Z\r'));

    assert.equal(await pending, 'abZ');
    assert.deepEqual(modes, [true, false]);
    assert.equal(out.text().includes('a'), false);
    assert.equal(out.text(), '密码: \n');

    const ctrlC = promptHidden('密码: ', { input, output: out });
    input.emit('data', Buffer.from('\u0003'));
    await assert.rejects(ctrlC, /已取消输入/);
  });
});
