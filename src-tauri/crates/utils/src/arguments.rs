/// Parse argument fields into literal argv. This never evaluates shell syntax.
pub fn split_arguments(input: &str) -> Result<Vec<String>, String> {
    if input.len() > 65536 || input.contains(['\0', '\r', '\n']) {
        return Err("参数包含换行、空字符或过长".into());
    }
    let mut words = Vec::new();
    let mut word = String::new();
    let mut quoted = None;
    let mut started = false;
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted == Some(c) {
            quoted = None;
            continue;
        }
        if quoted.is_none() && (c == '\'' || c == '"') {
            quoted = Some(c);
            started = true;
            continue;
        }
        if c == '\\'
            && quoted != Some('\'')
            && chars.peek().is_some_and(|n| *n == '"' || *n == '\'')
        {
            word.push(chars.next().unwrap());
            started = true;
            continue;
        }
        if c.is_whitespace() && quoted.is_none() {
            if started {
                words.push(std::mem::take(&mut word));
                started = false;
            }
            continue;
        }
        word.push(c);
        started = true;
    }
    if quoted.is_some() {
        return Err("参数中的引号未闭合".into());
    }
    if started {
        words.push(word);
    }
    Ok(words)
}
pub fn quote_sh(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn literal_args() {
        assert_eq!(
            split_arguments(r#"--name "中文 空格" 'a&b' C:\Tools\python.exe """#).unwrap(),
            vec!["--name", "中文 空格", "a&b", r"C:\Tools\python.exe", ""]
        );
        assert!(split_arguments("'unfinished").is_err());
    }
}
