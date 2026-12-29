use dts_core::*;
/// A single snapshot per plan, shared by every occurrence and retry in that run.
pub fn snapshot() -> Result<TextMap, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("系统随机数不可用: {e}"))?;
    let time = chrono::Utc::now();
    let ms = time.timestamp_millis();
    let mut ulid = ((ms as u128) & 0xffffffffffff) << 80;
    for (i, b) in bytes[..10].iter().enumerate() {
        ulid |= (*b as u128) << ((9 - i) * 8);
    }
    let alphabet = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let mut encoded = [b'0'; 26];
    for i in (0..26).rev() {
        encoded[i] = alphabet[(ulid & 31) as usize];
        ulid >>= 5;
    }
    let uuid = id();
    Ok(TextMap::from([
        ("sys.uuid".into(), uuid.clone()),
        ("sys.uuid_compact".into(), uuid.replace('-', "")),
        (
            "sys.ulid".into(),
            String::from_utf8(encoded.to_vec()).unwrap(),
        ),
        (
            "sys.random_hex".into(),
            bytes[10..18].iter().map(|b| format!("{b:02x}")).collect(),
        ),
        (
            "sys.random_u64".into(),
            u64::from_le_bytes(bytes[18..26].try_into().unwrap()).to_string(),
        ),
        ("sys.timestamp_ms".into(), ms.to_string()),
        ("sys.timestamp_s".into(), time.timestamp().to_string()),
        (
            "sys.utc".into(),
            time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        ),
    ]))
}
