import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// 每种错误单独注入真实构建的临时副本。限定组件范围，构建形态改变时明确失败。
const edits = {
  FULL_QUERY: ['保留问题', '清空问题'],
  KEYWORD_ONLY: ['本机找到 ', '本机找到 0'],
  QUESTION_FOCUS: ['questionInput.value?.focus()', 'void 0'],
  QUESTION_RESET: ['watch([question, keyword]', 'watch([keyword]'],
  QUESTION_READY: ['result.value.candidates.length && question.value.trim() ?', 'false ?'],
  SCOPE_FIRST: [/disabled: !branch\.value,(?=\s*"data-test": "qa-question")/, 'disabled: false,'],
  ROLE_OPTIONS: ['emit("open-palette")', 'void 0'],
  ROLE_LABEL: ['__props.roleName ||', '"工作" ||'],
  LOCKED: ['locked.value = !status.unlocked;', 'locked.value = false;'],
  PRIVATE_OPTIONS: ['branches.value = options;', 'branches.value = [...options, {label:"C_隐藏路径",value:"private"}];'],
  EMPTY: ['!result.value.candidates.length ?', 'false ?'],
  EXACT: ['toDisplayString(item.text)', 'toDisplayString(item.title)'],
  FIRST_MATCH: ['preview.value.bodyMd.slice(preview.value.start, preview.value.end)', 'preview.value.bodyMd'],
  LOCATE_DRAFT: ['preview.value = response;', 'document.querySelector(".body-input").value = response.bodyMd; preview.value = response;'],
  TRUNCATED: ['item.truncated ?', 'false ?'],
  SCOPE_RESET: ['watch([branch, descendants], resetInputs,', 'watch([branch], resetInputs,'],
  LATE_LOCATE: [/if \(epoch !== requestEpoch\) return;\s*if \(!response.ok\)/, 'if (!response.ok)'],
  CHANGED: ['window.bridge.onQaInvalidated(() => void refresh(true))', 'window.bridge.onQaInvalidated(() => {})'],
  LATE_SEARCH: [/if \(epoch !== requestEpoch\) return;\s*if \(response.ok\) result.value/, 'if (response.ok) result.value']
}

export const labels = Object.keys(edits)
export function mutant(label, changes = edits) {
  const [anchor, replacement] = changes[label]
  return app => {
    const assets = join(app, 'renderer', 'assets')
    const file = join(assets, readdirSync(assets).find(f => /^index-.*\.js$/.test(f)))
    const src = readFileSync(file, 'utf8')
    const start = src.indexOf('// renderer/src/components/QaPanel.vue')
    const end = src.indexOf('// renderer/src/components/SearchPanel.vue', start)
    assert.ok(start >= 0 && end > start, 'missing QaPanel')
    const original = src.slice(start, end)
    assert.equal(original.split(anchor).length, 2, 'missing or ambiguous ' + label)
    writeFileSync(file, src.slice(0, start) + original.replace(anchor, replacement) + src.slice(end))
  }
}
