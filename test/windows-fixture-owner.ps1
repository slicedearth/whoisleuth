param(
    [Parameter(Mandatory, Position=0)][string] $Node,
    [Parameter(Mandatory, ValueFromRemainingArguments)][string[]] $NpmArguments
)
$ErrorActionPreference = 'Stop'

# Elevated runners can assign new files to Administrators rather than the
# runner account. Fix the creation default for this test process, not the
# machine policy or any existing files. Children must pass the real ACL checks.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$changed = $false
try {
    $originalOwner = $identity.Owner
    if ($originalOwner -ne $identity.User) {
        if (!$originalOwner.IsWellKnown([Security.Principal.WellKnownSidType]::BuiltinAdministratorsSid)) {
            throw 'Unexpected default owner for native test fixtures.'
        }
        Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

public static class FixtureOwner {
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SetTokenInformation(SafeAccessTokenHandle token, int kind,
        ref IntPtr owner, int length);

    public static void Set(SecurityIdentifier sid) {
        const int TokenOwner = 4;
        using var current = WindowsIdentity.GetCurrent(TokenAccessLevels.Query | TokenAccessLevels.AdjustDefault);
        var bytes = new byte[sid.BinaryLength];
        sid.GetBinaryForm(bytes, 0);
        var pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try {
            // TOKEN_OWNER contains a single pointer to the SID.
            var owner = pinned.AddrOfPinnedObject();
            if (!SetTokenInformation(current.AccessToken, TokenOwner, ref owner, IntPtr.Size))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally {
            pinned.Free();
        }
    }
}
'@
        [FixtureOwner]::Set($identity.User)
        $changed = $true
    }
    & $Node @NpmArguments
    $result = $LASTEXITCODE
} finally {
    try {
        if ($changed) { [FixtureOwner]::Set($originalOwner) }
    } finally {
        $identity.Dispose()
    }
}
exit $result
