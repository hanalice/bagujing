/**
 * @file reset-password.js
 * @description 生产环境服务器本地重置指定账号密码的运维脚本。
 *
 * 【使用方式】
 * - cd /opt/bagujing/current/backend && node scripts/reset-password.js --username admin
 * - 默认读取 /var/lib/bagujing/.env.production 中的 SQLITE_DB，也可用 SQLITE_DB 环境变量覆盖。
 * - 密码在终端隐藏输入且需二次确认，不通过命令行参数或环境变量传入。
 *
 * 【注意】
 * - 只写 bcrypt 哈希与 updated_at，不修改表结构、不重启后端服务。
 * - 已签发的 JWT 在自身 7 天有效期内仍然可用，不会随改密立即失效。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createSqlitePool } from '../src/db/sqlite-pool.js';
import { updateUserPasswordHash } from '../src/db/user-repo.js';
import { hashPassword } from '../src/auth-password.js';

export const MIN_PASSWORD_LENGTH = 12;
const BCRYPT_MAX_BYTES = 72;
const DEFAULT_PROD_DB = '/var/lib/bagujing/bagujing.sqlite3';
const DEFAULT_PROD_ENV = '/var/lib/bagujing/.env.production';

const USAGE = `用法: node scripts/reset-password.js [--username <用户名>]

选项:
  --username <用户名>  要重置密码的账号，默认 admin
  --help               显示帮助

说明:
  密码通过终端隐藏输入并二次确认，不会回显或出现在命令行参数中。
  数据库路径取环境变量 SQLITE_DB（默认读取 /var/lib/bagujing/.env.production）。
`;

/**
 * 校验新密码强度：至少 12 位、不超过 bcrypt 72 字节上限、不能等于用户名。
 */
export function validatePassword(password, username) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`密码长度至少 ${MIN_PASSWORD_LENGTH} 位`);
  }
  if (Buffer.byteLength(password, 'utf8') > BCRYPT_MAX_BYTES) {
    throw new Error(`密码 UTF-8 字节数不能超过 ${BCRYPT_MAX_BYTES}（bcrypt 截断上限）`);
  }
  if (username && password.toLowerCase() === String(username).trim().toLowerCase()) {
    throw new Error('密码不能与用户名相同');
  }
}

/**
 * 读取一次密码输入：TTY 下用 raw mode 完全关闭回显；非 TTY（管道输入）用 readline 读取一行。
 */
export async function promptHidden(promptText, { input = process.stdin, output = process.stderr } = {}) {
  if (!input.isTTY) {
    output.write(promptText);
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of rl) {
      rl.close();
      return line;
    }
    return '';
  }

  return new Promise((resolve, reject) => {
    let value = '';
    const wasRaw = Boolean(input.isRaw);
    output.write(promptText);
    input.setRawMode(true);
    input.resume();

    const cleanup = () => {
      input.removeListener('data', onData);
      input.setRawMode(wasRaw);
      input.pause();
      output.write('\n');
    };

    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      for (const char of text) {
        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          cleanup();
          reject(new Error('已取消输入'));
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else if (char >= ' ') {
          value += char;
        }
      }
    };

    input.on('data', onData);
  });
}

/**
 * 为一次 CLI 执行创建共用输入源的隐藏密码 prompt：
 * 非 TTY 复用同一个 readline 异步迭代器，避免两行一起到达时被前一个实例吞掉。
 */
function createCliPrompter({ input = process.stdin, output = process.stderr } = {}) {
  let rl = null;
  let iterator = null;
  const prompt = async (text) => {
    if (input.isTTY) {
      return promptHidden(text, { input, output });
    }
    output.write(text);
    if (!rl) {
      rl = readline.createInterface({ input, crlfDelay: Infinity });
      iterator = rl[Symbol.asyncIterator]();
    }
    const { value, done } = await iterator.next();
    return done ? '' : value;
  };
  prompt.close = () => {
    if (rl) rl.close();
  };
  return prompt;
}

/**
 * 重置指定用户的密码哈希；库文件或用户不存在时抛错且不产生写入。
 */
export async function resetUserPassword({ dbPath, username, password }) {
  const resolvedDb = path.resolve(dbPath);
  if (!fs.existsSync(resolvedDb)) {
    throw new Error(`数据库文件不存在: ${resolvedDb}（拒绝创建空库，请检查 SQLITE_DB / DOTENV_CONFIG_PATH）`);
  }

  const pool = createSqlitePool({ filename: resolvedDb, max: 1 });
  try {
    const user = await pool.withConnection((db) =>
      db.get('SELECT id, username FROM users WHERE username = ?', [username])
    );
    if (!user) {
      throw new Error(`用户不存在: ${username}`);
    }

    const passwordHash = await hashPassword(password);
    await updateUserPasswordHash(pool, user.id, passwordHash);
    return { id: user.id, username: user.username };
  } finally {
    await pool.closeAll();
  }
}

export function parseArgs(argv) {
  let username = 'admin';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true, username };
    if (arg === '--username') {
      username = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--username=')) {
      username = arg.slice('--username='.length);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  username = String(username || '').trim();
  if (!username) throw new Error('--username 不能为空');
  return { help: false, username };
}

export async function runResetPasswordCli({
  argv = process.argv.slice(2),
  env = process.env,
  prompt,
  input = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    stderr.write(`${err.message}\n\n${USAGE}`);
    return 2;
  }

  if (options.help) {
    stdout.write(USAGE);
    return 0;
  }

  const envFile = env.DOTENV_CONFIG_PATH
    || (fs.existsSync(DEFAULT_PROD_ENV) ? DEFAULT_PROD_ENV : undefined);
  dotenv.config({ path: envFile, quiet: true, processEnv: env });

  const dbPath = env.SQLITE_DB || DEFAULT_PROD_DB;
  const prompter = prompt || createCliPrompter({ input, output: stderr });

  try {
    const password = await prompter(`为账号 ${options.username} 输入新密码（至少 ${MIN_PASSWORD_LENGTH} 位，输入不回显）: `);
    validatePassword(password, options.username);
    const confirm = await prompter('再次输入新密码确认: ');
    if (password !== confirm) {
      throw new Error('两次输入的密码不一致');
    }

    const result = await resetUserPassword({ dbPath, username: options.username, password });
    stdout.write(`已重置账号 ${result.username}（id=${result.id}）的密码。\n`);
    stdout.write('提示：此前已签发的登录 token 仍会在自身 7 天有效期内自然过期。\n');
    return 0;
  } catch (err) {
    stderr.write(`重置失败: ${err.message}\n`);
    return 1;
  } finally {
    prompter.close?.();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runResetPasswordCli().then((code) => {
    process.exitCode = code;
  });
}
