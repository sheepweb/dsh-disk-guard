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
})
