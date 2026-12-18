/**
 * 手机只读包里的渲染脚本（S25B）。
 *
 * 纯原生 JS，内联进 HTML：不 import、不 fetch、不请求任何外部资源。
 * 只用 `textContent` 往 DOM 里放内容（不吃 innerHTML 拼字符串），
 * 条目正文里的尖括号、引号、`</script>` 都只能当文字显示。
 *
 * 路由走 location.hash：#/ 目录、#/b/<分支> 条目列表、#/e/<条目> 详情、#/q/<词> 搜索。
 * 没有任何写入入口——这一页只有 a / form / input / button（搜索提交）。
 *
 * 注意：本字符串会被原样写进 HTML，所以里面不能有模板字符串的 ` 与 ${ 语法。
 */
export const PHONE_PAGE_SCRIPT = `
(function () {
  'use strict'

  var data = JSON.parse(document.getElementById('phone-data').textContent)
  var app = document.getElementById('app')
  var entryById = Object.create(null)
  var branchById = Object.create(null)
  var i
  for (i = 0; i < data.entries.length; i += 1) entryById[data.entries[i].id] = data.entries[i]
  for (i = 0; i < data.branches.length; i += 1) branchById[data.branches[i].id] = data.branches[i]

  function h(tag, attrs, children) {
    var el = document.createElement(tag)
    if (attrs) {
      for (var key in attrs) {
        if (key === 'text') el.textContent = attrs[key]
        else if (key === 'test') el.setAttribute('data-test', attrs[key])
        else if (key === 'class') el.className = attrs[key]
        else el.setAttribute(key, attrs[key])
      }
    }
    if (children) {
      for (var c = 0; c < children.length; c += 1) if (children[c]) el.appendChild(children[c])
    }
    return el
  }

  function pad(n) { return n < 10 ? '0' + n : String(n) }
  function dateText(ms) {
    var d = new Date(ms)
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
  }
  function timeText(ms) {
    var d = new Date(ms)
    return dateText(ms) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  }

  /* 行内标记：**加粗** 与 \`代码\`。只用 DOM 文本节点，不拼 innerHTML。 */
  function appendInline(parent, text) {
    var parts = text.split(/(\\*\\*[^*]+\\*\\*|\`[^\`]+\`)/g)
    for (var k = 0; k < parts.length; k += 1) {
      var part = parts[k]
      if (!part) continue
      if (part.length > 4 && part.substr(0, 2) === '**' && part.substr(part.length - 2) === '**') {
        parent.appendChild(h('strong', { text: part.slice(2, -2) }))
      } else if (part.length > 2 && part.charAt(0) === '\`' && part.charAt(part.length - 1) === '\`') {
        parent.appendChild(h('code', { text: part.slice(1, -1) }))
      } else {
        parent.appendChild(document.createTextNode(part))
      }
    }
  }

  function renderMarkdown(target, markdown) {
    var lines = String(markdown || '').split(/\\r?\\n/)
    var list = null
    var paragraph = []
    var n
    function flushParagraph() {
      if (!paragraph.length) return
      var p = h('p')
      appendInline(p, paragraph.join('\\n'))
      target.appendChild(p)
      paragraph = []
    }
    for (n = 0; n < lines.length; n += 1) {
      var line = lines[n]
      if (/^\\s*\`\`\`/.test(line)) {
        flushParagraph()
        if (list) { target.appendChild(list); list = null }
        var code = []
        n += 1
        while (n < lines.length && !/^\\s*\`\`\`/.test(lines[n])) { code.push(lines[n]); n += 1 }
        target.appendChild(h('pre', { text: code.join('\\n') }))
        continue
      }
      if (/^\\s*$/.test(line)) {
        flushParagraph()
        if (list) { target.appendChild(list); list = null }
        continue
      }
      if (/^#{1,6}\\s+/.test(line)) {
        flushParagraph()
        if (list) { target.appendChild(list); list = null }
        target.appendChild(h('h3', { text: line.replace(/^#{1,6}\\s+/, '') }))
        continue
      }
      if (/^\\s*[-*]\\s+/.test(line)) {
        flushParagraph()
        if (!list) list = h('ul')
        var li = h('li')
        appendInline(li, line.replace(/^\\s*[-*]\\s+/, ''))
        list.appendChild(li)
        continue
      }
      if (list) { target.appendChild(list); list = null }
      paragraph.push(line)
    }
    flushParagraph()
    if (list) target.appendChild(list)
  }

  function header() {
    var top = h('header', { class: 'top' })
    top.appendChild(h('h1', { text: '第二大脑' }))
    top.appendChild(h('p', {
      class: 'sub',
      test: 'phone-summary',
      text: '公开与可共享 · ' + data.entries.length + ' 条 · 生成于 ' + timeText(data.at)
    }))
    if (data.hasHidden) {
      top.appendChild(h('p', { class: 'note', test: 'phone-hidden-note', text: '有内容因密级没有放进这份只读包。' }))
    }
    return top
  }

  function footer() {
    return h('footer', { test: 'phone-footer', text: '只读快照 · 更新请从电脑重新导出' })
  }

  function searchForm(value) {
    var form = h('form', { class: 'search', test: 'phone-search-form' })
    var input = h('input', { type: 'search', test: 'phone-search', placeholder: '搜索标题、正文和字段', value: value || '' })
    input.setAttribute('aria-label', '搜索标题、正文和字段')
    var button = h('button', { type: 'submit', test: 'phone-search-submit', text: '搜索' })
    form.appendChild(input)
    form.appendChild(button)
    form.addEventListener('submit', function (event) {
      event.preventDefault()
      var query = input.value.trim()
      if (!query) return
      location.hash = '#/q/' + encodeURIComponent(query)
    })
    return form
  }

  function back(hash, label) {
    return h('a', { href: hash, class: 'back', test: 'phone-back', text: '← ' + label })
  }

  function entriesOfBranch(id) {
    return data.entries
      .filter(function (entry) { return entry.branchId === id })
      .sort(function (a, b) { return b.createdAt - a.createdAt })
  }

  function renderHome() {
    app.innerHTML = ''
    app.appendChild(header())
    app.appendChild(searchForm(''))
    var groups = Object.create(null)
    var order = []
    var n
    for (n = 0; n < data.branches.length; n += 1) {
      var branch = data.branches[n]
      if (!groups[branch.roleName]) { groups[branch.roleName] = []; order.push(branch.roleName) }
      groups[branch.roleName].push(branch)
    }
    var list = h('div', { class: 'list', test: 'phone-branch-list' })
    for (n = 0; n < order.length; n += 1) {
      list.appendChild(h('h2', { class: 'role', test: 'phone-role', text: order[n] }))
      var rows = groups[order[n]]
      for (var b = 0; b < rows.length; b += 1) {
        var row = h('a', { href: '#/b/' + rows[b].id, class: 'row', test: 'phone-branch' })
        row.appendChild(h('span', { class: 'row-title', text: rows[b].path.replace(order[n] + ' / ', '') }))
        row.appendChild(h('span', { class: 'row-meta', text: rows[b].entryCount + ' 条' }))
        list.appendChild(row)
      }
    }
    app.appendChild(list)
    if (!data.entries.length) {
      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '这份只读包里还没有条目。' }))
    }
    app.appendChild(footer())
  }

  function renderBranch(id) {
    app.innerHTML = ''
    app.appendChild(back('#/', '目录'))
    app.appendChild(searchForm(''))
    var branch = branchById[id]
    if (!branch) {
      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '没有找到这个分支。' }))
      return
    }
    app.appendChild(h('h2', { class: 'path', test: 'phone-branch-path', text: branch.path }))
    var list = h('div', { class: 'list', test: 'phone-entry-list' })
    entriesOfBranch(id).forEach(function (entry) {
      var row = h('a', { href: '#/e/' + entry.id, class: 'row', test: 'phone-entry' })
      row.appendChild(h('span', { class: 'row-title', text: entry.title || '未命名' }))
      row.appendChild(h('span', { class: 'row-meta', text: dateText(entry.createdAt) }))
      list.appendChild(row)
    })
    app.appendChild(list)
  }

  function renderEntry(id, query) {
    app.innerHTML = ''
    var entry = entryById[id]
    var branch = entry ? branchById[entry.branchId] : null
    app.appendChild(query ? back('#/q/' + encodeURIComponent(query), '返回搜索结果') : back(branch ? '#/b/' + branch.id : '#/', branch ? '返回分支' : '返回目录'))
    if (!entry) {
      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '没有找到这个条目。' }))
      return
    }
    app.appendChild(h('h2', { class: 'title', test: 'phone-detail-title', text: entry.title || '未命名' }))
    app.appendChild(h('p', {
      class: 'sub',
      test: 'phone-detail-meta',
      text: (branch ? branch.path : '') + ' · 录入 ' + dateText(entry.createdAt)
    }))
    if (entry.fields.length) {
      var fields = h('dl', { class: 'fields', test: 'phone-detail-fields' })
      entry.fields.forEach(function (field) {
        fields.appendChild(h('dt', { test: 'phone-field-label', text: field.label }))
        fields.appendChild(h('dd', { test: 'phone-field-value', text: field.value }))
      })
      app.appendChild(fields)
    }
    var body = h('div', { class: 'body', test: 'phone-detail-body' })
    renderMarkdown(body, entry.bodyMd)
    app.appendChild(body)
  }

  function matches(entry, needle) {
    var inTitle = (entry.title || '').toLowerCase().indexOf(needle) >= 0
    var inBody = (entry.bodyMd || '').toLowerCase().indexOf(needle) >= 0
    var inFields = entry.fields.some(function (field) {
      return field.value.toLowerCase().indexOf(needle) >= 0
    })
    return { inTitle: inTitle, inBody: inBody, inFields: inFields, any: inTitle || inBody || inFields }
  }

  function snippetOf(entry, needle) {
    var source = entry.bodyMd || ''
    var at = source.toLowerCase().indexOf(needle)
    if (at < 0) return ''
    var from = Math.max(0, at - 18)
    var text = source.slice(from, from + 72).replace(/\\s+/g, ' ')
    return (from > 0 ? '…' : '') + text + (from + 72 < source.length ? '…' : '')
  }

  function renderSearch(query) {
    app.innerHTML = ''
    app.appendChild(back('#/', '目录'))
    app.appendChild(searchForm(query))
    var needle = query.toLowerCase()
    var hits = []
    data.entries.forEach(function (entry) {
      var hit = matches(entry, needle)
      if (hit.any) hits.push({ entry: entry, hit: hit })
    })
    app.appendChild(h('p', { class: 'sub', test: 'phone-search-summary', text: '找到 ' + hits.length + ' 条' }))
    if (!hits.length) {
      app.appendChild(h('p', { class: 'empty', test: 'phone-empty', text: '没有找到相关条目。' }))
      return
    }
    var list = h('div', { class: 'list', test: 'phone-hit-list' })
    hits.forEach(function (item) {
      var row = h('a', { href: '#/e/' + item.entry.id + '?q=' + encodeURIComponent(query), class: 'hit', test: 'phone-hit' })
      row.appendChild(h('span', { class: 'hit-title', text: item.entry.title || '未命名' }))
      var parts = []
      if (item.hit.inTitle) parts.push('标题')
      if (item.hit.inBody) parts.push('正文')
      if (item.hit.inFields) parts.push('字段')
      row.appendChild(h('span', { class: 'hit-meta', test: 'phone-hit-meta', text: '命中：' + parts.join(' · ') }))
      var snippet = snippetOf(item.entry, needle)
      if (snippet) row.appendChild(h('span', { class: 'hit-snippet', text: snippet }))
      list.appendChild(row)
    })
    app.appendChild(list)
  }

  function route() {
    var hash = location.hash || '#/'
    if (hash.indexOf('#/b/') === 0) { renderBranch(decodeURIComponent(hash.slice(4))); return }
    if (hash.indexOf('#/e/') === 0) {
      var parts = hash.slice(4).split('?q=')
      renderEntry(decodeURIComponent(parts[0]), decodeURIComponent(parts[1] || ''))
      return
    }
    if (hash.indexOf('#/q/') === 0) { renderSearch(decodeURIComponent(hash.slice(4))); return }
    renderHome()
  }

  var positions = Object.create(null)
  history.scrollRestoration = 'manual'
  app.addEventListener('click', function (event) {
    if (event.target.closest('a')) positions[location.hash || '#/'] = window.scrollY
  })
  function navigate() {
    try { route() } catch (error) {
      if (!(error instanceof URIError)) throw error
      renderHome()
    }
    window.scrollTo(0, positions[location.hash || '#/'] || 0)
  }
  window.addEventListener('hashchange', navigate)
  navigate()
})()
`
