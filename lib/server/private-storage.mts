import { spawn } from 'node:child_process';
import { lstatSync, type Stats } from 'node:fs';
import path from 'node:path';

// Windows mode bits do not describe who can read a file. Inspect the raw
// descriptor, not translated account names or a localised permissions listing.
// Only a local NTFS directory that passes its private permissions to new
// children is suitable for database files and transient rollback journals.
const CHECK_ACCESS = `
$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$required = [int] [Security.AccessControl.FileSystemRights]::FullControl
# Windows PowerShell 5.1 cannot reliably combine byte-backed enum values.
$inherit = [int] [Security.AccessControl.AceFlags]::ContainerInherit -bor [int] [Security.AccessControl.AceFlags]::ObjectInherit
$limited = [int] [Security.AccessControl.AceFlags]::InheritOnly -bor [int] [Security.AccessControl.AceFlags]::NoPropagateInherit
function Test-Private([string] $name) {
  $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($name))
  if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') { return $false }
  $current = $name
  while ($current) {
    if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    $current = [IO.Path]::GetDirectoryName($current)
  }
  $attributes = [IO.File]::GetAttributes($name)
  $directory = $attributes -band [IO.FileAttributes]::Directory
  $security = if ($directory) { [IO.Directory]::GetAccessControl($name) } else { [IO.File]::GetAccessControl($name) }
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($security.GetSecurityDescriptorBinaryForm(), 0)
  if ($descriptor.Owner -ne $sid -or !$descriptor.DiscretionaryAcl -or $descriptor.DiscretionaryAcl.Count -gt 64) { return $false }
  $ownerAccess = $false
  foreach ($entry in $descriptor.DiscretionaryAcl) {
    if ($entry.AceType -ne 'AccessAllowed' -or $entry.SecurityIdentifier -ne $sid) { return $false }
    $flags = [int] $entry.AceFlags
    if (($entry.AccessMask -band $required) -ne $required -or ($flags -band $limited)) { continue }
    if (!$directory -or ($flags -band $inherit) -eq $inherit) { $ownerAccess = $true }
  }
  return $ownerAccess
}
while ($null -ne ($line = [Console]::ReadLine())) {
  $accepted = $false
  try {
    $name = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($line))
    $accepted = Test-Private $name
  } catch {}
  if ($accepted -eq $true) { [Console]::Write('1') } else { [Console]::Write('0') }
}
`;

// Reuse the interpreter during a burst, never a previous permission result.
// Each request is a single data line on stdin; the command never contains a
// path. A malformed reply, failed start or timeout rejects the entire queue.
let verifier: ReturnType<typeof startVerifier> | undefined;
function startVerifier(systemRoot: string) {
  const system = path.join(systemRoot, 'System32');
  const child = spawn(path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', CHECK_ACCESS], {
      windowsHide: true, cwd: system, env: { SystemRoot: systemRoot, PATH: system },
      stdio: ['pipe', 'pipe', 'ignore'],
    });
  const pending: Array<(ok: boolean) => void> = [];
  let idle: NodeJS.Timeout | undefined;
  function stop() {
    if (verifier !== check) return;
    verifier = undefined;
    clearTimeout(idle);
    child.stdin.end();
    child.kill();
    for (const finish of pending.splice(0)) finish(false);
  }
  child.once('exit', stop);
  child.on('error', stop);
  child.stdin.on('error', stop);
  child.stdout.on('error', stop);
  child.stdout.on('data', (reply: Buffer) => {
    if (reply.length > pending.length || reply.some(byte => byte !== 48 && byte !== 49)) return stop();
    for (const byte of reply) pending.shift()!(byte === 49);
    if (!pending.length) idle = setTimeout(stop, 500);
  });
  function check(filename: string): Promise<boolean> {
    if (pending.length >= 64) return Promise.resolve(false);
    clearTimeout(idle);
    return new Promise(resolve => {
      const timer = setTimeout(stop, 5000);
      pending.push(ok => { clearTimeout(timer); resolve(ok); });
      child.stdin.write(Buffer.from(filename, 'utf16le').toString('base64') + '\n');
    });
  }
  return check;
}

// Reject network and device namespaces before the first filesystem lookup.
export function assertLocalStoragePath(filename: string) {
  if (process.platform === 'win32' && (filename.length > 1024 || !/^[A-Za-z]:[\\/][^:\0]*$/u.test(filename))) {
    throw new Error('Choose a private directory on a local drive.');
  }
}

export async function isPrivateStorage(filename: string, stat: Stats): Promise<boolean> {
  if (process.platform !== 'win32') return (stat.mode & 0o077) === 0 && stat.uid === process.getuid?.();
  assertLocalStoragePath(filename);
  const root = process.env.SystemRoot;
  if (!root || !/^[A-Za-z]:\\/u.test(root)) return false;
  verifier ??= startVerifier(root);
  if (!await verifier(filename)) return false;
  // A cold start can take longer than the check itself. Reject a name which
  // was replaced while waiting for its descriptor.
  const current = lstatSync(filename, { throwIfNoEntry: false });
  return !!current && current.dev === stat.dev && current.ino === stat.ino
    && current.isDirectory() === stat.isDirectory() && !current.isSymbolicLink()
    && (current.isDirectory() || (current.isFile() && current.nlink === 1));
}
