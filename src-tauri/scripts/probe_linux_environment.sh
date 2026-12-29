#!/bin/sh

# ============================================================
# DevToolSpace - Linux Environment Probe
# ============================================================

# 待探测的解释器及工具
TOOLS="
sh
bash
dash
zsh
fish
ash
ksh
csh
tcsh
pwsh
nu
python
python3
node
deno
bun
java
perl
ruby
lua
php
git
cargo
rustc
gcc
g++
clang
cmake
make
docker
podman
"

# JSON 字符转义
json_escape() {
    printf '%s' "$1" | awk '
    BEGIN { ORS = "" }
    {
        if (NR > 1) printf "\\n"
        for (i = 1; i <= length($0); i++) {
            c = substr($0, i, 1)
            if (c == "\\") printf "\\\\"
            else if (c == "\"") printf "\\\""
            else if (c == "\t") printf "\\t"
            else if (c == "\r") printf "\\r"
            else printf "%s", c
        }
    }'
}

# 获取工具版本
get_version() {
    case "$1" in
        sh|dash|ash|csh)
            return
            ;;
        java)
            "$2" -version 2>&1 | head -n 1
            ;;
        lua)
            "$2" -v 2>&1 | head -n 1
            ;;
        perl)
            "$2" -e 'print $^V' 2>/dev/null
            ;;
        *)
            "$2" --version 2>/dev/null | head -n 1
            ;;
    esac
}

# 输出 JSON
printf '[\n'

first=true

for tool in $TOOLS; do

    if [ "$first" = true ]; then
        first=false
    else
        printf ',\n'
    fi

    path=$(command -v "$tool" 2>/dev/null)

    if [ -n "$path" ] && [ -f "$path" ] && [ -x "$path" ]; then

        version=$(get_version "$tool" "$path")

        printf '  {\n'
        printf '    "name": "%s",\n' "$tool"
        printf '    "path": "%s",\n' "$(json_escape "$path")"

        if [ -n "$version" ]; then
            printf '    "version": "%s",\n' \
                "$(json_escape "$version")"
        else
            printf '    "version": null,\n'
        fi

        printf '    "available": true\n'
        printf '  }'

    else

        printf '  {\n'
        printf '    "name": "%s",\n' "$tool"
        printf '    "path": null,\n'
        printf '    "version": null,\n'
        printf '    "available": false\n'
        printf '  }'

    fi

done

printf '\n]\n'