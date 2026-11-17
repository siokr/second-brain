import { existsSync } from 'node:fs'
import { withElectronFixture } from './electron-ui-fixture.mjs'

export function withS14bElectron(root, seed, verify, check) {
  return withElectronFixture({
    root,
    label: 's14b',
    seed: ({ userData }) => seed(userData),
    onCleanup: ({ exited, workspace }) => check('Electron 已退出且临时验收目录已清理', exited && !existsSync(workspace))
  }, verify)
}
