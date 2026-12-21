param(
  [Parameter(Mandatory = $true)][string]$Path
)

# Minimal Windows ACL repair for a worktree created by the workbench.
# DSH's Windows sandbox needs WRITE_OWNER on the workspace to provision its
# write grant. Adding a FullControl allow ACE for the signed-in user supplies
# that right; existing deny ACEs, the owner and all file contents are kept.
$ErrorActionPreference = 'Stop'
$full = (Resolve-Path -LiteralPath $Path).Path
if (-not (Test-Path -LiteralPath $full -PathType Container)) {
  throw "Not a directory: $full"
}
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = Get-Acl -LiteralPath $full
$before = $acl.GetSecurityDescriptorSddlForm([System.Security.AccessControl.AccessControlSections]::Access)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
  $user,
  [System.Security.AccessControl.FileSystemRights]::FullControl,
  [System.Security.AccessControl.AccessControlType]::Allow
)
$acl.AddAccessRule($rule)
Set-Acl -LiteralPath $full -AclObject $acl
$afterAcl = Get-Acl -LiteralPath $full
$after = $afterAcl.GetSecurityDescriptorSddlForm([System.Security.AccessControl.AccessControlSections]::Access)
$rules = $afterAcl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
$verified = $false
foreach ($candidate in $rules) {
  if ($candidate.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }
  if ($candidate.IdentityReference.Value -ne $user.Value) { continue }
  if (($candidate.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq [System.Security.AccessControl.FileSystemRights]::FullControl) {
    $verified = $true
    break
  }
}
[ordered]@{
  changed = ($before -ne $after)
  verified = $verified
  path = $full
  sid = $user.Value
  before = $before
  after = $after
} | ConvertTo-Json -Compress -Depth 5
if (-not $verified) { exit 2 }
