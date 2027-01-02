/**
 * S339：启动前校验登录密钥与客户端凭证是否仍为仓库占位或空值。
 * 只报告变量名，不把密钥原文写入日志或返回值。
 */

const JWT_SECRET_PLACEHOLDERS = new Set([
  'bagujing-secret-2026',
  'CHANGE_ME_JWT_SECRET',
]);

const CLIENT_CREDENTIAL_PLACEHOLDERS = new Set([
  'web:change_me',
  'web:CHANGE_ME_CLIENT_SECRET',
]);

/**
 * 去掉首尾空白；缺失视为空串。
 * @param {unknown} value
 * @returns {string}
 */
function trimEnvValue(value) {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * 判断单项是否未配置、去空白后为空、或仍为仓库占位值。
 * @param {string} trimmed
 * @param {Set<string>} placeholders
 * @returns {boolean}
 */
function isMissingOrPlaceholder(trimmed, placeholders) {
  return trimmed === '' || placeholders.has(trimmed);
}

/**
 * 检查 JWT_SECRET 与 AI_CLIENT_CREDENTIALS，返回不合格的变量名列表。
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]}
 */
export function listInsecureBootSecrets(env = process.env) {
  const issues = [];
  const jwtSecret = trimEnvValue(env.JWT_SECRET);
  const clientCredentials = trimEnvValue(env.AI_CLIENT_CREDENTIALS);
  if (isMissingOrPlaceholder(jwtSecret, JWT_SECRET_PLACEHOLDERS)) {
    issues.push('JWT_SECRET');
  }
  if (isMissingOrPlaceholder(clientCredentials, CLIENT_CREDENTIAL_PLACEHOLDERS)) {
    issues.push('AI_CLIENT_CREDENTIALS');
  }
  return issues;
}

/**
 * 在 listen 之前执行启动密钥校验。
 * 生产不合格则打印不含密钥原文的 error 并退出；非生产只告警。
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   error?: (...args: unknown[]) => void,
 *   exit?: (code: number) => void,
 * }} [options]
 * @returns {boolean} 是否允许继续启动
 */
export function enforceBootSecrets({
  env = process.env,
  error = console.error,
  exit = (code) => process.exit(code),
} = {}) {
  const issues = listInsecureBootSecrets(env);
  if (issues.length === 0) return true;

  const names = issues.join('、');
  const isProduction = env.NODE_ENV === 'production';
  if (isProduction) {
    error(`[BOOT] 生产环境拒绝启动：${names} 未配置或仍为仓库占位值`);
    exit(1);
    return false;
  }

  error(`[BOOT] 非生产环境告警：${names} 未配置或仍为仓库占位值，继续使用现有回落默认值`);
  return true;
}
