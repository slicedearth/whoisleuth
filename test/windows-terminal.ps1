# Run with PowerShell 7 from the repository root on Windows.
# A separate worker attaches to the test console without changing the caller's terminal.
#Requires -Version 7.2
param(
    [ValidateSet('cmd', 'powershell', 'pwsh')][string]$Shell = 'cmd',
    [string[]]$Scenario = @(
        'resize', 'interrupt', 'minimum', 'launcher-plan', 'launcher-quit', 'launcher-cancel', 'launcher-eof',
        'launcher-unicode', 'launcher-combining', 'launcher-wide', 'claim-select', 'claim-cancel', 'claim-eof',
        'ct-proof', 'ct-proof-cancel', 'ct-proof-eof', 'timestamp-proof', 'timestamp-proof-cancel', 'timestamp-proof-eof',
        'capture-interrupt', 'capture-emergency',
        'save-retry', 'save-persistent', 'save-cancel', 'save-changed', 'save-as'
    ),
    [switch]$SaveScenarios
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'This check requires Windows ConPTY.' }
if ((node.exe --version) -ne ('v' + (Get-Content -Raw .nvmrc).Trim())) { throw 'Use the pinned Node.js runtime.' }
if ($SaveScenarios) {
    # Select every labelled save case from the same inventory as the full suite.
    $Scenario = @($Scenario | Where-Object { $_.StartsWith('save-', [StringComparison]::Ordinal) })
    if (!$Scenario.Count) { throw 'No labelled save scenarios were selected.' }
}

$source = @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public static class BrowseConsole {
    const string Kernel = "kernel32.dll";
    const int ExtendedStartup = 0x80000, PseudoConsole = 0x20016;
    const string Title = "WHOISleuth evidence browser";
    const string Command = @"node.exe --import=./tools/browser-server-egress-guard.mts bin/whoisleuth.mts";
    [StructLayout(LayoutKind.Sequential)]
    struct Size { public short Width, Height; }
    [StructLayout(LayoutKind.Sequential)]
    struct Startup {
        public int Length;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, Width, Height, Columns, Lines, Fill, Flags;
        public short Show, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error, Attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Child { public IntPtr Process, Thread; public int Id, ThreadId; }
    [StructLayout(LayoutKind.Sequential)]
    struct Rectangle { public short Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode)]
    struct Cell { [FieldOffset(0)] public char Character; [FieldOffset(2)] public ushort Attributes; }

    [DllImport(Kernel)] static extern int CreatePseudoConsole(Size size, SafePipeHandle input, SafePipeHandle output, int flags, out IntPtr console);
    [DllImport(Kernel)] static extern int ResizePseudoConsole(IntPtr console, Size size);
    [DllImport(Kernel)] static extern void ClosePseudoConsole(IntPtr console);
    [DllImport(Kernel, SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr bytes);
    [DllImport(Kernel, SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr key, IntPtr data, IntPtr bytes, IntPtr previous, IntPtr returned);
    [DllImport(Kernel)] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport(Kernel, CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr pa, IntPtr ta, bool inherit, int flags, IntPtr env, string cwd, ref Startup start, out Child child);
    [DllImport(Kernel)] static extern bool CloseHandle(IntPtr handle);
    [DllImport(Kernel)] static extern IntPtr GetStdHandle(int which);
    [DllImport(Kernel, SetLastError=true)] static extern bool SetStdHandle(int which, IntPtr handle);
    [DllImport(Kernel, SetLastError=true)] static extern bool AttachConsole(int id);
    [DllImport(Kernel)] static extern bool FreeConsole();
    [DllImport(Kernel, SetLastError=true)] static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
    [DllImport(Kernel, CharSet=CharSet.Unicode, SetLastError=true)] static extern SafeFileHandle CreateFile(string name, int access, int share, IntPtr security, int creation, int flags, IntPtr template);
    [DllImport(Kernel, SetLastError=true)] static extern bool GetConsoleScreenBufferInfo(SafeFileHandle output, [Out] short[] info);
    [DllImport(Kernel, CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ReadConsoleOutput(SafeFileHandle output, [Out] Cell[] cells, Size size, Size origin, ref Rectangle region);

    static void Check(bool success, [System.Runtime.CompilerServices.CallerArgumentExpression("success")] string operation = null) {
        if (!success) throw new Win32Exception(Marshal.GetLastWin32Error(), operation + " code=" + Marshal.GetLastWin32Error());
    }

    static Process StartShell(IntPtr console, string cwd, string shellKind) {
        var start = new Startup { Length = Marshal.SizeOf<Startup>() };
        IntPtr length = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref length);
        start.Attributes = Marshal.AllocHGlobal(length);
        bool initialised = false;
        // The worker's redirected handles would leave Node without a TTY.
        var handles = new[] { GetStdHandle(-10), GetStdHandle(-11), GetStdHandle(-12) };
        try {
            Check(initialised = InitializeProcThreadAttributeList(start.Attributes, 1, 0, ref length));
            Check(UpdateProcThreadAttribute(start.Attributes, 0, (IntPtr)PseudoConsole, console, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero));
            for (int i = 0; i < 3; i++) Check(SetStdHandle(-10 - i, IntPtr.Zero));
            string executable = shellKind == "cmd" ? Path.Combine(Environment.SystemDirectory, "cmd.exe")
                : shellKind == "powershell" ? Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe")
                : Environment.ProcessPath;
            string setup = "Remove-Module PSReadLine -ErrorAction SilentlyContinue; function global:prompt { 'VERIFY>' }";
            var command = new StringBuilder("\"" + executable + "\"" + (shellKind == "cmd" ? " /d /q /k prompt VERIFY$G"
                : " -NoLogo -NoProfile -NoExit -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(setup))));
            Check(SetConsoleCtrlHandler(IntPtr.Zero, false));
            Check(CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero,
                false, ExtendedStartup, IntPtr.Zero, cwd, ref start, out Child child));
            CloseHandle(child.Thread);
            try { return Process.GetProcessById(child.Id); }
            finally { CloseHandle(child.Process); }
        } finally {
            for (int i = 0; i < 3; i++) SetStdHandle(-10 - i, handles[i]);
            if (initialised) DeleteProcThreadAttributeList(start.Attributes);
            Marshal.FreeHGlobal(start.Attributes);
        }
    }

    // Open the active buffer afresh. Escape sequences alone cannot prove that the title stayed visible.
    static string[] Screen(Size size) {
        using var output = CreateFile("CONOUT$", unchecked((int)0x80000000), 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        var info = new short[11];
        Check(GetConsoleScreenBufferInfo(output, info));
        if (info[0] != size.Width || info[7] - info[5] + 1 != size.Width || info[8] - info[6] + 1 != size.Height) return null;
        // Read physical cells: a character-stream read can return fewer UTF-16 units after wide glyphs.
        var cells = new Cell[size.Width * size.Height];
        var region = new Rectangle { Left = info[5], Top = info[6], Right = info[7], Bottom = info[8] };
        Check(ReadConsoleOutput(output, cells, size, default, ref region));
        if (region.Left != info[5] || region.Top != info[6] || region.Right != info[7] || region.Bottom != info[8]) return null;
        var chars = cells.Select(cell => cell.Character == '\0' ? ' ' : cell.Character).ToArray();
        return Enumerable.Range(0, size.Height).Select(row =>
            new string(chars, row * size.Width, size.Width).TrimEnd()).ToArray();
    }

    static Size Cursor() {
        using var output = CreateFile("CONOUT$", unchecked((int)0x80000000), 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        var info = new short[11];
        Check(GetConsoleScreenBufferInfo(output, info));
        return new Size { Width = info[2], Height = info[3] };
    }

    // ConPTY can insert style changes inside a heading. Keep the raw transcript for diagnostics.
    static bool TranscriptContains(string captured, string expected) =>
        Regex.Replace(captured, @"\x1b\[[0-9;:]*m", string.Empty).Contains(expected, StringComparison.Ordinal);

    public static void Run(string cwd, string fixtures, string scenario, string shellKind) {
        bool minimum = scenario == "minimum", interrupt = scenario == "interrupt";
        bool browser = minimum || interrupt || scenario == "resize";
        bool capture = scenario == "capture-interrupt" || scenario == "capture-emergency";
        bool saving = scenario.StartsWith("save-");
        using var input = new AnonymousPipeServerStream(PipeDirection.Out);
        using var output = new AnonymousPipeServerStream(PipeDirection.In);
        var size = minimum ? new Size { Width = 40, Height = 12 } : new Size { Width = 120, Height = 18 };
        using var transcript = new MemoryStream();
        var drain = Task.Run(() => {
            var buffer = new byte[4096];
            int count;
            while ((count = output.Read(buffer, 0, buffer.Length)) > 0) {
                lock (transcript) {
                    if (transcript.Length + count > 1024 * 1024) throw new Exception("ConPTY output exceeded its diagnostic bound");
                    transcript.Write(buffer, 0, count);
                }
            }
        });
        Marshal.ThrowExceptionForHR(CreatePseudoConsole(size, input.ClientSafePipeHandle, output.ClientSafePipeHandle, 0, out var console));
        Process shell = null;
        try {
            input.DisposeLocalCopyOfClientHandle();
            output.DisposeLocalCopyOfClientHandle();
            string report = Path.Combine(fixtures, Guid.NewGuid().ToString("N") + ".1");
            if (saving) Environment.SetEnvironmentVariable("VERIFY_OUTPUT", report);
            shell = StartShell(console, cwd, shellKind);
            _ = shell.SafeHandle; // Retain access to the exit code after cmd has closed.
            FreeConsole();
            var ready = Stopwatch.StartNew();
            while (!AttachConsole(shell.Id)) {
                int error = Marshal.GetLastWin32Error();
                if (error != 31 || ready.ElapsedMilliseconds > 3000 || shell.WaitForExit(20))
                    throw new Win32Exception(error, "AttachConsole code=" + error);
            }
            // Ignore Ctrl+C only in this observer, after the child has inherited its normal handler state.
            Check(SetConsoleCtrlHandler(IntPtr.Zero, true));
            void Send(string keys) => input.Write(Encoding.UTF8.GetBytes(keys));
            void Expect(string label, Func<string[], bool> matches) {
                var timer = Stopwatch.StartNew();
                while (timer.ElapsedMilliseconds < 6000) {
                    if (shell.HasExited) throw new Exception("Shell exited during " + label);
                    var rows = Screen(size);
                    if (rows != null && matches(rows)) return;
                    shell.WaitForExit(20);
                }
                string captured = Captured();
                throw new TimeoutException($"Missing {label} at {size.Width}x{size.Height}\n" + string.Join("\n", Screen(size) ?? Array.Empty<string>())
                    + "\nConPTY output tail:\n" + captured.Substring(Math.Max(0, captured.Length - 4096)));
            }
            string Captured() { lock (transcript) return Encoding.UTF8.GetString(transcript.ToArray()); }
            void Text(string value) => Expect(value, _ => TranscriptContains(Captured(), value));
            void Prompt(string value) => Expect(value, rows => rows.LastOrDefault(row => row.Length > 0)?.EndsWith(value.TrimEnd()) == true);
            void Answer(string prompt, string value) { Prompt(prompt); Send(value + "\r"); }
            string Material(string name) => Path.Combine(fixtures, name);
            void Resize(short width, short height) {
                size = new Size { Width = width, Height = height };
                Marshal.ThrowExceptionForHR(ResizePseudoConsole(console, size));
            }
            void Panel(int number) => Expect($"panel {number}", rows =>
                rows[0] == Title && rows[1].Contains("example.test") &&
                rows.Any(r => r.StartsWith($"View {number}/")) &&
                rows.LastOrDefault(r => r.Length > 0)?.EndsWith("q quit") == true &&
                (number == 1 || size.Height == 18 || rows[^1].EndsWith("q quit")));

            Expect("initial prompt", rows => rows.Contains("VERIFY>"));
            if (!saving) Send((capture ? "node.exe --import=./tools/browser-server-egress-guard.mts \"" + Material("capture-child.mts") + "\""
                + (scenario == "capture-emergency" ? " emergency" : "")
                : Command + (browser ? " view test/fixtures/cli-lookup-v3.json --browse" : "")) + "\r");
            int expectedExit = 0;
            if (saving) {
                File.WriteAllText(report, "original");
                // Deny delete sharing until the real CLI has finished its automatic waits.
                // The terminal prompt is the barrier, not an estimate of process startup.
                using var holder = File.Open(report, FileMode.Open, FileAccess.Read, FileShare.Read);
                string path = shellKind == "cmd" ? "%VERIFY_OUTPUT%" : "$env:VERIFY_OUTPUT";
                Send(Command + " manual --output \"" + path + "\" --force"
                    + (scenario == "save-persistent" ? "" : " --recover-output") + "\r");
                Text("EPERM");
                if (scenario == "save-persistent") {
                    expectedExit = 3;
                    Expect("non-interactive failure", rows => rows.Contains("VERIFY>"));
                } else {
                    Prompt("Cancel:");
                    if (File.ReadAllText(report) != "original" || Directory.GetFiles(fixtures, ".output.*.tmp").Any())
                        throw new Exception("A failed replacement altered a file or left a temporary copy");
                    if (scenario == "save-as") {
                        Send("s\r");
                        Answer("Enter to cancel):", Material("new report.1"));
                    } else if (scenario == "save-cancel") {
                        Send("\r");
                        expectedExit = 130;
                    } else {
                        holder.Dispose();
                        if (scenario == "save-changed") {
                            File.WriteAllText(report, "concurrent edit");
                            expectedExit = 2;
                        } else if (scenario != "save-retry") throw new Exception("Unknown save scenario");
                        Send("r\r");
                    }
                    Expect("return from save", rows => rows.Contains("VERIFY>"));
                }
                if (Captured().Contains(".output.") || Directory.GetFiles(fixtures, ".output.*.tmp").Any())
                    throw new Exception("A temporary filename leaked or a file remained");
                if (scenario != "save-retry" && File.ReadAllText(report) != (scenario == "save-changed" ? "concurrent edit" : "original"))
                    throw new Exception("The protected destination was changed");
                if (expectedExit == 0 && !File.ReadAllText(scenario == "save-as" ? Material("new report.1") : report).Contains(".TH WHOISLEUTH 1"))
                    throw new Exception("The completed report was not saved");
            } else if (capture) {
                Text("CAPTURE-READY");
                // The child leaves processed console input enabled: ConPTY delivers a real Ctrl+C signal.
                Send("\x03");
                Text("CAPTURE-CLEANUP-1");
                if (scenario == "capture-emergency") Send("\x03");
                expectedExit = 130;
            } else if (browser) {
                Panel(1);
                Send("l");
                Panel(2);
                if (!minimum) {
                    Resize(120, 17);
                    Panel(2);
                    Resize(40, 12);
                    Panel(2);
                }
                if (scenario == "resize") {
                    Resize(20, 8);
                    Expect("resize message", rows => rows[0].Contains("40x12") && rows[0].Contains("q") && rows.Skip(1).All(r => r.Length == 0));
                    Resize(52, 16);
                    Panel(2);
                }
                Send(interrupt ? "\x03" : "q");
                expectedExit = interrupt ? 130 : 0;
            } else if (scenario == "launcher-plan") {
                Answer("Select:", "3");
                Answer("Workflow:", "1");
                Answer("Domain or brand subject:", "example.test");
                Text("plan_only");
            } else if (scenario == "launcher-quit" || scenario == "launcher-cancel" || scenario == "launcher-eof") {
                Prompt("Select:");
                Send(scenario == "launcher-quit" ? "q\r" : scenario == "launcher-eof" ? "\x04" : "\x1b");
                expectedExit = scenario == "launcher-quit" ? 0 : 130;
            } else if (scenario == "launcher-unicode" || scenario == "launcher-combining" || scenario == "launcher-wide") {
                Answer("Select:", "5");
                Prompt("Saved Lookup file:");
                if (scenario == "launcher-combining") Send("e\u0301\u007f");
                if (scenario == "launcher-wide") {
                    var before = Cursor();
                    Send("界");
                    Expect("wide character occupies two cells", _ => Cursor().Height == before.Height && Cursor().Width == before.Width + 2);
                    Send("\u007f");
                    Expect("wide-character backspace restores the cursor", _ => Cursor().Height == before.Height && Cursor().Width == before.Width);
                }
                Send(Material("lookup-é-🧪.json") + "x\u007f\r");
                Panel(1);
                Send("q");
            } else if (scenario.StartsWith("claim-")) {
                Answer("Select:", "9");
                Answer("Evidence package ZIP file:", Material("claim.zip"));
                if (scenario == "claim-eof") { Prompt("Observation:"); Send("\x04"); expectedExit = 130; }
                else {
                    Answer("Observation:", "1");
                    if (scenario == "claim-cancel") { Answer("Original:", "q"); expectedExit = 130; }
                    else if (scenario == "claim-select") {
                        Answer("Original:", "b");
                        Answer("Observation:", "1");
                        Answer("Original:", "1");
                        Text("Claim check: Reproduced from this copy");
                    } else throw new Exception("Unknown claim scenario");
                }
            } else if (scenario.StartsWith("ct-proof")) {
                Answer("Select:", "7");
                const string leaf = "Leaf input (base64 text) file:", proof = "Inclusion proof JSON (leaf_index and audit_path) file:";
                if (scenario == "ct-proof-cancel") { Prompt(leaf); Send("\x1b"); expectedExit = 130; }
                else {
                    Answer(leaf, Material("leaf-é-🧪.txt"));
                    if (scenario == "ct-proof-eof") { Prompt(proof); Send("\x04"); expectedExit = 130; }
                    else if (scenario == "ct-proof") {
                        Answer(proof, Material("proof.json"));
                        Answer("Signed tree head JSON file:", Material("head.json"));
                        Answer("Selected log public key SPKI (base64 text) file:", Material("key.txt"));
                        Answer("Independently selected log ID (base64 text) file:", Material("log-id.txt"));
                        Text("Kind   ct inclusion");
                    } else throw new Exception("Unknown CT scenario");
                }
            } else if (scenario.StartsWith("timestamp-proof")) {
                Answer("Select:", "8");
                Answer("Original artefact file:", Material("artefact.bin"));
                Answer("CMS timestamp token DER file:", Material("token.der"));
                Answer("Selected trusted CA anchors PEM file:", Material("anchors.pem"));
                Answer("Revocation lists DER (optional) 1 (blank to finish) file:", Material("issuer.crl"));
                Answer("Revocation lists DER (optional) 2 (blank to finish) file:", "");
                if (scenario == "timestamp-proof-cancel") { Prompt("Expected timestamp policy OID:"); Send("\x1b"); expectedExit = 130; }
                else {
                    Answer("Expected timestamp policy OID:", File.ReadAllText(Material("policy.txt")));
                    if (scenario == "timestamp-proof-eof") { Prompt("Expected nonce hex (optional):"); Send("\x04"); expectedExit = 130; }
                    else if (scenario == "timestamp-proof") {
                        Answer("Expected nonce hex (optional):", "");
                        Text("Kind   timestamp token");
                    } else throw new Exception("Unknown timestamp scenario");
                }
            } else throw new Exception("Unknown scenario");
            if (expectedExit == 130 && !capture) Text("Cancelled by analyst");
            Expect("restored prompt", rows => rows.Contains("VERIFY>") && !rows.Contains(Title));
            if (capture && Captured().Split("CAPTURE-CLEANUP-").Length != 2) throw new Exception("Capture requested cleanup more than once");
            // Editing and then executing a command proves that the parent shell can read keys again.
            Send(shellKind == "cmd" ? "echo RESULT-%ERRORLEVEL%-RESTOREX\u007fD\r" : "echo RESULT-$LASTEXITCODE-RESTOREX\u007fD\r");
            Expect("shell response and backspace", rows => rows.Contains($"RESULT-{expectedExit}-RESTORED"));
            Send("exit 0\r");
            if (!shell.WaitForExit(4000) || shell.ExitCode != 0) throw new Exception("Shell did not exit cleanly");
        } finally {
            try {
                if (shell != null && !shell.HasExited) {
                    shell.Kill(entireProcessTree: true);
                    if (!shell.WaitForExit(3000)) throw new TimeoutException("Owned shell did not stop");
                }
            } finally {
                shell?.Dispose();
                SetConsoleCtrlHandler(IntPtr.Zero, false);
                FreeConsole();
                ClosePseudoConsole(console);
                if (!drain.Wait(3000)) throw new TimeoutException("ConPTY output did not close");
            }
        }
    }
}
'@

$fixtureRoot = [IO.Directory]::CreateTempSubdirectory('whoisleuth-console-').FullName
try {
    # Reuse synthetic examples and signed proof fixtures; no investigation target is contacted.
    $prepare = @'
import { copyFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PUBLIC_EXAMPLE } from './frontend/src/lib/generated/public-example-outputs/claim-check-package.ts';
import { ctInclusionFixture, timestampTokenFixture } from './fixtures/cryptographic-proofs.mts';
const root = process.argv[1];
copyFileSync('test/fixtures/cli-lookup-v3.json', join(root, 'lookup-é-🧪.json'));
writeFileSync(join(root, 'claim.zip'), Buffer.from(PUBLIC_EXAMPLE.binaryBase64, 'base64'));
const ct = await ctInclusionFixture();
for (const [name, value] of Object.entries({ 'leaf-é-🧪.txt': ct.leafInputBase64,
  'proof.json': JSON.stringify({ leaf_index: ct.leafIndex, audit_path: ct.auditPath }), 'head.json': JSON.stringify(ct.signedTreeHead),
  'key.txt': ct.logKeySpkiBase64, 'log-id.txt': ct.logIdBase64 })) writeFileSync(join(root, name), value);
const timestamp = await timestampTokenFixture();
for (const [name, value] of Object.entries({ 'artefact.bin': Buffer.from(timestamp.artifactBase64, 'base64'),
  'token.der': Buffer.from(timestamp.tokenDerBase64, 'base64'), 'anchors.pem': timestamp.trustAnchorsPem,
  'issuer.crl': Buffer.from(timestamp.crlsDerBase64[0], 'base64'), 'policy.txt': timestamp.expectedPolicyOid })) writeFileSync(join(root, name), value);
const captureModule = pathToFileURL(resolve('packages/web-capture/capture.mts')).href;
writeFileSync(join(root, 'capture-child.mts'), `
import { createCaptureInterruption } from ${JSON.stringify(captureModule)};
const interruption = createCaptureInterruption();
const hold = setInterval(() => {}, 1000);
let requests = 0;
interruption.signal.addEventListener('abort', () => {
  process.stdout.write('CAPTURE-CLEANUP-' + (++requests) + '\\n');
  if (process.argv[2] !== 'emergency') { clearInterval(hold); interruption.clear(); process.exitCode = 130; }
});
process.stdout.write('CAPTURE-READY\\n');
`);
'@
    & node.exe --import=./tools/browser-server-egress-guard.mts --input-type=module -e $prepare $fixtureRoot
    if ($LASTEXITCODE -ne 0) { throw 'Synthetic console fixture preparation failed.' }
    $failures = @()
    foreach ($name in $Scenario) {
        $job = Start-Job -ArgumentList $source, $PWD.Path, $fixtureRoot, $name, $Shell -ScriptBlock {
            param($source, $root, $fixtures, $scenario, $shellKind)
            $ErrorActionPreference = 'Stop'
            # Only this worker runs a real interactive console, independently of the calling shell.
            $env:CI = $null
            $env:TERM = 'xterm-256color'
            Add-Type -TypeDefinition $source
            [BrowseConsole]::Run($root, $fixtures, $scenario, $shellKind)
        }
        try {
            if (!(Wait-Job $job -Timeout 40)) { throw 'ConPTY check timed out.' }
            Receive-Job $job -ErrorAction Stop
            if ($job.State -ne 'Completed') { throw 'ConPTY worker failed.' }
            "ConPTY $Shell $name restored the shell."
        } catch {
            $failures += "${Shell}/${name}: $_"
            Write-Warning $failures[-1]
        } finally {
            Remove-Job $job -Force
        }
    }
    if ($failures.Count) { throw ($failures -join "`n") }
} finally {
    $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (!$fixtureRoot.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -or
        (Get-Item -LiteralPath $fixtureRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint -or
        @(Get-ChildItem -LiteralPath $fixtureRoot -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) {
        throw 'Unexpected console fixture cleanup boundary; files retained.'
    }
    Remove-Item -LiteralPath $fixtureRoot -Recurse -Force
}
