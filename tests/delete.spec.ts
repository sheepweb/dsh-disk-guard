import { describe, expect, it } from 'vitest'
import { findDeletes } from '../src/delete.ts'

describe('findDeletes', () => {
  it('finds rm -rf and its targets', () => {
    expect(findDeletes('rm -rf build')).toEqual([{
      kind: 'rm',
      targets: ['build'],
      recursive: true,
      unresolved: [],
      text: 'rm -rf build',
    }])
  })

  it('finds deletions chained by && and ;', () => {
    expect(findDeletes('cd app && rm -rf dist; echo done').map(action => action.targets)).toEqual([['dist']])
  })

  it('finds PowerShell removal commands', () => {
    expect(findDeletes('Remove-Item -Recurse -Force .\\src')[0]).toMatchObject({ kind: 'remove-item', recursive: true })
    expect(findDeletes('del /s /q C:\\temp\\out').map(action => action.kind)).toEqual(['del'])
    expect(findDeletes('rd /s /q build')[0]).toMatchObject({ kind: 'rd', recursive: true })
  })

  it('finds git clean -f and find -delete', () => {
    expect(findDeletes('git clean -xfd')[0]).toMatchObject({ kind: 'git-clean', targets: ['.'], recursive: true })
    expect(findDeletes('git clean -n')).toEqual([])
    expect(findDeletes('find . -name "*.tmp" -delete')[0]).toMatchObject({ kind: 'find-delete', targets: ['.'] })
    expect(findDeletes('find build -delete')[0]).toMatchObject({ targets: ['build'] })
  })

  it('does not flag quoted search patterns that only mention rm', () => {
    expect(findDeletes('grep -rn "rm -rf" src/')).toEqual([])
    expect(findDeletes('rg "del /s" docs')).toEqual([])
  })

  it('ignores commands that already trash', () => {
    expect(findDeletes('trash-put build')).toEqual([])
  })

  it('reports wildcard targets as unresolved', () => {
    expect(findDeletes('rm -rf *.tmp')[0]).toMatchObject({ unresolved: ['*.tmp'] })
  })

  it('sees deletions inside nested shell invocations', () => {
    expect(findDeletes('bash -c "rm -rf build"')[0]).toMatchObject({ kind: 'rm', targets: ['build'], recursive: true })
    expect(findDeletes('pwsh -Command "Remove-Item -Recurse -Force C:\\out"')[0]).toMatchObject({ kind: 'remove-item' })
    expect(findDeletes('cmd /c "rd /s /q build"')[0]).toMatchObject({ kind: 'rd', recursive: true })
    expect(findDeletes('sh -c "echo ok"')).toEqual([])
  })

  it('treats xargs-driven removal as an unresolved deletion', () => {
    expect(findDeletes('ls *.tmp | xargs rm -f')[0]).toMatchObject({ kind: 'rm', unresolved: ['<stdin>'] })
    expect(findDeletes('xargs -0 rm -rf')).toHaveLength(1)
    expect(findDeletes('ls | xargs echo')).toEqual([])
  })

  it('finds find -exec removal', () => {
    expect(findDeletes('find build -name "*.log" -exec rm -f {} +')[0]).toMatchObject({ kind: 'find-exec', targets: ['build'] })
    expect(findDeletes('find build -name "*.log" -exec cat {} \\;')).toEqual([])
  })

  it('treats interpreter one-liners with delete APIs as unresolved deletions', () => {
    expect(findDeletes('node -e "fs.rmSync(\'dist\', { recursive: true })"')[0]).toMatchObject({ kind: 'node-inline', unresolved: ['<inline program>'] })
    expect(findDeletes('python -c "import shutil; shutil.rmtree(\'dist\')"')[0]).toMatchObject({ kind: 'python-inline' })
    expect(findDeletes('node -e "console.log(1)"')).toEqual([])
  })
})
