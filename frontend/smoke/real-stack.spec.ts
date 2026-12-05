import { test, expect, type Page } from '@playwright/test'

/**
 * 真实全栈冒烟（SMOKE-*）：不调用 page.route，业务接口全部打到 run-real-smoke.mjs 拉起的真实后端。
 * 账号、题目、答案与 LLM 桩回复由 scripts/smoke/seed-smoke-db.mjs 与 llm-stub.mjs 固定，断言与之对齐。
 */

const SMOKE_USERNAME = 'smoke'
const SMOKE_STUDENT_USERNAME = 'student'
// 口令每次运行随机生成，由 scripts/smoke/run-real-smoke.mjs 经环境变量注入，不写入仓库。
const SMOKE_PASSWORD = process.env.SMOKE_PASSWORD || ''
if (!SMOKE_PASSWORD) {
  throw new Error('缺少 SMOKE_PASSWORD，请通过 node scripts/smoke/run-real-smoke.mjs 运行冒烟')
}
const SMOKE_PROBLEM_NAME = 'Redis 持久化'
const SMOKE_ANSWER_SUMMARY = '冒烟结论'
const SMOKE_ANSWER_KEYPOINT = '冒烟要点'
const SMOKE_ANSWER_NEXT = '冒烟下一步'
const SMOKE_CHAT_REPLY = '冒烟回答：流式链路正常'

/** 经真实登录页进入系统（走 /api/auth/login，bcrypt 校验）。默认用生产普通用户形态（student）。 */
async function loginViaUi(page: Page, username: string = SMOKE_STUDENT_USERNAME) {
  await page.goto('/login')
  await expect(page.locator('h2')).toContainText('Welcome Back')
  await page.fill('#username', username)
  await page.fill('#password', SMOKE_PASSWORD)
  await page.click('button:has-text("Sign In")')
  await expect(page).toHaveURL(/.*\/settings/)
}

test.describe('真实全栈冒烟 (Real Stack Smoke)', () => {
  test('SMOKE-01: 未登录访问受保护页被守卫重定向到登录页', async ({ page }) => {
    await page.goto('/assistant')
    await expect(page).toHaveURL(/.*\/login/)
    await expect(page.locator('h2')).toContainText('Welcome Back')
  })

  test('SMOKE-02: 真实账号登录成功并进入设置页', async ({ page }) => {
    await loginViaUi(page)
    const stored = await page.evaluate(() => window.localStorage.getItem('token'))
    expect(stored).toBeTruthy()
  })

  test('SMOKE-03: 分类与题目列表来自真实数据库', async ({ page }) => {
    await loginViaUi(page)
    await page.goto('/')
    await expect(page.getByText('Redis', { exact: true }).first()).toBeVisible()
    await page.getByText('Redis', { exact: true }).first().click()
    await expect(page.getByText(SMOKE_PROBLEM_NAME).first()).toBeVisible()
  })

  test('SMOKE-04: 题目详情参考答案按真实三字段渲染', async ({ page }) => {
    await loginViaUi(page)
    await page.goto('/')
    await page.getByText('Redis', { exact: true }).first().click()
    await page.getByText(SMOKE_PROBLEM_NAME).first().click()
    await expect(page.getByText(SMOKE_ANSWER_SUMMARY).first()).toBeVisible()
    await expect(page.getByText(SMOKE_ANSWER_KEYPOINT).first()).toBeVisible()
    await expect(page.getByText(SMOKE_ANSWER_NEXT).first()).toBeVisible()
  })

  test('SMOKE-05: AI 助教经签名网关与 LLM 桩完成一轮流式问答', async ({ page }) => {
    // 助教需要 chat_ai，生产中仅 admin 具备；这里用夹具角色 learner（study + chat_ai）的 smoke 账号。
    await loginViaUi(page, SMOKE_USERNAME)
    await page.goto('/assistant')
    const chatInput = page.locator('textarea')
    await expect(chatInput).toBeVisible()
    await chatInput.fill('冒烟提问')
    await page.locator('button:has-text("发送")').click()

    const messagesArea = page.locator('[aria-label="Chat messages"]')
    await expect(messagesArea.locator('.text-left').last()).toContainText(SMOKE_CHAT_REPLY, { timeout: 30_000 })
    await expect(chatInput).toBeEnabled()
  })

  test('SMOKE-06: 生产普通用户（仅 study）调用助教接口被 403 拒绝', async ({ request }) => {
    // 权限在 /api/chat 的 requirePermission('chat_ai') 处判定，先于 AI Guard 签名校验。
    const login = await request.post('/api/auth/login', {
      data: { username: SMOKE_STUDENT_USERNAME, password: SMOKE_PASSWORD },
    })
    expect(login.ok()).toBeTruthy()
    // 登录响应体为 { code, data: { token, user } }，token 不在顶层。
    const { data } = await login.json()
    const token: string = data?.token
    expect(token).toBeTruthy()
    const chat = await request.post('/api/chat', {
      headers: { Authorization: `Bearer ${token}` },
      data: { messages: [{ role: 'user', content: '冒烟越权' }] },
    })
    expect(chat.status()).toBe(403)
    expect(await chat.text()).toContain('chat_ai')
  })
})
