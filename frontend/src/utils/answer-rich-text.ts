/**
 * 答案区富文本：旧 HTML 只消毒；三字段先按 Markdown 解析再消毒。
 * 调用方只能把返回值交给 v-html，禁止绑定原始 answer。
 */
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { ALLOWED_ATTR, ALLOWED_TAGS } from './rich-text-allowlist'

/**
 * 按共用白名单消毒 HTML，供答案区管线与题目解析页非答案 v-html 字段复用。
 * 去掉脚本、事件属性、javascript: 链接，以及 img / iframe。
 */
export function sanitizeRichHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...ALLOWED_TAGS],
    ALLOWED_ATTR: [...ALLOWED_ATTR],
  })
}

/**
 * 答案区内部入口：行为与 sanitizeRichHtml 相同，避免两套管线分叉。
 */
function sanitizeAnswerHtml(html: string): string {
  return sanitizeRichHtml(html)
}

/**
 * 旧库 HTML 答案：保留排版标签，不经过 Markdown 解析。
 */
export function legacyAnswerToSafeHtml(raw: string): string {
  if (!raw.trim()) return ''
  return sanitizeAnswerHtml(raw)
}

/**
 * 三字段中的单个字符串：Markdown 解析后再消毒。
 */
export function structuredFieldToSafeHtml(raw: string): string {
  if (!raw.trim()) return ''
  const html = marked.parse(raw, { async: false, gfm: true, breaks: false }) as string
  return sanitizeAnswerHtml(html)
}
