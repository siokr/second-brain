module.exports = `
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const until = async (fn, timeout = 5000) => { const end = performance.now() + timeout; while (performance.now() < end) { const value = fn(); if (value) return value; await wait(25) } return null }
      const mustUntil = async (fn, check, timeout = 5000) => { const value = await until(fn, timeout); if (!value) throw new Error(check + ': timed out waiting for required visible UI; graphLabels=' + document.querySelectorAll('[data-graph-node-id]').length + '; errors=' + JSON.stringify(window.__errors || []) + '; body=' + document.body.textContent.slice(0, 240)); return value }
      const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none')
      const selectBranchFromListbox = () => { const option = document.getElementById('graph-option-branch:b1') || document.getElementById('graph-3d-option-branch:b1'); const listbox = option?.closest('[role="listbox"]'); listbox?.focus(); listbox?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Home' })); for (let index = 1; index < Number(option?.getAttribute('aria-posinset')); index += 1) listbox?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })) }
      const readSelectOptions = async (label, interactive = false) => {
        const trigger = document.querySelector('[role="combobox"][aria-label="' + label + '"]')
        const original = trigger.textContent.trim()
        trigger.scrollIntoView({ block: 'center' })
        await wait(30)
        trigger.click()
        await wait(60)
        const popover = document.querySelector('[data-popover]')
        const options = [...popover.querySelectorAll('[role="option"]')]
        const rect = popover.getBoundingClientRect()
        const values = options.map(option => option.textContent.replace('✓', '').trim())
        const fullyVisible = rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
        const visibleOptions = options.filter(option => { const box=option.getBoundingClientRect(); return box.top >= rect.top && box.bottom <= rect.bottom }).length
        let clicked = null
        if (interactive) {
          options.at(-1)?.click()
          await wait(40)
          clicked = trigger.textContent.includes(values.at(-1))
          trigger.click()
          await wait(30)
          const restore = [...document.querySelectorAll('[data-popover] [role="option"]')].find(option => original.includes(option.textContent.replace('✓', '').trim()))
          restore?.click()
          await wait(40)
        } else trigger.click()
        return { values, fullyVisible, visibleOptions, clicked }
      }
`
