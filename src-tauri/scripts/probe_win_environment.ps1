$tools = @(
    "cmd",
    "powershell",
    "pwsh",
    "bash",
    "sh",
    "wsl",
    "python",
    "python3",
    "node",
    "java",
    "git",
    "cargo",
    "rustc",
    "gcc",
    "cmake",
    "docker"
)

$results = foreach ($tool in $tools) {
    $commands = Get-Command $tool `
        -All `
        -CommandType Application `
        -ErrorAction SilentlyContinue

    if ($commands) {
        foreach ($command in $commands) {
            [PSCustomObject]@{
                name      = $tool
                path      = $command.Path
                version   = $command.Version.ToString()
                available = $true
            }
        }
    }
    else {
        [PSCustomObject]@{
            name      = $tool
            path      = $null
            version   = $null
            available = $false
        }
    }
}

ConvertTo-Json -InputObject @($results) -Depth 3