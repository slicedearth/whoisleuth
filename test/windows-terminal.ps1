# Run with PowerShell 7 from the repository root on Windows.
# A separate worker attaches to the test console without changing the caller's terminal.
#Requires -Version 7.2
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'This check requires Windows ConPTY.' }
if ((node.exe --version) -ne ('v' + (Get-Content -Raw .nvmrc).Trim())) { throw 'Use the pinned Node.js runtime.' }

$source = @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

public static class BrowseConsole {
    const string Kernel = "kernel32.dll";
    const int ExtendedStartup = 0x80000, PseudoConsole = 0x20016;
    const string Title = "WHOISleuth evidence browser";
    const string Command = @"node.exe --import=./tools/browser-server-egress-guard.mts bin/whoisleuth.mts view test/fixtures/cli-lookup-v3.json --browse";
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
    [DllImport(Kernel, CharSet=CharSet.Unicode, SetLastError=true)] static extern SafeFileHandle CreateFile(string name, int access, int share, IntPtr security, int creation, int flags, IntPtr template);
    [DllImport(Kernel, SetLastError=true)] static extern bool GetConsoleScreenBufferInfo(SafeFileHandle output, [Out] short[] info);
    [DllImport(Kernel, CharSet=CharSet.Unicode, SetLastError=true)] static extern bool ReadConsoleOutputCharacter(SafeFileHandle output, [Out] char[] text, int count, Size origin, out int read);

    static void Check(bool success, [System.Runtime.CompilerServices.CallerArgumentExpression("success")] string operation = null) {
        if (!success) throw new Win32Exception(Marshal.GetLastWin32Error(), operation + " code=" + Marshal.GetLastWin32Error());
    }

    static Process StartShell(IntPtr console, string cwd) {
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
            var command = new StringBuilder("cmd.exe /d /q /k prompt VERIFY$G");
            Check(CreateProcess(Path.Combine(Environment.SystemDirectory, "cmd.exe"), command, IntPtr.Zero, IntPtr.Zero,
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
        if (info[0] != size.Width || info[1] != size.Height) return null;
        var chars = new char[size.Width * size.Height];
        Check(ReadConsoleOutputCharacter(output, chars, chars.Length, default, out int count));
        if (count != chars.Length) return null;
        return Enumerable.Range(0, size.Height).Select(row =>
            new string(chars, row * size.Width, size.Width).TrimEnd()).ToArray();
    }

    public static void Run(string cwd, string scenario) {
        bool minimum = scenario == "minimum", interrupt = scenario == "interrupt";
        using var input = new AnonymousPipeServerStream(PipeDirection.Out);
        using var output = new AnonymousPipeServerStream(PipeDirection.In);
        var size = minimum ? new Size { Width = 40, Height = 12 } : new Size { Width = 120, Height = 18 };
        var drain = Task.Run(() => output.CopyTo(Stream.Null));
        Marshal.ThrowExceptionForHR(CreatePseudoConsole(size, input.ClientSafePipeHandle, output.ClientSafePipeHandle, 0, out var console));
        try {
            input.DisposeLocalCopyOfClientHandle();
            output.DisposeLocalCopyOfClientHandle();
            using var shell = StartShell(console, cwd);
            _ = shell.SafeHandle; // Retain access to the exit code after cmd has closed.
            FreeConsole();
            var ready = Stopwatch.StartNew();
            while (!AttachConsole(shell.Id)) {
                int error = Marshal.GetLastWin32Error();
                if (error != 31 || ready.ElapsedMilliseconds > 3000 || shell.WaitForExit(20))
                    throw new Win32Exception(error, "AttachConsole code=" + error);
            }
            void Send(string keys) => input.Write(Encoding.UTF8.GetBytes(keys));
            void Expect(string label, Func<string[], bool> matches) {
                var timer = Stopwatch.StartNew();
                while (timer.ElapsedMilliseconds < 6000) {
                    if (shell.HasExited) throw new Exception("Shell exited during " + label);
                    var rows = Screen(size);
                    if (rows != null && matches(rows)) return;
                    shell.WaitForExit(20);
                }
                throw new TimeoutException($"Missing {label} at {size.Width}x{size.Height}");
            }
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
            Send(Command + "\r");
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
            Expect("restored prompt", rows => rows.Contains("VERIFY>") && !rows.Contains(Title));
            Send("echo RESULT-%ERRORLEVEL%\r");
            Expect("shell response", rows => rows.Contains(interrupt ? "RESULT-130" : "RESULT-0"));
            Send("exit 0\r");
            if (!shell.WaitForExit(4000) || shell.ExitCode != 0) throw new Exception("Shell did not exit cleanly");
        } finally {
            FreeConsole();
            ClosePseudoConsole(console);
            if (!drain.Wait(3000)) throw new TimeoutException("ConPTY output did not close");
        }
    }
}
'@

foreach ($scenario in 'resize', 'interrupt', 'minimum') {
    $job = Start-Job -ArgumentList $source, $PWD.Path, $scenario -ScriptBlock {
        param($source, $root, $scenario)
        $ErrorActionPreference = 'Stop'
        # Only this worker runs a real interactive console, independently of the calling shell.
        $env:CI = $null
        $env:TERM = 'xterm-256color'
        Add-Type -TypeDefinition $source
        [BrowseConsole]::Run($root, $scenario)
    }
    try {
        if (!(Wait-Job $job -Timeout 40)) { throw 'ConPTY check timed out.' }
        Receive-Job $job -ErrorAction Stop
        if ($job.State -ne 'Completed') { throw 'ConPTY worker failed.' }
        "ConPTY $scenario restored the shell."
    } finally {
        Remove-Job $job -Force
    }
}
