import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isPrivateStorage } from '../../lib/server/private-storage.mts';

// Only called on fresh fixtures. Never change the permissions of a supplied
// workspace, an operator's storage directory or the system temp directory.
export async function setFixturePrivacy(filename: string, privateOnly: boolean, directory = false,
  restriction?: 'no-inheritance' | 'read-only') {
  if (process.platform !== 'win32') {
    await chmod(filename, (directory ? 0o700 : 0o600) | (privateOnly ? 0 : 0o044));
    return;
  }
  const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  await promisify(execFile)(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $name = $env:FIXTURE_PATH
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $dir = [IO.Directory]::Exists($name)
    $current = if ($dir) { [IO.Directory]::GetAccessControl($name) } else { [IO.File]::GetAccessControl($name) }
    if ($current.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid) { throw 'Unexpected fixture owner.' }
    $acl = if ($dir) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
    $acl.SetAccessRuleProtection($true, $false)
    $inherit = if ($dir -and $env:FIXTURE_RESTRICTION -ne 'no-inheritance') { 'ContainerInherit, ObjectInherit' } else { 'None' }
    $access = if ($env:FIXTURE_RESTRICTION -eq 'read-only') { 'ReadAndExecute' } else { 'FullControl' }
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, $access, $inherit, 'None', 'Allow'))
    if ($env:FIXTURE_SHARED -eq '1') {
      $everyone = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($everyone, 'Read', $inherit, 'None', 'Allow'))
    }
    if ($dir) { [IO.Directory]::SetAccessControl($name, $acl) } else { [IO.File]::SetAccessControl($name, $acl) }
  `], {
    env: { SystemRoot: process.env.SystemRoot, FIXTURE_PATH: filename, FIXTURE_SHARED: privateOnly ? '0' : '1',
      FIXTURE_RESTRICTION: restriction },
    windowsHide: true, timeout: 10_000, maxBuffer: 4096,
  });
}

export async function privateTempDirectory(prefix: string) {
  const directory = await mkdtemp(prefix);
  try {
    if (process.platform === 'win32') await setFixturePrivacy(directory, true, true);
    return directory;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function assertPrivateOutput(filename: string, mode: 0o600 | 0o700, label?: string) {
  const stat = await lstat(filename);
  assert.ok(mode === 0o700 ? stat.isDirectory() : stat.isFile(), label);
  if (process.platform === 'win32') assert.ok(await isPrivateStorage(filename, stat), label);
  else assert.equal(stat.mode & 0o777, mode, label);
}
