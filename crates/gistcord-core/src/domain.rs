use std::fmt;
use std::num::NonZeroU32;

use sha2::{Digest, Sha256};

use crate::constants::{
    CHECKPOINT_INTERVAL, COMMIT_HASH_BYTES, COMMIT_HASH_HEX_LEN, DEFAULT_EXTENSION,
    MARKDOWN_EXTENSION, MAX_ALLOWED_EDITORS, MAX_COMMIT_MSG_CHARS, MAX_CONTENT_CHARS,
    MAX_EXT_CHARS, MAX_TITLE_CHARS, PRINCIPAL_KIND_ROLE, PRINCIPAL_KIND_USER, V2_TEXT_BUDGET,
};
use crate::dto::{PrincipalDto, PrincipalKindDto};
use crate::error::CoreError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct DiscordId(u64);

impl DiscordId {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(raw: &str) -> Result<Self, CoreError> {
        raw.parse::<u64>()
            .map(Self)
            .map_err(|_| CoreError::InvalidSnowflake(raw.to_owned()))
    }

    #[must_use]
    pub const fn from_u64(id: u64) -> Self {
        Self(id)
    }

    #[must_use]
    pub const fn as_u64(self) -> u64 {
        self.0
    }
}

impl fmt::Display for DiscordId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Version(NonZeroU32);

impl Version {
    pub const FIRST: Self = Self(NonZeroU32::MIN);

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn from_u32(value: u32) -> Result<Self, CoreError> {
        NonZeroU32::new(value)
            .map(Self)
            .ok_or(CoreError::VersionNotFound(0))
    }

    #[must_use]
    pub const fn get(self) -> u32 {
        self.0.get()
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn next(self) -> Result<Self, CoreError> {
        self.0
            .checked_add(1)
            .map(Self)
            .ok_or(CoreError::LengthOverflow)
    }

    #[must_use]
    pub fn prev(self) -> Option<Self> {
        NonZeroU32::new(self.0.get().saturating_sub(1)).map(Self)
    }

    #[must_use]
    pub const fn is_checkpoint(self) -> bool {
        self.0.get().is_multiple_of(CHECKPOINT_INTERVAL)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct CommitHash([u8; COMMIT_HASH_BYTES]);

impl CommitHash {
    #[must_use]
    pub const fn from_bytes(bytes: [u8; COMMIT_HASH_BYTES]) -> Self {
        Self(bytes)
    }

    #[must_use]
    pub const fn as_bytes(self) -> [u8; COMMIT_HASH_BYTES] {
        self.0
    }

    const fn hex_nibble(nibble: u8) -> u8 {
        let v = nibble & 0x0f;
        if v < 10 { b'0' + v } else { b'a' + (v - 10) }
    }

    #[must_use]
    pub const fn to_hex7_bytes(self) -> [u8; COMMIT_HASH_HEX_LEN] {
        let [b0, b1, b2, b3] = self.0;
        [
            Self::hex_nibble(b0 >> 4),
            Self::hex_nibble(b0),
            Self::hex_nibble(b1 >> 4),
            Self::hex_nibble(b1),
            Self::hex_nibble(b2 >> 4),
            Self::hex_nibble(b2),
            Self::hex_nibble(b3 >> 4),
        ]
    }

    #[must_use]
    pub fn to_hex7_str(self, buf: &mut [u8; COMMIT_HASH_HEX_LEN]) -> &str {
        *buf = self.to_hex7_bytes();
        std::str::from_utf8(buf).unwrap_or("")
    }

    #[must_use]
    pub fn to_hex7_string(self) -> String {
        let bytes = self.to_hex7_bytes();
        String::from_utf8(bytes.to_vec()).unwrap_or_default()
    }

    #[must_use]
    pub fn matches_hex7(self, candidate: &str) -> bool {
        candidate.as_bytes() == self.to_hex7_bytes()
    }

    #[must_use]
    pub fn compute(
        parent_hash_hex: &str,
        author_id: DiscordId,
        timestamp: i64,
        content: &GistContent,
    ) -> Self {
        let mut hasher = Sha256::new();
        hasher.update(parent_hash_hex.as_bytes());
        hasher.update(b"\n");
        hasher.update(author_id.as_u64().to_string().as_bytes());
        hasher.update(b"\n");
        hasher.update(timestamp.to_string().as_bytes());
        hasher.update(b"\n");
        hasher.update(content.as_bytes());
        let digest: [u8; 32] = hasher.finalize().into();
        let [b0, b1, b2, b3, ..] = digest;
        Self([b0, b1, b2, b3])
    }

    #[must_use]
    pub fn draft_hex7(draft_bytes: &[u8]) -> String {
        let digest: [u8; 32] = Sha256::digest(draft_bytes).into();
        let [b0, b1, b2, b3, ..] = digest;
        Self([b0, b1, b2, b3]).to_hex7_string()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Title(String);

impl Title {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(raw: &str) -> Result<Self, CoreError> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(CoreError::TitleEmpty);
        }
        let actual = trimmed.chars().count();
        if actual > MAX_TITLE_CHARS {
            return Err(CoreError::TitleTooLong {
                max: MAX_TITLE_CHARS,
                actual,
            });
        }
        Ok(Self(trimmed.to_owned()))
    }

    #[must_use]
    pub const fn from_trusted(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Extension(String);

impl Extension {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(raw: Option<&str>) -> Result<Self, CoreError> {
        let candidate = match raw {
            None => return Ok(Self(DEFAULT_EXTENSION.to_owned())),
            Some(value) => {
                let trimmed = value.trim().trim_start_matches('.');
                if trimmed.is_empty() {
                    return Ok(Self(DEFAULT_EXTENSION.to_owned()));
                }
                trimmed.to_ascii_lowercase()
            }
        };
        if candidate.is_empty()
            || candidate.len() > MAX_EXT_CHARS
            || !candidate
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        {
            return Err(CoreError::InvalidExtension(candidate));
        }
        Ok(Self(candidate))
    }

    #[must_use]
    pub const fn from_trusted(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub fn is_markdown(&self) -> bool {
        self.0 == MARKDOWN_EXTENSION
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitMessage(String);

impl CommitMessage {
    #[must_use]
    pub fn default_for(title: &Title, ext: &Extension) -> Self {
        Self::truncate_message(format!("Update {}.{}", title.as_str(), ext.as_str()))
    }

    #[must_use]
    pub fn initial_for(title: &Title, ext: &Extension) -> Self {
        Self::truncate_message(format!("Create {}.{}", title.as_str(), ext.as_str()))
    }

    #[must_use]
    pub fn revert_for(version: Version, hash: CommitHash) -> Self {
        let mut hex_buf = [0u8; COMMIT_HASH_HEX_LEN];
        let hex = hash.to_hex7_str(&mut hex_buf);
        Self::truncate_message(format!("Revert to v{} ({hex})", version.get()))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse_or_default(
        raw: Option<&str>,
        title: &Title,
        ext: &Extension,
    ) -> Result<Self, CoreError> {
        match raw {
            None => Ok(Self::default_for(title, ext)),
            Some(value) => {
                let trimmed = value.trim();
                if trimmed.is_empty() {
                    Ok(Self::default_for(title, ext))
                } else {
                    let actual = trimmed.chars().count();
                    if actual > MAX_COMMIT_MSG_CHARS {
                        return Err(CoreError::CommitMessageTooLong {
                            max: MAX_COMMIT_MSG_CHARS,
                            actual,
                        });
                    }
                    Ok(Self(trimmed.to_owned()))
                }
            }
        }
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse_strict(raw: &str) -> Result<Self, CoreError> {
        let actual = raw.chars().count();
        if actual > MAX_COMMIT_MSG_CHARS {
            return Err(CoreError::CommitMessageTooLong {
                max: MAX_COMMIT_MSG_CHARS,
                actual,
            });
        }
        Ok(Self(raw.to_owned()))
    }

    #[must_use]
    pub const fn from_trusted(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    fn truncate_message(candidate: String) -> Self {
        if candidate.chars().count() <= MAX_COMMIT_MSG_CHARS {
            Self(candidate)
        } else {
            Self(candidate.chars().take(MAX_COMMIT_MSG_CHARS).collect())
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GistContent(String);

impl GistContent {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(raw: &str) -> Result<Self, CoreError> {
        let normalized = Self::normalize_line_endings(raw);
        let actual = normalized.chars().count();
        if actual > MAX_CONTENT_CHARS {
            return Err(CoreError::ContentTooLong {
                max: MAX_CONTENT_CHARS,
                actual,
            });
        }
        Ok(Self(normalized))
    }

    #[must_use]
    pub const fn from_trusted(value: String) -> Self {
        Self(value)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    #[must_use]
    pub const fn as_bytes(&self) -> &[u8] {
        self.0.as_bytes()
    }

    #[must_use]
    pub fn into_bytes(self) -> Vec<u8> {
        self.0.into_bytes()
    }

    #[must_use]
    pub fn line_count(&self) -> u16 {
        if self.0.is_empty() {
            return 0;
        }
        let count = self.0.split_inclusive('\n').count();
        u16::try_from(count).unwrap_or(u16::MAX)
    }

    #[must_use]
    pub fn normalize_line_endings(input: &str) -> String {
        if !input.contains('\r') {
            return input.to_owned();
        }
        let mut out = String::with_capacity(input.len());
        let mut chars = input.chars().peekable();
        while let Some(ch) = chars.next() {
            if ch == '\r' {
                if chars.peek() == Some(&'\n') {
                    let _ = chars.next();
                }
                out.push('\n');
            } else {
                out.push(ch);
            }
        }
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrincipalKind {
    User,
    Role,
}

impl PrincipalKind {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub const fn from_u8(value: u8) -> Result<Self, CoreError> {
        match value {
            PRINCIPAL_KIND_USER => Ok(Self::User),
            PRINCIPAL_KIND_ROLE => Ok(Self::Role),
            other => Err(CoreError::InvalidPrincipalKind(other)),
        }
    }

    #[must_use]
    pub const fn as_u8(self) -> u8 {
        match self {
            Self::User => PRINCIPAL_KIND_USER,
            Self::Role => PRINCIPAL_KIND_ROLE,
        }
    }

    #[must_use]
    pub const fn to_dto(self) -> PrincipalKindDto {
        match self {
            Self::User => PrincipalKindDto::User,
            Self::Role => PrincipalKindDto::Role,
        }
    }

    #[must_use]
    pub const fn from_dto(kind: PrincipalKindDto) -> Self {
        match kind {
            PrincipalKindDto::User => Self::User,
            PrincipalKindDto::Role => Self::Role,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Principal {
    pub kind: PrincipalKind,
    pub id: DiscordId,
}

impl Principal {
    #[must_use]
    pub fn to_dto(self) -> PrincipalDto {
        PrincipalDto {
            kind: self.kind.to_dto(),
            id: self.id.to_string(),
        }
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn from_dto(dto: &PrincipalDto) -> Result<Self, CoreError> {
        Ok(Self {
            kind: PrincipalKind::from_dto(dto.kind),
            id: DiscordId::parse(&dto.id)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AllowedEditors(Vec<Principal>);

impl AllowedEditors {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(dtos: &[PrincipalDto]) -> Result<Self, CoreError> {
        if dtos.len() > MAX_ALLOWED_EDITORS {
            return Err(CoreError::TooManyAllowedEditors {
                max: MAX_ALLOWED_EDITORS,
                actual: dtos.len(),
            });
        }
        let mut entries = Vec::with_capacity(dtos.len());
        for dto in dtos {
            entries.push(Principal::from_dto(dto)?);
        }
        Ok(Self(entries))
    }

    #[must_use]
    pub const fn from_trusted(entries: Vec<Principal>) -> Self {
        Self(entries)
    }

    #[must_use]
    pub fn as_slice(&self) -> &[Principal] {
        &self.0
    }

    #[must_use]
    pub fn to_dtos(&self) -> Vec<PrincipalDto> {
        self.0.iter().copied().map(Principal::to_dto).collect()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DisplayBudget(usize);

impl DisplayBudget {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn check(header_text: &str, body_text: &str) -> Result<Self, CoreError> {
        let actual = header_text.chars().count() + body_text.chars().count();
        if actual > V2_TEXT_BUDGET {
            return Err(CoreError::DisplayBudgetExceeded {
                max: V2_TEXT_BUDGET,
                actual,
            });
        }
        Ok(Self(actual))
    }

    #[must_use]
    pub const fn used_chars(self) -> usize {
        self.0
    }
}
