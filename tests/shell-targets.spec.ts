import { describe, expect, it } from 'vitest'
import { fileToolTargets, shellTargets } from '../src/shell-targets.ts'

describe('shellTargets', () => {
  it('collects redirection targets and skips fd redirects and null sinks', () => {
    expect(shellTargets('echo hi > Temp/out.txt 2>&1')).toEqual(['Temp/out.txt'])
    expect(shellTargets('node run.js >> logs/app.log 2>/dev/null')).toEqual(['logs/app.log'])
  })

  it('collects tee targets', () => {
    expect(shellTargets('cat a | tee -a /tmp/report.txt')).toEqual(['/tmp/report.txt'])
  })

  it('collects copy and move destinations', () => {
    expect(shellTargets('cp build/app.bin /tmp/app.bin')).toEqual(['/tmp/app.bin'])
    expect(shellTargets('Move-Item -Force .\\a.txt C:\\Users\\x\\Desktop\\a.txt')).toEqual(['C:\\Users\\x\\Desktop\\a.txt'])
  })

  it('collects PowerShell write commands', () => {
    expect(shellTargets('Out-File -FilePath C:\\temp\\log.txt -Encoding utf8')).toEqual(['C:\\temp\\log.txt'])
    expect(shellTargets('Set-Content -Path ./notes.txt -Value hi')).toEqual(['./notes.txt'])
  })

  it('collects downloader outputs', () => {
    expect(shellTargets('curl -o /tmp/x.zip https://example.com/x.zip')).toEqual(['/tmp/x.zip'])
    expect(shellTargets('wget --output-document=/tmp/y.zip https://example.com/y.zip')).toEqual(['/tmp/y.zip'])
  })

  it('ignores variables, wildcards, and null sinks', () => {
    expect(shellTargets('curl https://example.com/a > $null')).toEqual([])
    expect(shellTargets('echo hi > "$UNDEFINED_DISK_GUARD_VAR/x"')).toEqual([])
    expect(shellTargets('cat *.log | tee *.out')).toEqual([])
  })

  it('reads write targets inside nested shell invocations', () => {
    expect(shellTargets('bash -c "echo hi > /tmp/out.txt"')).toEqual(['/tmp/out.txt'])
    expect(shellTargets('pwsh -Command "Set-Content -Path C:\\temp\\a.txt -Value x"')).toEqual(['C:\\temp\\a.txt'])
  })

  it('collects archive, clone, and copy destinations', () => {
    expect(shellTargets('unzip a.zip -d /tmp/unpacked')).toEqual(['/tmp/unpacked'])
    expect(shellTargets('tar -xf a.tar -C /tmp/untar')).toEqual(['/tmp/untar'])
    expect(shellTargets('git clone https://example.com/x.git /tmp/x')).toEqual(['/tmp/x'])
    expect(shellTargets('robocopy C:\\src C:\\Users\\x\\Desktop\\backup /E')).toEqual(['C:\\Users\\x\\Desktop\\backup'])
    expect(shellTargets('Tee-Object -FilePath C:\\temp\\log.txt')).toEqual(['C:\\temp\\log.txt'])
  })
})

describe('fileToolTargets', () => {
  it('reads file_path and path arguments', () => {
    expect(fileToolTargets('write', { file_path: 'C:\\Users\\x\\Desktop\\a.txt', content: '' }))
      .toEqual(['C:\\Users\\x\\Desktop\\a.txt'])
    expect(fileToolTargets('edit', { file_path: '/tmp/a.txt', old_string: '', new_string: '' })).toEqual(['/tmp/a.txt'])
    expect(fileToolTargets('str_replace_editor', { command: 'create', path: '/tmp/a.txt' })).toEqual(['/tmp/a.txt'])
  })

  it('reads patch file headers and moves', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: /tmp/new.txt',
      '+hi',
      '*** Update File: src/a.ts',
      '*** Move to: src/b.ts',
      '*** Delete File: old.txt',
      '*** End Patch',
    ].join('\n')
    expect(fileToolTargets('apply_patch', { input: patch }))
      .toEqual(['/tmp/new.txt', 'src/a.ts', 'old.txt', 'src/b.ts'])
  })

  it('reads item paths from edits and files arrays', () => {
    expect(fileToolTargets('write', { files: [{ path: '/tmp/a' }, { path: '/tmp/b' }] })).toEqual(['/tmp/a', '/tmp/b'])
  })
})
